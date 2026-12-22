package link

import (
	"context"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/hashicorp/yamux"

	"enetremote/internal/logx"
	"enetremote/internal/proto"
)

// Agent는 차량 옆 PC(A)에서 돕니다.
// ENET으로 연결된 차량을 찾고, B에 연결해 두었다가 B가 여는 통로마다 차량 포트에 이어 줍니다.
// 차량 주소의 허용된 포트(기본 6801·6811·13400·3496)에만 연결하므로, B가 A의 다른 네트워크를 넘볼 수 없습니다.
type Agent struct {
	opt AgentOptions
	log *logx.Logger

	ctx    context.Context
	cancel context.CancelFunc
	rescan chan struct{}

	mu     sync.Mutex
	cfg    AgentConfig
	key    *ConnKey
	keyErr string

	cars     []proto.Vehicle
	nets     []proto.LocalNet
	selected string
	carState string // searching, found, lost, manual
	missed   int
	lastSeen time.Time
	netsHint bool

	want       bool
	linkState  string // off, connecting, connected, retry
	linkErr    string
	peerName   string
	peerApp    string
	peerAddr   string
	rtt        time.Duration
	since      time.Time
	sess       *yamux.Session
	ctl        *ctlWriter
	carCh      chan CarInfo // B에 보낼 차량 상태(가장 최근 것 하나만 남김)
	bye        string       // B가 연결을 받지 않거나 끊은 이유(bye)
	linkCancel context.CancelFunc
	linkDone   chan struct{}

	tr traffic
}

// AgentOptions는 프로그램이 정하는 값입니다(시험에서는 포트를 바꿉니다).
type AgentOptions struct {
	Name          string
	App           string
	ConfigPath    string
	Log           *logx.Logger
	TCPPorts      []int         // 기본 6801, 6811, 13400, 3496
	UDPPorts      []int         // 기본 6811, 13400
	ProbeHSFZPort int           // 기본 6811
	ProbeDoIPPort int           // 기본 13400
	ProbeEvery    time.Duration // 차량을 못 찾았을 때 다시 찾는 간격(기본 3초)
}

// AgentConfig는 저장해 두는 사용자 설정입니다.
type AgentConfig struct {
	Key          string `json:"key"`
	AddrOverride string `json:"addr_override"`
	CarIP        string `json:"car_ip"`
	AutoConnect  bool   `json:"auto_connect"`
	DeviceID     string `json:"device_id"` // 이 A PC의 기기 번호(처음 실행 때 만듦)
}

// AgentStatus는 화면에 보여 줄 A의 상태입니다.
type AgentStatus struct {
	Car     AgentCarStatus  `json:"car"`
	Link    AgentLinkStatus `json:"link"`
	Traffic TrafficStatus   `json:"traffic"`
}

type AgentCarStatus struct {
	State        string           `json:"state"`
	Target       string           `json:"target"`
	Selected     *proto.Vehicle   `json:"selected,omitempty"`
	List         []proto.Vehicle  `json:"list"`
	ManualIP     string           `json:"manual_ip"`
	Nets         []proto.LocalNet `json:"nets"`
	HasLinkLocal bool             `json:"has_link_local"`
	LastSeen     string           `json:"last_seen"`
}

type AgentLinkStatus struct {
	State     string   `json:"state"`
	Want      bool     `json:"want"`
	Error     string   `json:"error"`
	Peer      string   `json:"peer"`
	PeerApp   string   `json:"peer_app"`
	Addr      string   `json:"addr"`
	RTTms     int      `json:"rtt_ms"`
	Since     string   `json:"since"`
	KeySet    bool     `json:"key_set"`
	KeyError  string   `json:"key_error"`
	KeyMasked string   `json:"key_masked"`
	KeyAddrs  []string `json:"key_addrs"`
	KeyPort   int      `json:"key_port"`
	Override  string   `json:"override"`
}

// NewAgent는 설정을 읽고 차량 찾기를 시작합니다. 저장된 키로 자동 연결이 켜져 있으면 B에 연결합니다.
func NewAgent(opt AgentOptions) (*Agent, error) {
	if opt.Log == nil {
		opt.Log = logx.New(nil, 0)
	}
	if len(opt.TCPPorts) == 0 {
		opt.TCPPorts = []int{proto.PortHSFZDiag, proto.PortHSFZControl, proto.PortDoIP, proto.PortDoIPTLS}
	}
	if len(opt.UDPPorts) == 0 {
		opt.UDPPorts = []int{proto.PortHSFZControl, proto.PortDoIP}
	}
	if opt.ProbeEvery <= 0 {
		opt.ProbeEvery = 3 * time.Second
	}
	ctx, cancel := context.WithCancel(context.Background())
	a := &Agent{opt: opt, log: opt.Log, ctx: ctx, cancel: cancel, rescan: make(chan struct{}, 1), carState: "searching", linkState: "off"}
	broken, err := loadConfig(opt.ConfigPath, &a.cfg)
	if err != nil {
		cancel()
		return nil, err
	}
	if broken {
		a.log.Warn("A 설정 파일이 손상되어 처음 상태로 시작합니다(예전 파일은 %s.bad). B 화면의 연결 키를 다시 붙여 넣으세요", filepath.Base(opt.ConfigPath))
	}
	if len(a.cfg.DeviceID) != 16 {
		a.cfg.DeviceID = hex.EncodeToString(randomBytes(8))
		a.saveLocked()
	}
	if a.cfg.Key != "" {
		if k, err := ParseConnKey(a.cfg.Key); err == nil {
			a.key = &k
		} else {
			a.keyErr = err.Error()
		}
	}
	if a.cfg.CarIP != "" {
		a.carState = "manual"
	}
	go a.carLoop()
	if a.cfg.AutoConnect && a.key != nil {
		a.log.Info("저장된 연결 키로 B PC에 연결합니다")
		_ = a.connect(false)
	}
	return a, nil
}

// Close는 연결을 끊고 멈춥니다.
func (a *Agent) Close() {
	a.mu.Lock()
	if a.linkCancel != nil {
		a.linkCancel()
	}
	done := a.linkDone
	a.mu.Unlock()
	a.cancel()
	if done != nil {
		<-done
	}
}

func (a *Agent) saveLocked() {
	if err := saveJSON(a.opt.ConfigPath, a.cfg); err != nil {
		a.log.Err("설정을 저장하지 못했습니다: %v", err)
	}
}

// SetKey는 B에서 복사한 연결 키를 저장합니다. 연결 중이면 새 키로 다시 연결합니다.
func (a *Agent) SetKey(s string) error {
	k, err := ParseConnKey(s)
	if err != nil {
		return err
	}
	a.mu.Lock()
	changed := a.cfg.Key != k.String()
	a.cfg.Key = k.String()
	a.key = &k
	a.keyErr = ""
	a.saveLocked()
	want := a.want
	a.mu.Unlock()
	if changed {
		a.log.OK("연결 키를 저장했습니다 (B 주소 %s, 포트 %d)", strings.Join(k.Addrs, ", "), k.Port)
	}
	if changed && want {
		a.Disconnect()
		return a.connect(true)
	}
	return nil
}

// SetOverride는 연결 키의 주소 대신 쓸 B 주소(선택)를 정합니다. 빈 문자열이면 키의 주소를 씁니다.
func (a *Agent) SetOverride(s string) {
	list := SplitAddrList(s)
	a.mu.Lock()
	a.cfg.AddrOverride = strings.Join(list, ", ")
	a.saveLocked()
	a.mu.Unlock()
	if len(list) > 0 {
		a.log.Info("B 주소를 직접 입력한 값으로 씁니다: %s", strings.Join(list, ", "))
	} else {
		a.log.Info("B 주소는 연결 키에 든 주소를 씁니다")
	}
}

// SetCarIP는 차량 주소를 직접 정합니다. 빈 문자열이면 자동으로 찾습니다.
func (a *Agent) SetCarIP(ip string) error {
	ip = strings.TrimSpace(ip)
	if ip != "" && !ValidIPv4(ip) {
		return errors.New("차량 주소는 169.254.1.2 같은 IPv4 형식으로 적어 주세요")
	}
	a.mu.Lock()
	a.cfg.CarIP = ip
	a.saveLocked()
	a.missed = 0
	if ip != "" {
		a.carState = "manual"
		a.selected = ip
	} else {
		a.carState = "searching"
		a.selected = ""
		a.cars = nil
	}
	a.sendCarLocked()
	a.mu.Unlock()
	if ip != "" {
		a.log.Info("차량 주소를 직접 정했습니다: %s", ip)
	} else {
		a.log.Info("차량을 자동으로 찾습니다")
	}
	a.Rescan()
	return nil
}

// SelectCar는 여러 대가 응답했을 때 쓸 차량을 고릅니다.
func (a *Agent) SelectCar(ip string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, c := range a.cars {
		if c.IP == ip {
			a.selected = ip
			a.sendCarLocked()
			a.log.Info("차량을 골랐습니다: %s (%s)", c.VIN, c.IP)
			return nil
		}
	}
	return errors.New("목록에 없는 차량입니다")
}

// Rescan은 차량 찾기를 바로 한 번 더 합니다.
func (a *Agent) Rescan() {
	select {
	case a.rescan <- struct{}{}:
	default:
	}
}

// Connect는 사용자가 '연결'을 눌렀을 때 B에 연결을 시작합니다(끊기면 저절로 다시 연결).
func (a *Agent) Connect() error { return a.connect(true) }

// connect의 manual은 사용자가 직접 누른 연결인지입니다(B가 다른 A와 자리를 정할 때 씀, hello.Manual).
func (a *Agent) connect(manual bool) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.key == nil {
		return errors.New("먼저 B 화면의 연결 키를 붙여 넣으세요")
	}
	if !a.cfg.AutoConnect {
		a.cfg.AutoConnect = true
		a.saveLocked()
	}
	if a.want && a.linkDone != nil {
		select {
		case <-a.linkDone: // 이전 연결 고리가 이미 끝났으면(주소 없음 등) 새로 시작합니다
		default:
			return nil
		}
	}
	if a.linkCancel != nil {
		a.linkCancel() // 멈춘 이전 연결 고리 정리
	}
	a.want = true
	ctx, cancel := context.WithCancel(a.ctx)
	a.linkCancel = cancel
	a.linkDone = make(chan struct{})
	go a.linkLoop(ctx, a.linkDone, manual)
	return nil
}

// stopLink는 다시 해도 같은 결과일 때(키가 틀림, 다른 A가 사용 중 등) 연결 시도를 멈추고 사용자에게 맡깁니다.
// 자동 연결도 꺼서 다음에 켤 때 저절로 다시 시도하지 않게 합니다.
func (a *Agent) stopLink(msg string) {
	a.mu.Lock()
	a.want = false
	if a.cfg.AutoConnect {
		a.cfg.AutoConnect = false
		a.saveLocked()
	}
	a.linkState = "off"
	a.linkErr = msg
	a.mu.Unlock()
}

// Disconnect는 B와 연결을 끊고 다시 연결하지 않습니다.
func (a *Agent) Disconnect() {
	a.mu.Lock()
	a.want = false
	if a.cfg.AutoConnect {
		a.cfg.AutoConnect = false
		a.saveLocked()
	}
	cancel, done := a.linkCancel, a.linkDone
	a.linkCancel, a.linkDone = nil, nil
	a.mu.Unlock()
	if cancel != nil {
		cancel()
		<-done
		a.log.Info("B PC와 연결을 끊었습니다")
	}
	a.mu.Lock()
	a.linkState = "off"
	a.linkErr = ""
	a.mu.Unlock()
}

// ---- 차량 찾기 ----

func (a *Agent) carLoop() {
	for {
		wait := a.opt.ProbeEvery
		if a.tr.count() > 0 {
			// E-SYS가 통신하는 동안에는 식별 요청을 보내지 않습니다(통신에 끼어들지 않도록).
			wait = 5 * time.Second
		} else {
			a.probe()
			a.mu.Lock()
			if a.carState == "found" {
				wait = 10 * time.Second
			}
			a.mu.Unlock()
		}
		select {
		case <-a.ctx.Done():
			return
		case <-a.rescan:
		case <-time.After(wait):
		}
	}
}

func (a *Agent) probe() {
	a.mu.Lock()
	manual := a.cfg.CarIP
	a.mu.Unlock()
	p := proto.Probe{Timeout: 1500 * time.Millisecond, HSFZPort: a.opt.ProbeHSFZPort, DoIPPort: a.opt.ProbeDoIPPort}
	if manual != "" {
		p.Targets = []string{manual}
	}
	cars, nets, err := proto.Discover(a.ctx, p)
	if a.ctx.Err() != nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cfg.CarIP != manual || a.tr.count() > 0 {
		return // 그사이 설정이 바뀌었거나 통신이 시작됨
	}
	a.nets = nets
	before := a.carKeyLocked()
	prevState := a.carState
	if manual != "" && len(cars) == 1 && cars[0].IP != manual {
		// 직접 입력한 주소로만 물었는데 다른 주소가 답했습니다(일부 어댑터의 주소 변환, Wine의 연습용 차량 등).
		// E-SYS 연결은 어차피 입력한 주소로 하므로, 답한 차량을 입력한 주소의 차량으로 봅니다.
		// 그러지 않으면 화면에는 답한 주소가, B에는 'VIN 없음'이 보입니다(2026-12-22 PC 두 대 모의 시험에서 발견).
		cars[0].IP = manual
	}
	if len(cars) > 0 {
		a.cars = cars
		a.missed = 0
		a.lastSeen = time.Now()
		if manual != "" {
			a.selected = manual
		} else if !hasCar(cars, a.selected) {
			a.selected = cars[0].IP
		}
		a.carState = "found"
	} else {
		a.missed++
		switch {
		case manual != "":
			a.carState = "manual"
			a.cars = nil
		case a.carState == "found" && a.missed >= 3:
			a.carState = "lost"
		case a.carState != "found" && a.carState != "lost":
			a.carState = "searching"
			a.cars = nil
		}
	}
	after := a.carKeyLocked()
	if before != after || prevState != a.carState {
		switch a.carState {
		case "found":
			v := a.selectedLocked()
			if prevState == "lost" && before == after {
				a.log.OK("차량이 다시 응답합니다 (%s)", v.IP)
			} else {
				a.log.OK("차량을 찾았습니다: %s (주소 %s, %s, %s)", nz(v.VIN, "VIN 없음"), v.IP, carNetLabel(v, manual), v.Protocol)
			}
			if len(a.cars) > 1 {
				a.log.Info("차량 %d대가 응답했습니다. 화면에서 쓸 차량을 고를 수 있습니다", len(a.cars))
			}
		case "lost":
			a.log.Warn("차량이 응답하지 않습니다. ENET 케이블과 시동(점화) 상태를 확인하세요 (마지막 주소 %s)", a.selected)
		case "manual":
			if prevState != "manual" {
				a.log.Warn("직접 입력한 차량 주소 %s가 식별 요청에 응답하지 않습니다. 그래도 E-SYS 연결은 이 주소로 시도합니다", manual)
			}
		}
		a.sendCarLocked()
	}
	// ENET 주소가 없을 때 한 번 안내합니다.
	hasLL := false
	for _, n := range nets {
		if n.LinkLocal {
			hasLL = true
		}
	}
	if errors.Is(err, proto.ErrNoNetwork) || (len(cars) == 0 && !hasLL && manual == "") {
		if !a.netsHint {
			a.netsHint = true
			a.log.Info("ENET 네트워크 주소(169.254.x.x)가 아직 없습니다. ENET 케이블을 꽂고 시동(점화)을 켠 뒤 1분쯤 기다리면 잡힙니다")
		}
	} else if hasLL {
		a.netsHint = false
	}
}

// carNetLabel은 차량 응답을 받은 네트워크를 사람이 읽을 이름으로 돌려줍니다.
// 이름이 없으면 직접 입력한 주소로 물었거나, 네트워크 목록을 얻지 못해 전체 브로드캐스트로 찾은 경우입니다.
func carNetLabel(v proto.Vehicle, manual string) string {
	switch {
	case v.Local != "":
		return v.Local
	case manual != "":
		return "직접 입력"
	default:
		return "전체 브로드캐스트"
	}
}

func hasCar(cars []proto.Vehicle, ip string) bool {
	for _, c := range cars {
		if c.IP == ip {
			return true
		}
	}
	return false
}

func nz(s, alt string) string {
	if s == "" {
		return alt
	}
	return s
}

func (a *Agent) carKeyLocked() string {
	v := a.selectedLocked()
	return v.IP + "|" + v.VIN
}

func (a *Agent) selectedLocked() proto.Vehicle {
	for _, c := range a.cars {
		if c.IP == a.selected {
			return c
		}
	}
	if a.selected != "" {
		return proto.Vehicle{IP: a.selected}
	}
	return proto.Vehicle{}
}

// targetIP는 E-SYS 통로를 이어 줄 차량 주소입니다.
func (a *Agent) targetIP() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cfg.CarIP != "" {
		return a.cfg.CarIP
	}
	return a.selected
}

func (a *Agent) carInfoLocked() CarInfo {
	v := a.selectedLocked()
	return CarInfo{State: a.carState, VIN: v.VIN, IP: v.IP, Protocol: v.Protocol, Count: len(a.cars), Net: v.Local}
}

// sendCarLocked는 차량 상태를 B에 보내도록 맡깁니다. 보내는 고루틴(carSender)은 하나이고 아직 못 보낸
// 이전 상태는 버리므로, 상태가 빠르게 바뀌어도 B에는 순서대로, 마지막 상태가 반드시 닿습니다.
func (a *Agent) sendCarLocked() {
	if a.carCh == nil {
		return
	}
	select {
	case <-a.carCh:
	default:
	}
	a.carCh <- a.carInfoLocked() // 늘 a.mu 안에서만 넣으므로 막히지 않음
}

func (a *Agent) carSender(sess *yamux.Session, cw *ctlWriter, ch chan CarInfo) {
	for {
		select {
		case <-sess.CloseChan():
			return
		case info := <-ch:
			if cw.send(ctlMsg{T: "car", Car: &info}) != nil {
				return
			}
		}
	}
}

// ---- B 연결 ----

func (a *Agent) dialTargets() (ConnKey, []string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	k := *a.key
	src := k.Addrs
	if a.cfg.AddrOverride != "" {
		src = SplitAddrList(a.cfg.AddrOverride)
	}
	out := make([]string, 0, len(src))
	for _, s := range src {
		out = append(out, withPort(s, k.Port))
	}
	return k, out
}

func (a *Agent) setLink(state, errText string) {
	a.mu.Lock()
	a.linkState = state
	a.linkErr = errText
	a.mu.Unlock()
}

func (a *Agent) linkLoop(ctx context.Context, done chan struct{}, manual bool) {
	defer close(done)
	backoff := []time.Duration{time.Second, 2 * time.Second, 3 * time.Second, 5 * time.Second, 8 * time.Second, 10 * time.Second}
	attempt := 0
	lastErr := ""
	for ctx.Err() == nil {
		key, addrs := a.dialTargets()
		if len(addrs) == 0 {
			a.stopLink("연결 키에 B 주소가 없습니다. B 화면의 '외부 주소'를 적거나 A에서 B 주소를 직접 입력하세요")
			a.log.Err("연결할 B 주소가 없습니다")
			return
		}
		a.setLink("connecting", "")
		if attempt == 0 {
			a.log.Info("B PC에 연결하는 중: %s", strings.Join(addrs, ", "))
		}
		a.mu.Lock()
		hi := hello{Name: a.opt.Name, App: a.opt.App, ID: a.cfg.DeviceID, Manual: manual}
		a.bye = ""
		a.mu.Unlock()
		tc, w, addr, err, final := dialAny(ctx, key, addrs, hi)
		admitted := false
		if err == nil {
			admitted = a.runSession(ctx, tc, w, addr)
			if ctx.Err() != nil {
				return
			}
			a.mu.Lock()
			bye := a.bye
			a.mu.Unlock()
			if bye != "" { // B가 받지 않음(다른 A가 사용 중) 또는 다른 A에게 자리를 넘김
				a.log.Warn("%s", bye)
				a.stopLink(bye)
				return
			}
			if !admitted {
				err = errors.New("B PC가 연결을 마무리하지 않았습니다. 잠시 뒤 다시 시도합니다")
			}
		}
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			msg := humanNetErr(err)
			if msg != lastErr {
				a.log.Warn("B PC에 연결하지 못했습니다: %s", msg)
				lastErr = msg
			}
			if final {
				a.stopLink(msg) // 키가 틀린 경우 등은 다시 해도 같으므로 멈추고 사용자에게 맡깁니다.
				return
			}
			d := backoff[min(attempt, len(backoff)-1)]
			attempt++
			a.setLink("retry", msg+" ("+HumanDuration(d)+" 뒤 다시 시도)")
			select {
			case <-ctx.Done():
				return
			case <-time.After(d):
			}
			continue
		}
		manual = false // 한 번 연결된 뒤의 재연결은 자동 연결입니다
		lastErr = ""
		attempt = 0
		a.mu.Lock()
		started := a.since
		a.mu.Unlock()
		a.log.Warn("B PC와 연결이 끊어졌습니다 (%s 동안 연결됨). 다시 연결합니다", HumanDuration(time.Since(started)))
		a.setLink("retry", "연결이 끊어져 다시 연결하는 중")
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Second):
		}
	}
}

// dialAny는 B의 여러 주소에 한꺼번에 연결해 보고 먼저 성공한 것을 씁니다.
// 모두 실패하면 보여 줄 이유와, 다시 해도 소용없는 실패인지(final)를 돌려줍니다.
//   - 키가 틀림·버전 다름: 인증서가 맞는 진짜 B의 답이므로 곧바로 final.
//   - 인증서 지문 다름: 그 주소에 다른 PC가 있을 수도 있어(집·매장 공유기의 같은 사설 주소 등)
//     모든 주소가 그럴 때만 final. 다른 주소가 시간 초과 등이면 그 이유를 보여 주고 계속 시도합니다.
func dialAny(ctx context.Context, key ConnKey, addrs []string, hi hello) (*tls.Conn, welcome, string, error, bool) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	type result struct {
		tc   *tls.Conn
		w    welcome
		addr string
		err  error
	}
	ch := make(chan result, len(addrs))
	for _, addr := range addrs {
		go func(addr string) {
			d := net.Dialer{Timeout: 8 * time.Second, KeepAlive: 15 * time.Second}
			raw, err := d.DialContext(ctx, "tcp", addr)
			if err != nil {
				ch <- result{addr: addr, err: err}
				return
			}
			tc, w, err := clientHandshake(ctx, raw, key, hi)
			if err != nil {
				_ = raw.Close()
				ch <- result{addr: addr, err: err}
				return
			}
			ch <- result{tc: tc, w: w, addr: addr}
		}(addr)
	}
	// 끝내기 전에 남은 시도를 멈추고, 늦게 성공한 연결은 뒤에서 닫습니다.
	finish := func(rest int) {
		cancel()
		go func() {
			for j := 0; j < rest; j++ {
				if x := <-ch; x.tc != nil {
					_ = x.tc.Close()
				}
			}
		}()
	}
	var netErr, pinErr error
	for i := 0; i < len(addrs); i++ {
		r := <-ch
		switch {
		case r.err == nil:
			finish(len(addrs) - i - 1)
			return r.tc, r.w, r.addr, nil, false
		case errors.Is(r.err, ErrDenied), errors.Is(r.err, ErrVersion):
			finish(len(addrs) - i - 1)
			return nil, welcome{}, "", r.err, true
		case errors.Is(r.err, ErrPinMismatch):
			pinErr = r.err
		default:
			netErr = worseErr(netErr, r.err)
		}
	}
	cancel()
	if netErr == nil {
		return nil, welcome{}, "", pinErr, true
	}
	return nil, welcome{}, "", netErr, false
}

// worseErr는 여러 주소의 네트워크 실패 중 사용자에게 보여 줄 가장 구체적인 이유를 고릅니다.
func worseErr(cur, next error) error {
	rank := func(e error) int {
		switch {
		case e == nil:
			return -1
		case strings.Contains(e.Error(), "refused"):
			return 2
		case isTimeout(e), errors.Is(e, context.DeadlineExceeded):
			return 0
		}
		return 1
	}
	if rank(next) > rank(cur) {
		return next
	}
	return cur
}

// runSession은 B와의 연결 하나를 돌립니다. B가 이 A를 받았으면(ok) true, 받지 않았으면(bye·응답 없음) false입니다.
func (a *Agent) runSession(ctx context.Context, tc *tls.Conn, w welcome, addr string) bool {
	sess, err := yamux.Client(tc, muxConfig())
	if err != nil {
		_ = tc.Close()
		return false
	}
	defer sess.Close()
	go func() {
		select {
		case <-ctx.Done():
			_ = sess.Close()
		case <-sess.CloseChan():
		}
	}()
	st, err := sess.OpenStream()
	if err != nil {
		return false
	}
	if err := writeJSONLine(st, ctlMsg{T: "ctl"}); err != nil {
		return false
	}
	// B가 이 A를 받을지 정해 첫 줄(ok 또는 bye)로 답합니다.
	_ = st.SetReadDeadline(time.Now().Add(10 * time.Second))
	var first ctlMsg
	if err := readJSONLine(st, &first); err != nil {
		return false
	}
	_ = st.SetReadDeadline(time.Time{})
	if first.T == "bye" {
		a.mu.Lock()
		a.bye = nz(first.Msg, "B PC가 연결을 받지 않았습니다")
		a.mu.Unlock()
		return false
	}
	cw := &ctlWriter{st: st}
	carCh := make(chan CarInfo, 1)
	a.mu.Lock()
	a.sess, a.ctl, a.carCh = sess, cw, carCh
	a.linkState, a.linkErr = "connected", ""
	a.peerName, a.peerApp, a.peerAddr = w.Name, w.App, addr
	a.since = time.Now()
	a.rtt = 0
	a.sendCarLocked()
	a.mu.Unlock()
	a.log.OK("B PC(%s)와 연결됐습니다: %s", nz(w.Name, "이름 없음"), addr)

	go a.carSender(sess, cw, carCh)
	go a.pingLoop(sess)
	go a.ctlReader(sess, st)
	a.handleCtl(sess, first) // 첫 줄이 ok가 아닌 다른 요청이었으면 처리
	for {
		ds, err := sess.AcceptStream()
		if err != nil {
			break
		}
		go a.handleStream(ds)
	}
	a.mu.Lock()
	if a.sess == sess {
		a.sess, a.ctl, a.carCh = nil, nil, nil
		a.rtt = 0
	}
	a.mu.Unlock()
	return true
}

func (a *Agent) pingLoop(sess *yamux.Session) {
	t := time.NewTicker(2 * time.Second)
	defer t.Stop()
	for {
		rtt, err := sess.Ping()
		if err != nil {
			return
		}
		a.mu.Lock()
		if a.sess == sess {
			a.rtt = rtt
		}
		a.mu.Unlock()
		select {
		case <-sess.CloseChan():
			return
		case <-t.C:
		}
	}
}

func (a *Agent) ctlReader(sess *yamux.Session, st *yamux.Stream) {
	r := newCtlReader(st)
	for {
		line, err := readCtlLine(r)
		if err != nil {
			return
		}
		var m ctlMsg
		if json.Unmarshal(line, &m) != nil {
			continue
		}
		a.handleCtl(sess, m)
	}
}

func (a *Agent) handleCtl(sess *yamux.Session, m ctlMsg) {
	switch m.T {
	case "check":
		go a.answerCheck()
	case "bye": // 다른 A가 B를 넘겨받음: 다시 연결하지 않고 이유를 보여 줌(linkLoop가 처리)
		a.mu.Lock()
		a.bye = nz(m.Msg, "B PC가 연결을 끊었습니다")
		a.mu.Unlock()
		_ = sess.Close()
	}
}

// answerCheck는 B 화면의 '차량 응답 확인' 요청에 답합니다.
func (a *Agent) answerCheck() {
	a.mu.Lock()
	ctl := a.ctl
	a.mu.Unlock()
	if ctl == nil {
		return
	}
	if a.tr.count() > 0 {
		_ = ctl.send(ctlMsg{T: "check_result", OK: true, Msg: "E-SYS가 차량에 연결되어 통신 중입니다. 통신에 끼어들지 않도록 확인 요청은 보내지 않았습니다"})
		return
	}
	ip := a.targetIP()
	p := proto.Probe{Timeout: 2 * time.Second, HSFZPort: a.opt.ProbeHSFZPort, DoIPPort: a.opt.ProbeDoIPPort, First: true}
	if ip != "" {
		p.Targets = []string{ip}
	}
	start := time.Now()
	cars, _, _ := proto.Discover(a.ctx, p)
	if len(cars) == 0 {
		msg := "차량이 응답하지 않습니다. A PC의 ENET 케이블과 시동(점화)을 확인하세요"
		if ip != "" {
			msg += " (주소 " + ip + ")"
		}
		_ = ctl.send(ctlMsg{T: "check_result", OK: false, Msg: msg})
		return
	}
	v := cars[0]
	if ip != "" {
		v.IP = ip // 물어본 주소로 보여 줍니다(다른 주소가 답해도 E-SYS는 이 주소로 연결 — probe의 같은 처리 참고)
	}
	_ = ctl.send(ctlMsg{T: "check_result", OK: true, Msg: "차량 응답 확인: " + nz(v.VIN, "VIN 없음") + " (" + v.IP + ", A에서 " + strconv.Itoa(max(1, int(time.Since(start).Milliseconds()))) + "ms 만에 응답)"})
	a.Rescan()
}

func (a *Agent) allowed(list []int, port int) bool {
	for _, p := range list {
		if p == port {
			return true
		}
	}
	return false
}

func (a *Agent) handleStream(st *yamux.Stream) {
	defer st.Close()
	_ = st.SetReadDeadline(time.Now().Add(10 * time.Second))
	var req openReq
	if err := readJSONLine(st, &req); err != nil {
		return
	}
	_ = st.SetReadDeadline(time.Time{})
	reply := func(ok bool, msg string) bool {
		_ = st.SetWriteDeadline(time.Now().Add(10 * time.Second))
		err := writeJSONLine(st, openResp{OK: ok, Err: msg})
		_ = st.SetWriteDeadline(time.Time{})
		return err == nil
	}
	switch req.T {
	case "tcp":
		if !a.allowed(a.opt.TCPPorts, req.Port) {
			a.log.Warn("허용하지 않은 포트(%d) 연결 요청을 거절했습니다", req.Port)
			reply(false, "A PC가 허용하지 않은 포트입니다")
			return
		}
	case "udp":
		if !a.allowed(a.opt.UDPPorts, req.Port) {
			reply(false, "A PC가 허용하지 않은 포트입니다")
			return
		}
	default:
		reply(false, "알 수 없는 요청입니다")
		return
	}
	ip := a.targetIP()
	if ip == "" {
		a.log.Warn("E-SYS 연결 요청이 왔지만 아직 차량을 찾지 못했습니다")
		reply(false, "A PC가 아직 차량을 찾지 못했습니다(ENET 케이블·시동 확인)")
		return
	}
	target := net.JoinHostPort(ip, strconv.Itoa(req.Port))
	if req.T == "udp" {
		a.relayUDP(st, ip, target, reply)
		return
	}
	c, err := net.DialTimeout("tcp", target, 5*time.Second)
	if err != nil {
		a.log.Err("차량(%s)에 연결하지 못했습니다: %v", target, err)
		reply(false, "A PC가 차량("+target+")에 연결하지 못했습니다")
		return
	}
	defer c.Close()
	if !reply(true, "") {
		return
	}
	if a.tr.start() {
		a.log.OK("E-SYS 통신 시작 (차량 %s)", target)
	}
	pipe(st, c, &a.tr.toCar, &a.tr.fromCar)
	if last, d, up, down := a.tr.end(); last {
		a.log.Info("E-SYS 통신 끝 (%s, 차량으로 %s · 차량에서 %s)", HumanDuration(d), HumanBytes(up), HumanBytes(down))
		a.Rescan()
	}
}

// relayUDP는 B의 UDP 통로를 차량 주소 ip로 잇습니다. 그사이 차량 주소가 바뀌면 통로를 닫아,
// B가 다음 데이터그램 때 새 통로(새 주소)를 열게 합니다.
func (a *Agent) relayUDP(st *yamux.Stream, ip, target string, reply func(bool, string) bool) {
	raddr, err := net.ResolveUDPAddr("udp4", target)
	if err != nil {
		reply(false, err.Error())
		return
	}
	uc, err := net.DialUDP("udp4", nil, raddr)
	if err != nil {
		reply(false, err.Error())
		return
	}
	defer uc.Close()
	if !reply(true, "") {
		return
	}
	done := make(chan struct{})
	stop := make(chan struct{})
	go func() {
		defer close(done)
		buf := make([]byte, 65535)
		for {
			n, err := uc.Read(buf)
			if err != nil {
				if errors.Is(err, net.ErrClosed) {
					return
				}
				// 차량 쪽 포트가 닫혀 ICMP가 오면 읽기 오류가 한 번 납니다. 잠깐 쉬고 계속 받습니다.
				select {
				case <-stop:
					return
				case <-time.After(50 * time.Millisecond):
				}
				continue
			}
			a.tr.fromCar.Add(int64(n))
			if writeFrame(st, buf[:n]) != nil {
				return
			}
		}
	}()
	buf := make([]byte, 65535)
	for {
		p, err := readFrame(st, buf)
		if err != nil || a.targetIP() != ip {
			break
		}
		if _, err := uc.Write(p); err == nil {
			a.tr.toCar.Add(int64(len(p)))
		}
	}
	close(stop)
	_ = uc.Close()
	<-done
}

// Status는 화면에 보여 줄 상태를 돌려줍니다.
func (a *Agent) Status() AgentStatus {
	a.mu.Lock()
	defer a.mu.Unlock()
	var s AgentStatus
	s.Car.State = a.carState
	s.Car.ManualIP = a.cfg.CarIP
	s.Car.List = append([]proto.Vehicle{}, a.cars...)
	s.Car.Nets = append([]proto.LocalNet{}, a.nets...)
	sort.Slice(s.Car.Nets, func(i, j int) bool { return s.Car.Nets[i].LinkLocal && !s.Car.Nets[j].LinkLocal })
	for _, n := range a.nets {
		if n.LinkLocal {
			s.Car.HasLinkLocal = true
		}
	}
	if a.cfg.CarIP != "" {
		s.Car.Target = a.cfg.CarIP
	} else {
		s.Car.Target = a.selected
	}
	if s.Car.Target != "" {
		v := a.selectedLocked()
		s.Car.Selected = &v
	}
	if !a.lastSeen.IsZero() {
		s.Car.LastSeen = a.lastSeen.Format("15:04:05")
	}
	s.Link = AgentLinkStatus{
		State: a.linkState, Want: a.want, Error: a.linkErr,
		Peer: a.peerName, PeerApp: a.peerApp, Addr: a.peerAddr,
		KeySet: a.key != nil, KeyError: a.keyErr, Override: a.cfg.AddrOverride,
	}
	if a.linkState == "connected" {
		s.Link.RTTms = int(a.rtt.Milliseconds())
		if a.rtt > 0 && s.Link.RTTms == 0 {
			s.Link.RTTms = 1
		}
		s.Link.Since = a.since.Format("15:04:05")
	}
	if a.key != nil {
		k := a.cfg.Key
		if len(k) > 16 {
			k = k[:10] + "…" + k[len(k)-5:]
		}
		s.Link.KeyMasked = k
		s.Link.KeyAddrs = append([]string{}, a.key.Addrs...)
		s.Link.KeyPort = int(a.key.Port)
	}
	s.Traffic = a.tr.status()
	return s
}
