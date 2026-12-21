package link

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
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

// Hub는 E-SYS가 설치된 PC(B)에서 돕니다.
// A의 연결을 받고(기본 포트 26801), 이 PC 안(127.0.0.1)에 차량 포트(6801 등)를 열어 둡니다.
// E-SYS가 'Connection via gateway URL'로 tcp://127.0.0.1:6801에 접속하면 그 연결을 A를 거쳐 차량에 잇습니다.
type Hub struct {
	opt HubOptions
	log *logx.Logger
	id  *Identity

	mu        sync.Mutex
	cfg       HubConfig
	ln        net.Listener
	listenErr string
	locals    []*localPort
	localsMu  sync.Mutex // openLocals를 한 번에 하나만(포트를 다시 여는 도중 겹치지 않게)
	closed    bool

	sess     *yamux.Session
	ctl      *ctlWriter
	peerName string
	peerApp  string
	peerAddr string
	peerID   string // 지금 연결된 A의 기기 번호
	since    time.Time
	rtt      time.Duration
	car      CarInfo
	carKnown bool
	check    CheckResult

	hsSem      chan struct{}        // 인증 중인 연결 수 제한(전체)
	hsPerIP    map[string]int       // 인증 중인 연결 수(주소별)
	replacedAt map[string]time.Time // 다른 A에게 자리를 넘긴 A의 기기 번호 → 그 시각
	notes      map[string]time.Time

	tr traffic
}

const (
	maxHandshakes      = 32
	maxHandshakesPerIP = 8
	// replacedMemory 동안은 자리를 넘긴 A가 '자동으로' 다시 연결해도 받지 않습니다(두 A가 서로 끊는 일을 막음).
	replacedMemory = 24 * time.Hour
)

// HubOptions는 프로그램이 정하는 값입니다(시험에서는 주소와 포트를 바꿉니다).
type HubOptions struct {
	Name         string
	App          string
	ConfigPath   string
	IdentityPath string
	Identity     *Identity // 시험용(있으면 IdentityPath 대신 씀)
	Log          *logx.Logger
	ListenHost   string    // A 연결을 받을 주소(기본: 모든 네트워크)
	ListenPort   int       // 시험용: 0이면 설정의 포트, 음수면 남는 포트
	LocalHost    string    // E-SYS용 포트를 열 주소(기본 127.0.0.1)
	LocalTCP     []PortMap // 기본 6801(E-SYS 포트), 6811, 13400, 3496
	LocalUDP     []PortMap // 기본 6811, 13400
	FixedAddrs   []string  // 시험용: 연결 키에 넣을 주소를 고정
}

// PortMap은 차량 포트(Car)를 이 PC의 어느 포트(Local)로 열지 정합니다. Local이 0이면 남는 포트를 씁니다(시험용).
type PortMap struct {
	Car   int `json:"car"`
	Local int `json:"local"`
}

// HubConfig는 저장해 두는 사용자 설정입니다.
type HubConfig struct {
	Secret     string   `json:"secret"`
	Port       int      `json:"port"`
	ExtraAddrs []string `json:"extra_addrs"`
	ESysPort   int      `json:"esys_port"`
}

// DefaultHubPort는 A의 연결을 받는 기본 포트입니다.
const DefaultHubPort = 26801

// CheckResult는 '차량 응답 확인'의 마지막 결과입니다.
type CheckResult struct {
	Time    string `json:"time"`
	OK      bool   `json:"ok"`
	Msg     string `json:"msg"`
	Pending bool   `json:"pending"`
}

type localPort struct {
	Proto string
	Map   PortMap
	Bound int
	Err   string
	ln    net.Listener
	pc    net.PacketConn
}

// HubStatus는 화면에 보여 줄 B의 상태입니다.
type HubStatus struct {
	Link    HubLinkStatus `json:"link"`
	Car     CarInfo       `json:"car"`
	CarOK   bool          `json:"car_known"`
	ESys    ESysStatus    `json:"esys"`
	Key     KeyStatus     `json:"key"`
	Check   CheckResult   `json:"check"`
	Traffic TrafficStatus `json:"traffic"`
}

type HubLinkStatus struct {
	State      string `json:"state"` // waiting, connected, error
	Peer       string `json:"peer"`
	PeerApp    string `json:"peer_app"`
	Addr       string `json:"addr"`
	RTTms      int    `json:"rtt_ms"`
	Since      string `json:"since"`
	ListenPort int    `json:"listen_port"`
	ListenErr  string `json:"listen_error"`
}

type ESysStatus struct {
	URL   string            `json:"url"`
	Ports []LocalPortStatus `json:"ports"`
}

type LocalPortStatus struct {
	Proto string `json:"proto"`
	Car   int    `json:"car"`
	Local int    `json:"local"`
	OK    bool   `json:"ok"`
	Err   string `json:"err"`
}

type KeyStatus struct {
	Text  string   `json:"text"`
	Addrs []string `json:"addrs"`
	Port  int      `json:"port"`
	Extra []string `json:"extra"`
}

// NewHub는 설정·인증서를 읽고(없으면 만들고) A 연결 받기와 E-SYS 포트를 엽니다.
func NewHub(opt HubOptions) (*Hub, error) {
	if opt.Log == nil {
		opt.Log = logx.New(nil, 0)
	}
	if opt.LocalHost == "" {
		opt.LocalHost = "127.0.0.1"
	}
	h := &Hub{opt: opt, log: opt.Log, hsSem: make(chan struct{}, maxHandshakes), hsPerIP: map[string]int{},
		replacedAt: map[string]time.Time{}, notes: map[string]time.Time{}}
	broken, err := loadConfig(opt.ConfigPath, &h.cfg)
	if err != nil {
		return nil, err
	}
	if broken {
		h.log.Warn("B 설정 파일이 손상되어 새로 만들었습니다(예전 파일은 %s.bad). 연결 키가 바뀌었으니 A에 새 키를 붙여 넣으세요", filepath.Base(opt.ConfigPath))
	}
	dirty := false
	if b, err := hex.DecodeString(h.cfg.Secret); err != nil || len(b) != 16 {
		h.cfg.Secret = hex.EncodeToString(randomBytes(16))
		dirty = true
	}
	if h.cfg.Port <= 0 || h.cfg.Port > 65535 {
		h.cfg.Port = DefaultHubPort
		dirty = true
	}
	if h.cfg.ESysPort <= 0 || h.cfg.ESysPort > 65535 {
		h.cfg.ESysPort = proto.PortHSFZDiag
		dirty = true
	}
	if dirty {
		if err := saveJSON(opt.ConfigPath, h.cfg); err != nil {
			return nil, fmt.Errorf("설정 저장 실패: %w", err)
		}
	}
	h.id = opt.Identity
	if h.id == nil {
		id, recreated, err := LoadOrCreateIdentity(opt.IdentityPath)
		if err != nil {
			return nil, fmt.Errorf("인증서 준비 실패: %w", err)
		}
		if recreated {
			h.log.Warn("인증서 파일이 손상되어 새로 만들었습니다(예전 파일은 %s.bad). 연결 키가 바뀌었으니 A에 새 키를 붙여 넣으세요", filepath.Base(opt.IdentityPath))
		}
		h.id = id
	}
	h.listen()
	h.openLocals()
	return h, nil
}

// Close는 모든 연결과 포트를 닫습니다.
func (h *Hub) Close() {
	h.mu.Lock()
	h.closed = true
	if h.ln != nil {
		_ = h.ln.Close()
	}
	for _, lp := range h.locals {
		lp.close()
	}
	sess := h.sess
	h.mu.Unlock()
	if sess != nil {
		_ = sess.Close()
	}
}

func (lp *localPort) close() {
	if lp.ln != nil {
		_ = lp.ln.Close()
	}
	if lp.pc != nil {
		_ = lp.pc.Close()
	}
}

func (h *Hub) secret() []byte {
	h.mu.Lock()
	defer h.mu.Unlock()
	b, _ := hex.DecodeString(h.cfg.Secret)
	return b
}

// ---- A 연결 받기 ----

func (h *Hub) listen() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.ln != nil {
		_ = h.ln.Close()
		h.ln = nil
	}
	port := h.cfg.Port
	if h.opt.ListenPort > 0 {
		port = h.opt.ListenPort
	} else if h.opt.ListenPort < 0 {
		port = 0
	}
	ln, err := net.Listen("tcp", net.JoinHostPort(h.opt.ListenHost, strconv.Itoa(port)))
	if err != nil {
		h.listenErr = fmt.Sprintf("A 연결을 받을 포트 %d를 열지 못했습니다: %s", port, portErr(port, err))
		h.log.Err("%s", h.listenErr)
		return
	}
	h.ln = ln
	h.listenErr = ""
	h.log.Info("A PC의 연결을 기다립니다 (포트 %d)", ln.Addr().(*net.TCPAddr).Port)
	go h.serve(ln)
}

func (h *Hub) serve(ln net.Listener) {
	for {
		c, err := ln.Accept()
		if err != nil {
			if errors.Is(err, net.ErrClosed) {
				return
			}
			time.Sleep(100 * time.Millisecond)
			continue
		}
		go h.handleConn(c)
	}
}

func remoteIP(c net.Conn) string {
	if a, ok := c.RemoteAddr().(*net.TCPAddr); ok {
		return a.IP.String()
	}
	host, _, _ := net.SplitHostPort(c.RemoteAddr().String())
	return host
}

// hsAcquire는 인증 중인 연결 자리를 잡습니다. 한 주소가 자리를 다 차지하지 못하게 주소별로도 제한하고,
// 자리가 없으면 곧바로 끊지 않고 잠시 기다립니다(빈 연결 몇 개로 진짜 A가 막히지 않도록).
func (h *Hub) hsAcquire(ip string) bool {
	h.mu.Lock()
	if h.hsPerIP[ip] >= maxHandshakesPerIP {
		h.mu.Unlock()
		return false
	}
	h.hsPerIP[ip]++
	h.mu.Unlock()
	select {
	case h.hsSem <- struct{}{}:
		return true
	case <-time.After(5 * time.Second):
		h.hsDrop(ip)
		return false
	}
}

func (h *Hub) hsRelease(ip string) {
	<-h.hsSem
	h.hsDrop(ip)
}

func (h *Hub) hsDrop(ip string) {
	h.mu.Lock()
	if h.hsPerIP[ip]--; h.hsPerIP[ip] <= 0 {
		delete(h.hsPerIP, ip)
	}
	h.mu.Unlock()
}

// admitLocked는 인증을 마친 A를 받을지 정합니다. 받지 않으면 이유(code)와 A에 보여 줄 안내를 돌려줍니다.
//   - 연결된 A가 없거나, 같은 A(기기 번호가 같음)가 다시 연결하면 받습니다(이전 연결은 끊긴 것).
//   - 다른 A가 E-SYS로 통신 중이면 받지 않습니다(코딩 중인 연결을 끊지 않도록).
//   - 다른 A에게 자리를 넘긴 A가 '자동으로' 다시 연결하면 받지 않습니다(두 A가 서로 끊는 일을 막음).
//     그 A에서 사용자가 '연결'을 직접 누르면 받습니다.
func (h *Hub) admitLocked(hl hello) (code, msg string) {
	if h.sess == nil || h.sess.IsClosed() || (hl.ID != "" && hl.ID == h.peerID) {
		return "", ""
	}
	other := nz(h.peerName, "이름 없음")
	if h.tr.count() > 0 {
		return "busy", fmt.Sprintf("B PC가 다른 A PC(%s)를 거쳐 E-SYS 통신 중이라 연결하지 않았습니다. 그쪽 작업이 끝난 뒤 다시 '연결'을 누르세요", other)
	}
	if t, ok := h.replacedAt[hl.ID]; ok && !hl.Manual && time.Since(t) < replacedMemory {
		return "replaced", fmt.Sprintf("다른 A PC(%s)가 B PC를 쓰고 있어 자동 연결을 멈췄습니다. 이 PC로 쓰려면 '연결'을 누르세요", other)
	}
	return "", ""
}

func (h *Hub) rememberReplacedLocked(id string) {
	now := time.Now()
	for k, t := range h.replacedAt {
		if now.Sub(t) > replacedMemory {
			delete(h.replacedAt, k)
		}
	}
	h.replacedAt[id] = now
}

// sayBye는 A에게 연결을 받지 않거나 끊는 이유를 알리고, A가 먼저 닫기를 잠시 기다린 뒤 닫습니다
// (곧바로 닫으면 안내가 A에 닿기 전에 연결이 끊길 수 있음).
func sayBye(sess *yamux.Session, cw *ctlWriter, code, msg string) {
	_ = cw.send(ctlMsg{T: "bye", Code: code, Msg: msg})
	select {
	case <-sess.CloseChan():
	case <-time.After(3 * time.Second):
	}
	_ = sess.Close()
}

func (h *Hub) handleConn(c net.Conn) {
	ip := remoteIP(c)
	if !h.hsAcquire(ip) {
		_ = c.Close()
		return
	}
	tc, hl, err := serverHandshake(c, h.id, h.secret(), h.opt.Name, h.opt.App)
	h.hsRelease(ip)
	if err != nil {
		_ = c.Close()
		switch {
		case errors.Is(err, ErrBadKey):
			// 비밀값이 128비트라 무작위 대입은 현실적으로 불가능합니다. 그래서 주소를 막지 않고(같은 공유기·통신사
			// 주소를 쓰는 진짜 A까지 막힐 수 있음) 기록만 너무 자주 남지 않게 합니다.
			h.note("badkey", 30*time.Second, true, "맞지 않는 연결 키로 접속을 시도했습니다 (%s). A에 지금 연결 키를 다시 붙여 넣으세요", ip)
		case errors.Is(err, ErrVersion):
			h.note("version", 30*time.Second, true, "버전이 다른 A 프로그램이 접속했습니다 (%s, %s). 두 PC의 프로그램 버전을 맞추세요", ip, hl.App)
		}
		return // 그 밖의 실패(포트 검색 등)는 기록하지 않습니다.
	}

	sess, err := yamux.Server(tc, muxConfig())
	if err != nil {
		_ = tc.Close()
		return
	}
	stCh := make(chan *yamux.Stream, 1)
	go func() {
		st, err := sess.AcceptStream()
		if err != nil {
			close(stCh)
			return
		}
		stCh <- st
	}()
	var st *yamux.Stream
	select {
	case st = <-stCh:
	case <-time.After(10 * time.Second):
	}
	if st == nil {
		_ = sess.Close()
		return
	}
	_ = st.SetReadDeadline(time.Now().Add(10 * time.Second))
	var first ctlMsg
	if err := readJSONLine(st, &first); err != nil || first.T != "ctl" {
		_ = sess.Close()
		return
	}
	_ = st.SetReadDeadline(time.Time{})
	addr := c.RemoteAddr().String()
	cw := &ctlWriter{st: st}
	name := nz(hl.Name, "이름 없음")

	h.mu.Lock()
	if code, msg := h.admitLocked(hl); code != "" {
		h.mu.Unlock()
		if code == "busy" {
			h.note("busy", 30*time.Second, true, "다른 A PC(%s, %s)가 연결하려 했지만 지금 A PC가 E-SYS 통신 중이라 받지 않았습니다", name, ip)
		} else {
			h.note("replaced", 30*time.Second, false, "A PC(%s)가 자동으로 다시 연결하려 했지만 다른 A PC를 쓰는 중이라 받지 않았습니다", name)
		}
		sayBye(sess, cw, code, msg)
		return
	}
	old, oldCtl, oldID := h.sess, h.ctl, h.peerID
	sameA := old != nil && hl.ID != "" && hl.ID == oldID
	h.sess, h.ctl = sess, cw
	h.peerName, h.peerApp, h.peerAddr, h.peerID = hl.Name, hl.App, addr, hl.ID
	h.since = time.Now()
	h.rtt = 0
	h.carKnown = false
	h.car = CarInfo{}
	h.check = CheckResult{}
	delete(h.replacedAt, hl.ID)
	if old != nil && !sameA && oldID != "" {
		h.rememberReplacedLocked(oldID)
	}
	h.mu.Unlock()
	_ = cw.send(ctlMsg{T: "ok"})
	if old != nil {
		if sameA {
			_ = old.Close()
			h.log.Info("A PC가 다시 연결해 이전 연결을 닫았습니다")
		} else {
			h.log.Info("다른 A PC(%s)가 연결해 이전 A PC의 연결을 넘겨받았습니다", name)
			go sayBye(old, oldCtl, "replaced", fmt.Sprintf("다른 A PC(%s)가 B PC에 연결해 이 PC의 연결을 넘겨받았습니다. 이 PC로 다시 쓰려면 '연결'을 누르세요", name))
		}
	}
	h.log.OK("A PC(%s)가 연결됐습니다: %s", name, addr)

	go h.pingLoop(sess)
	go h.ctlReader(sess, st)
	go func() { // A가 더 여는 통로는 쓰지 않으므로 닫습니다.
		for {
			x, err := sess.AcceptStream()
			if err != nil {
				return
			}
			_ = x.Close()
		}
	}()
	<-sess.CloseChan()
	h.mu.Lock()
	cur := h.sess == sess
	since := h.since
	if cur {
		h.sess, h.ctl = nil, nil
		h.rtt = 0
		h.carKnown = false
	}
	closed := h.closed
	h.mu.Unlock()
	if cur && !closed {
		h.log.Warn("A PC와 연결이 끊어졌습니다 (%s 동안 연결됨). A가 다시 연결하기를 기다립니다", HumanDuration(time.Since(since)))
	}
}

func (h *Hub) pingLoop(sess *yamux.Session) {
	t := time.NewTicker(2 * time.Second)
	defer t.Stop()
	for {
		rtt, err := sess.Ping()
		if err != nil {
			return
		}
		h.mu.Lock()
		if h.sess == sess {
			h.rtt = rtt
		}
		h.mu.Unlock()
		select {
		case <-sess.CloseChan():
			return
		case <-t.C:
		}
	}
}

func (h *Hub) ctlReader(sess *yamux.Session, st *yamux.Stream) {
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
		switch m.T {
		case "car":
			if m.Car == nil {
				continue
			}
			h.mu.Lock()
			if h.sess != sess {
				h.mu.Unlock()
				return
			}
			prev, known := h.car, h.carKnown
			h.car, h.carKnown = *m.Car, true
			h.mu.Unlock()
			if !known || prev.State != m.Car.State || prev.IP != m.Car.IP || prev.VIN != m.Car.VIN {
				switch m.Car.State {
				case "found":
					h.log.OK("A가 차량을 찾았습니다: %s (%s)", nz(m.Car.VIN, "VIN 없음"), m.Car.IP)
				case "lost":
					h.log.Warn("A 쪽 차량이 응답하지 않습니다 (ENET 케이블·시동 확인)")
				case "manual":
					h.log.Info("A가 직접 입력한 차량 주소를 씁니다: %s", m.Car.IP)
				default:
					h.log.Info("A가 차량을 찾는 중입니다")
				}
			}
		case "check_result":
			h.mu.Lock()
			h.check = CheckResult{Time: time.Now().Format("15:04:05"), OK: m.OK, Msg: m.Msg}
			h.mu.Unlock()
			if m.OK {
				h.log.OK("%s", m.Msg)
			} else {
				h.log.Warn("%s", m.Msg)
			}
		}
	}
}

// CheckCar는 A에게 차량이 응답하는지 확인해 달라고 합니다(결과는 상태의 check에 들어옴).
func (h *Hub) CheckCar() error {
	h.mu.Lock()
	ctl := h.ctl
	if ctl != nil {
		h.check = CheckResult{Time: time.Now().Format("15:04:05"), Pending: true, Msg: "A에 확인을 요청했습니다…"}
	}
	h.mu.Unlock()
	if ctl == nil {
		return errors.New("A PC가 연결되어 있지 않습니다")
	}
	return ctl.send(ctlMsg{T: "check"})
}

func (h *Hub) session() *yamux.Session {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.sess
}

// note는 같은 안내를 짧은 시간에 여러 번 남기지 않게 합니다(E-SYS가 접속을 거듭 시도할 때).
func (h *Hub) note(key string, every time.Duration, warn bool, format string, a ...any) {
	h.mu.Lock()
	last := h.notes[key]
	if time.Since(last) < every {
		h.mu.Unlock()
		return
	}
	h.notes[key] = time.Now()
	h.mu.Unlock()
	if warn {
		h.log.Warn(format, a...)
	} else {
		h.log.Info(format, a...)
	}
}

// ---- E-SYS용 포트 ----

func (h *Hub) portMaps() (tcp, udp []PortMap) {
	tcp, udp = h.opt.LocalTCP, h.opt.LocalUDP
	if len(tcp) == 0 {
		tcp = []PortMap{
			{Car: proto.PortHSFZDiag, Local: h.cfg.ESysPort},
			{Car: proto.PortHSFZControl, Local: proto.PortHSFZControl},
			{Car: proto.PortDoIP, Local: proto.PortDoIP},
			{Car: proto.PortDoIPTLS, Local: proto.PortDoIPTLS},
		}
	}
	if len(udp) == 0 {
		udp = []PortMap{
			{Car: proto.PortHSFZControl, Local: proto.PortHSFZControl},
			{Car: proto.PortDoIP, Local: proto.PortDoIP},
		}
	}
	return tcp, udp
}

func (h *Hub) openLocals() {
	h.localsMu.Lock()
	defer h.localsMu.Unlock()
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return
	}
	old := h.locals
	h.locals = nil
	tcp, udp := h.portMaps()
	h.mu.Unlock()
	for _, lp := range old {
		lp.close()
	}

	var locals []*localPort
	for _, m := range tcp {
		lp := &localPort{Proto: "tcp", Map: m}
		ln, err := net.Listen("tcp4", net.JoinHostPort(h.opt.LocalHost, strconv.Itoa(m.Local)))
		if err != nil {
			lp.Err = portErr(m.Local, err)
			if m.Car == proto.PortHSFZDiag {
				h.log.Err("E-SYS용 포트 %d를 열지 못했습니다: %s", m.Local, lp.Err)
			}
		} else {
			lp.ln = ln
			lp.Bound = ln.Addr().(*net.TCPAddr).Port
			go h.acceptLocal(ln, m.Car)
		}
		locals = append(locals, lp)
	}
	for _, m := range udp {
		lp := &localPort{Proto: "udp", Map: m}
		pc, err := net.ListenPacket("udp4", net.JoinHostPort(h.opt.LocalHost, strconv.Itoa(m.Local)))
		if err != nil {
			lp.Err = portErr(m.Local, err)
		} else {
			lp.pc = pc
			lp.Bound = pc.LocalAddr().(*net.UDPAddr).Port
			go h.udpLocal(pc, m.Car)
		}
		locals = append(locals, lp)
	}
	h.mu.Lock()
	if h.closed { // 여는 사이에 프로그램이 끝남
		h.mu.Unlock()
		for _, lp := range locals {
			lp.close()
		}
		return
	}
	h.locals = locals
	h.mu.Unlock()
	if url := h.ESysURL(); url != "" {
		h.log.Info("E-SYS 접속 주소: %s", url)
	}
}

func portErr(port int, err error) string {
	s := err.Error()
	switch {
	case strings.Contains(s, "address already in use") || strings.Contains(s, "Only one usage"):
		return fmt.Sprintf("포트 %d를 이미 다른 프로그램이 쓰고 있습니다", port)
	case strings.Contains(s, "forbidden by its access permissions") || strings.Contains(s, "permission denied"):
		return fmt.Sprintf("Windows가 포트 %d를 예약해 두어 쓸 수 없습니다(Hyper-V·WSL 등). 다른 포트를 정하세요", port)
	}
	return s
}

// LocalPort는 차량 포트에 대응하는 이 PC 포트(실제로 연 번호)를 돌려줍니다. 못 열었으면 0.
func (h *Hub) LocalPort(proto string, carPort int) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, lp := range h.locals {
		if lp.Proto == proto && lp.Map.Car == carPort {
			return lp.Bound
		}
	}
	return 0
}

// ESysURL은 E-SYS의 'Connection via gateway URL'에 넣을 주소입니다.
func (h *Hub) ESysURL() string {
	p := h.LocalPort("tcp", proto.PortHSFZDiag)
	if p == 0 {
		return ""
	}
	return fmt.Sprintf("tcp://%s:%d", h.opt.LocalHost, p)
}

func (h *Hub) acceptLocal(ln net.Listener, carPort int) {
	for {
		c, err := ln.Accept()
		if err != nil {
			if errors.Is(err, net.ErrClosed) {
				return
			}
			time.Sleep(50 * time.Millisecond)
			continue
		}
		go h.forwardTCP(c, carPort)
	}
}

func (h *Hub) forwardTCP(c net.Conn, carPort int) {
	defer c.Close()
	sess := h.session()
	if sess == nil {
		h.note("noA", 15*time.Second, true, "E-SYS가 접속했지만 A PC가 연결되어 있지 않아 끊었습니다. A에서 '연결'을 누르세요")
		return
	}
	st, err := sess.OpenStream()
	if err != nil {
		return
	}
	defer st.Close()
	if err := writeJSONLine(st, openReq{T: "tcp", Port: carPort}); err != nil {
		return
	}
	_ = st.SetReadDeadline(time.Now().Add(12 * time.Second))
	var resp openResp
	if err := readJSONLine(st, &resp); err != nil {
		h.note("noResp", 15*time.Second, true, "A PC가 응답하지 않아 E-SYS 연결을 끊었습니다")
		return
	}
	_ = st.SetReadDeadline(time.Time{})
	if !resp.OK {
		h.note("fail:"+resp.Err, 15*time.Second, true, "E-SYS 연결 실패: %s", resp.Err)
		return
	}
	if h.tr.start() {
		h.log.OK("E-SYS 통신 시작 (포트 %d → A → 차량)", carPort)
	}
	pipe(c, st, &h.tr.toCar, &h.tr.fromCar)
	if last, d, up, down := h.tr.end(); last {
		h.log.Info("E-SYS 통신 끝 (%s, 차량으로 %s · 차량에서 %s)", HumanDuration(d), HumanBytes(up), HumanBytes(down))
	}
}

// udpLocal은 E-SYS가 이 PC의 UDP 포트(6811 등)로 보낸 데이터그램을 A를 거쳐 차량에 보내고 답을 돌려줍니다.
// A 연결마다 통로 하나를 처음 데이터그램이 올 때 열고, A가 그 통로를 닫으면(차량 주소가 바뀜 등) 다음 데이터그램 때 새로 엽니다.
func (h *Hub) udpLocal(pc net.PacketConn, carPort int) {
	var mu sync.Mutex
	var peer net.Addr
	var st *yamux.Stream
	var stSess *yamux.Session
	var stDead chan struct{}
	drop := func() {
		if st != nil {
			_ = st.Close()
		}
		st, stSess, stDead = nil, nil, nil
	}
	buf := make([]byte, 65535)
	for {
		n, from, err := pc.ReadFrom(buf)
		if err != nil {
			if errors.Is(err, net.ErrClosed) {
				drop()
				return
			}
			continue
		}
		mu.Lock()
		peer = from
		mu.Unlock()
		sess := h.session()
		if sess == nil {
			continue
		}
		if st != nil {
			select {
			case <-stDead:
				drop()
			default:
				if stSess != sess {
					drop()
				}
			}
		}
		if st == nil {
			s, err := sess.OpenStream()
			if err != nil {
				continue
			}
			if writeJSONLine(s, openReq{T: "udp", Port: carPort}) != nil {
				_ = s.Close()
				continue
			}
			_ = s.SetReadDeadline(time.Now().Add(12 * time.Second))
			var resp openResp
			if readJSONLine(s, &resp) != nil || !resp.OK {
				_ = s.Close()
				continue
			}
			_ = s.SetReadDeadline(time.Time{})
			st, stSess, stDead = s, sess, make(chan struct{})
			go func(s *yamux.Stream, dead chan struct{}) {
				defer close(dead)
				rb := make([]byte, 65535)
				for {
					p, err := readFrame(s, rb)
					if err != nil {
						return
					}
					h.tr.fromCar.Add(int64(len(p)))
					mu.Lock()
					to := peer
					mu.Unlock()
					_, _ = pc.WriteTo(p, to)
				}
			}(s, stDead)
		}
		_ = st.SetWriteDeadline(time.Now().Add(2 * time.Second)) // A가 못 받는 동안 이 순환이 멈추지 않게
		if writeFrame(st, buf[:n]) != nil {
			drop()
			continue
		}
		h.tr.toCar.Add(int64(n))
	}
}

// ---- 설정 ----

// routeIPs는 네트워크 목록을 얻지 못했을 때(드물게 Windows 네트워크 API 실패) 쓰는 예비 방법입니다.
// UDP 소켓을 '연결'만 하면(아무것도 보내지 않음) 운영체제가 그 목적지로 갈 때 쓸 이 PC 주소를 정해 주므로
// Tailscale(100.100.100.100)·Radmin VPN(26.x)·인터넷 방향 주소를 알아낼 수 있습니다.
func routeIPs() []net.IP {
	var out []net.IP
	seen := map[string]bool{}
	for _, dst := range []string{"100.100.100.100:53", "26.0.0.1:53", "8.8.8.8:53"} {
		c, err := net.Dial("udp4", dst)
		if err != nil {
			continue
		}
		ua, _ := c.LocalAddr().(*net.UDPAddr)
		_ = c.Close()
		if ua == nil {
			continue
		}
		ip := ua.IP.To4()
		if ip == nil || ip.IsLoopback() || ip.IsUnspecified() || ip.IsLinkLocalUnicast() || seen[ip.String()] {
			continue
		}
		seen[ip.String()] = true
		out = append(out, ip)
	}
	return out
}

// KeyAddrs는 연결 키에 넣을 이 PC의 주소들입니다.
// 직접 적은 외부 주소 → Tailscale(100.64~127) → Radmin VPN(26.x) → 사설망 → 그 밖의 순서이고,
// ENET 직결 주소(169.254.x.x)는 원격에서 쓸 수 없어 뺍니다.
func (h *Hub) KeyAddrs() []string {
	h.mu.Lock()
	extra := append([]string{}, h.cfg.ExtraAddrs...)
	fixed := h.opt.FixedAddrs
	h.mu.Unlock()
	if fixed != nil {
		return append(extra, fixed...)
	}
	var ips []net.IP
	for _, n := range proto.LocalNets() {
		ip := net.ParseIP(n.IP).To4()
		if ip == nil || n.LinkLocal {
			continue
		}
		ips = append(ips, ip)
	}
	if len(ips) == 0 {
		ips = routeIPs()
	}
	rank := func(ip net.IP) int {
		switch {
		case ip[0] == 100 && ip[1] >= 64 && ip[1] <= 127:
			return 0
		case ip[0] == 26:
			return 1
		case ip.IsPrivate():
			return 2
		}
		return 3
	}
	sort.SliceStable(ips, func(i, j int) bool {
		ri, rj := rank(ips[i]), rank(ips[j])
		if ri != rj {
			return ri < rj
		}
		return strings.Compare(ips[i].String(), ips[j].String()) < 0
	})
	out := extra
	for _, ip := range ips {
		if len(out) >= maxAddrs {
			break
		}
		out = append(out, ip.String())
	}
	return out
}

// Key는 지금의 연결 키입니다.
func (h *Hub) Key() ConnKey {
	var k ConnKey
	copy(k.Secret[:], h.secret())
	k.Pin = h.id.Pin
	h.mu.Lock()
	port := h.cfg.Port
	if h.ln != nil {
		port = h.ln.Addr().(*net.TCPAddr).Port
	}
	h.mu.Unlock()
	k.Port = uint16(port)
	k.Addrs = h.KeyAddrs()
	return k
}

// updateCfgLocked는 설정을 바꿔 저장합니다. 저장하지 못하면 바꾸지 않습니다(화면·실제 동작과 파일이 어긋나지 않게).
func (h *Hub) updateCfgLocked(f func(*HubConfig)) error {
	c := h.cfg
	c.ExtraAddrs = append([]string(nil), h.cfg.ExtraAddrs...)
	f(&c)
	if err := saveJSON(h.opt.ConfigPath, c); err != nil {
		return fmt.Errorf("설정을 저장하지 못해 바꾸지 않았습니다: %w", err)
	}
	h.cfg = c
	return nil
}

// RegenerateKey는 비밀값을 새로 만듭니다. 예전 키를 가진 A는 더 이상 연결할 수 없습니다.
func (h *Hub) RegenerateKey() error {
	h.mu.Lock()
	err := h.updateCfgLocked(func(c *HubConfig) { c.Secret = hex.EncodeToString(randomBytes(16)) })
	sess := h.sess
	h.mu.Unlock()
	if err != nil {
		return err
	}
	if sess != nil {
		_ = sess.Close()
	}
	h.log.OK("새 연결 키를 만들었습니다. 예전 키로는 연결할 수 없습니다. A에 새 키를 붙여 넣으세요")
	return nil
}

// SetPort는 A의 연결을 받을 포트를 바꿉니다. 새 포트를 먼저 열어 보고, 열리지 않으면 아무것도 바꾸지 않습니다.
func (h *Hub) SetPort(p int) error {
	if p < 1024 || p > 65535 {
		return errors.New("포트는 1024~65535 사이로 정하세요")
	}
	h.mu.Lock()
	cur := 0
	if h.ln != nil {
		cur = h.ln.Addr().(*net.TCPAddr).Port
	}
	listenPort := p
	if h.opt.ListenPort > 0 {
		listenPort = h.opt.ListenPort
	} else if h.opt.ListenPort < 0 {
		listenPort = 0
	}
	h.mu.Unlock()
	var ln net.Listener
	if listenPort == 0 || listenPort != cur {
		var err error
		ln, err = net.Listen("tcp", net.JoinHostPort(h.opt.ListenHost, strconv.Itoa(listenPort)))
		if err != nil {
			return fmt.Errorf("포트 %d를 열 수 없어 바꾸지 않았습니다: %s", p, portErr(p, err))
		}
	}
	h.mu.Lock()
	err := errors.New("프로그램을 끝내는 중입니다")
	if !h.closed {
		err = h.updateCfgLocked(func(c *HubConfig) { c.Port = p })
	}
	if err != nil {
		h.mu.Unlock()
		if ln != nil {
			_ = ln.Close()
		}
		return err
	}
	var old net.Listener
	if ln != nil {
		old, h.ln = h.ln, ln
		h.listenErr = ""
	}
	h.mu.Unlock()
	if ln != nil {
		if old != nil {
			_ = old.Close()
		}
		go h.serve(ln)
	}
	h.log.Info("연결 받는 포트를 %d로 바꿨습니다. A에 새 연결 키를 붙여 넣으세요", p)
	return nil
}

// SetExtraAddrs는 연결 키에 넣을 외부 주소(공유기 DDNS·공인 IP 등)를 정합니다.
func (h *Hub) SetExtraAddrs(s string) error {
	list := SplitAddrList(s)
	for _, a := range list {
		if len(a) > maxHostLen || strings.ContainsAny(a, "/\\@ ") {
			return fmt.Errorf("주소 형식이 아닙니다: %s", a)
		}
	}
	if len(list) > 4 {
		return errors.New("외부 주소는 4개까지 적을 수 있습니다")
	}
	h.mu.Lock()
	err := h.updateCfgLocked(func(c *HubConfig) { c.ExtraAddrs = list })
	h.mu.Unlock()
	if err == nil {
		h.log.Info("외부 주소를 저장했습니다: %s", nz(strings.Join(list, ", "), "(없음)"))
	}
	return err
}

// SetESysPort는 E-SYS가 접속할 이 PC의 포트(기본 6801)를 바꿉니다.
func (h *Hub) SetESysPort(p int) error {
	if p < 1024 || p > 65535 {
		return errors.New("포트는 1024~65535 사이로 정하세요")
	}
	h.mu.Lock()
	err := h.updateCfgLocked(func(c *HubConfig) { c.ESysPort = p })
	h.mu.Unlock()
	if err != nil {
		return err
	}
	h.openLocals()
	return nil
}

// Status는 화면에 보여 줄 상태입니다.
func (h *Hub) Status() HubStatus {
	k := h.Key()
	url := h.ESysURL()
	h.mu.Lock()
	defer h.mu.Unlock()
	var s HubStatus
	s.Link = HubLinkStatus{State: "waiting", ListenPort: int(k.Port), ListenErr: h.listenErr}
	if h.listenErr != "" {
		s.Link.State = "error"
	}
	if h.sess != nil {
		s.Link.State = "connected"
		s.Link.Peer, s.Link.PeerApp, s.Link.Addr = h.peerName, h.peerApp, h.peerAddr
		s.Link.RTTms = int(h.rtt.Milliseconds())
		if h.rtt > 0 && s.Link.RTTms == 0 {
			s.Link.RTTms = 1
		}
		s.Link.Since = h.since.Format("15:04:05")
	}
	s.Car, s.CarOK = h.car, h.carKnown
	s.ESys.URL = url
	for _, lp := range h.locals {
		s.ESys.Ports = append(s.ESys.Ports, LocalPortStatus{Proto: lp.Proto, Car: lp.Map.Car, Local: lp.Bound, OK: lp.Err == "", Err: lp.Err})
	}
	s.Key = KeyStatus{Text: k.String(), Addrs: k.Addrs, Port: int(k.Port), Extra: append([]string{}, h.cfg.ExtraAddrs...)}
	s.Check = h.check
	s.Traffic = h.tr.status()
	return s
}
