package link

import (
	"bytes"
	"crypto/rand"
	"net"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"enetremote/internal/fakecar"
	"enetremote/internal/logx"
	"enetremote/internal/proto"
)

type rig struct {
	t     *testing.T
	car   *fakecar.Car
	hub   *Hub
	agent *Agent
	hlog  *logx.Logger
	alog  *logx.Logger
	dir   string
}

// newRig는 가상 차량(carIP) + B(Hub) + A(Agent)를 띄웁니다. 모두 이 PC 안(루프백)에서 돕니다.
func newRig(t *testing.T, carIP string) *rig {
	t.Helper()
	r := &rig{t: t, dir: t.TempDir(), hlog: logx.New(nil, 500), alog: logx.New(nil, 500)}
	last := carIP[strings.LastIndex(carIP, ".")+1:]
	car, err := fakecar.Start(carIP, "WBAFAKE"+strings.Repeat("0", 10-len(last))+last, false) // VIN 17자
	if err != nil {
		t.Fatal(err)
	}
	r.car = car
	id, err := NewIdentity()
	if err != nil {
		t.Fatal(err)
	}
	r.hub, err = NewHub(HubOptions{
		Name: "B-시험", App: "test", ConfigPath: filepath.Join(r.dir, "b.json"), Identity: id, Log: r.hlog,
		ListenHost: "127.0.0.1", ListenPort: -1, LocalHost: "127.0.0.1",
		LocalTCP:   []PortMap{{Car: proto.PortHSFZDiag}, {Car: proto.PortHSFZControl}},
		LocalUDP:   []PortMap{{Car: proto.PortHSFZControl}},
		FixedAddrs: []string{"127.0.0.1"},
	})
	if err != nil {
		t.Fatal(err)
	}
	r.agent = r.newAgent("a.json", r.alog)
	t.Cleanup(func() {
		r.agent.Close()
		r.hub.Close()
		r.car.Close()
	})
	return r
}

func (r *rig) newAgent(cfg string, log *logx.Logger) *Agent {
	a, err := NewAgent(AgentOptions{Name: "A-시험", App: "test", ConfigPath: filepath.Join(r.dir, cfg), Log: log, ProbeEvery: 300 * time.Millisecond})
	if err != nil {
		r.t.Fatal(err)
	}
	return a
}

func waitFor(t *testing.T, what string, d time.Duration, f func() bool) {
	t.Helper()
	end := time.Now().Add(d)
	for time.Now().Before(end) {
		if f() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("시간 안에 되지 않음: %s", what)
}

func logsContain(l *logx.Logger, s string) bool {
	for _, ln := range l.Lines(0) {
		if strings.Contains(ln.Msg, s) {
			return true
		}
	}
	return false
}

func (r *rig) connect() {
	r.t.Helper()
	if err := r.agent.SetCarIP(r.car.IP); err != nil {
		r.t.Fatal(err)
	}
	if err := r.agent.SetKey(r.hub.Key().String()); err != nil {
		r.t.Fatal(err)
	}
	if err := r.agent.Connect(); err != nil {
		r.t.Fatal(err)
	}
	waitFor(r.t, "A-B 연결", 5*time.Second, func() bool {
		return r.hub.Status().Link.State == "connected" && r.agent.Status().Link.State == "connected"
	})
	waitFor(r.t, "B가 차량 정보를 받음", 5*time.Second, func() bool {
		s := r.hub.Status()
		return s.CarOK && s.Car.State == "found" && s.Car.VIN == r.car.VIN
	})
}

func (r *rig) esysDial() net.Conn {
	r.t.Helper()
	c, err := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(r.hub.LocalPort("tcp", proto.PortHSFZDiag)), 2*time.Second)
	if err != nil {
		r.t.Fatal(err)
	}
	_ = c.SetDeadline(time.Now().Add(10 * time.Second))
	return c
}

func TestEndToEnd(t *testing.T) {
	r := newRig(t, "127.0.0.31")
	r.connect()

	// 1) E-SYS가 B의 6801로 접속해 VIN 읽기 → A를 거쳐 차량이 답함
	c := r.esysDial()
	resp, err := fakecar.Request(c, []byte{0x22, 0xF1, 0x90})
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(resp, append([]byte{0x62, 0xF1, 0x90}, r.car.VIN...)) {
		t.Fatalf("VIN 응답이 다름: %x", resp)
	}
	// 2) 큰 자료(300KB)가 빠짐없이 그대로 오가는지
	big := make([]byte, 300*1024)
	_, _ = rand.Read(big)
	echo, err := fakecar.Request(c, append([]byte{0x31, 'E'}, big...))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(echo, append([]byte{0x71, 'E'}, big...)) {
		t.Fatalf("큰 자료가 달라짐 (길이 %d)", len(echo))
	}
	if s := r.hub.Status().Traffic; s.Active != 1 || s.ToCar < int64(len(big)) {
		t.Fatalf("통신량 표시: %+v", s)
	}
	_ = c.Close()
	waitFor(t, "통신 끝 기록", 3*time.Second, func() bool { return r.agent.Status().Traffic.Active == 0 && r.hub.Status().Traffic.Active == 0 })
	if !logsContain(r.alog, "E-SYS 통신 끝") || !logsContain(r.hlog, "E-SYS 통신 시작") {
		t.Fatal("통신 시작·끝 기록이 없음")
	}

	// 3) UDP 6811 식별 요청도 A를 거쳐 차량이 답함
	uc, err := net.Dial("udp4", "127.0.0.1:"+strconv.Itoa(r.hub.LocalPort("udp", proto.PortHSFZControl)))
	if err != nil {
		t.Fatal(err)
	}
	defer uc.Close()
	_ = uc.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err := uc.Write(proto.HSFZIdentRequest); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 1500)
	n, err := uc.Read(buf)
	if err != nil {
		t.Fatal(err)
	}
	if id, ok := proto.ParseHSFZIdent(buf[:n]); !ok || id.VIN != r.car.VIN {
		t.Fatalf("UDP 식별 응답: %x", buf[:n])
	}

	// 4) B 화면의 '차량 응답 확인'
	if err := r.hub.CheckCar(); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "차량 응답 확인", 5*time.Second, func() bool {
		ck := r.hub.Status().Check
		return !ck.Pending && ck.OK && strings.Contains(ck.Msg, r.car.VIN)
	})

	// 5) 지연 시간이 측정됨
	waitFor(t, "지연 측정", 5*time.Second, func() bool { return r.hub.Status().Link.RTTms > 0 && r.agent.Status().Link.RTTms > 0 })
}

// B가 허용 목록 밖의 포트(예: 원격 데스크톱 3389)를 요청하면 A가 거절해야 합니다.
func TestAgentRefusesOtherPorts(t *testing.T) {
	r := newRig(t, "127.0.0.32")
	r.connect()
	sess := r.hub.session()
	st, err := sess.OpenStream()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := writeJSONLine(st, openReq{T: "tcp", Port: 3389}); err != nil {
		t.Fatal(err)
	}
	_ = st.SetReadDeadline(time.Now().Add(3 * time.Second))
	var resp openResp
	if err := readJSONLine(st, &resp); err != nil {
		t.Fatal(err)
	}
	if resp.OK || !strings.Contains(resp.Err, "허용하지 않은 포트") {
		t.Fatalf("거절하지 않음: %+v", resp)
	}
	if r.car.Conns.Load() != 0 {
		t.Fatal("차량에 연결됨")
	}
}

// 끊긴 뒤 A가 저절로 다시 연결하고, 새 A가 오면 B는 새 연결을 씁니다.
func TestReconnectAndReplace(t *testing.T) {
	r := newRig(t, "127.0.0.33")
	r.connect()
	first := r.hub.session()
	_ = first.Close() // 네트워크가 끊긴 상황
	waitFor(t, "다시 연결", 8*time.Second, func() bool {
		s := r.hub.session()
		return s != nil && s != first && r.agent.Status().Link.State == "connected"
	})
	c := r.esysDial()
	if _, err := fakecar.Request(c, []byte{0x22, 0xF1, 0x90}); err != nil {
		t.Fatalf("다시 연결한 뒤 통신 실패: %v", err)
	}
	_ = c.Close()

	// 같은 키를 가진 다른 A에서 '연결'을 누르면 B는 그 A로 바꾸고, 이전 A는 이유를 보여 주며 멈춥니다(서로 끊지 않음).
	log2 := logx.New(nil, 100)
	a2 := r.newAgent("a2.json", log2)
	defer a2.Close()
	_ = a2.SetCarIP(r.car.IP)
	_ = a2.SetKey(r.hub.Key().String())
	cur := r.hub.session()
	_ = a2.Connect()
	waitFor(t, "새 A로 교체", 5*time.Second, func() bool {
		s := r.hub.session()
		return s != nil && s != cur && a2.Status().Link.State == "connected"
	})
	waitFor(t, "이전 A가 멈춤", 5*time.Second, func() bool {
		s := r.agent.Status().Link
		return s.State == "off" && !s.Want && strings.Contains(s.Error, "넘겨받았습니다")
	})
	if !logsContain(r.hlog, "넘겨받았습니다") {
		t.Fatal("교체 기록 없음")
	}
	now := r.hub.session()
	time.Sleep(2500 * time.Millisecond) // 이전 A가 다시 연결해 빼앗지 않는지
	if r.hub.session() != now || a2.Status().Link.State != "connected" {
		t.Fatal("두 A가 서로 끊음")
	}
	var cfg AgentConfig
	if err := loadJSON(filepath.Join(r.dir, "a.json"), &cfg); err != nil || cfg.AutoConnect {
		t.Fatalf("이전 A의 자동 연결이 꺼지지 않음: %v", err)
	}

	// 이전 A가 알림을 못 받고 자동으로 다시 연결하려 해도 B는 받지 않습니다.
	_ = r.agent.connect(false)
	waitFor(t, "자동 재연결 거절", 5*time.Second, func() bool {
		s := r.agent.Status().Link
		return s.State == "off" && strings.Contains(s.Error, "자동 연결을 멈췄습니다")
	})
	if r.hub.session() != now {
		t.Fatal("자동 재연결이 다른 A를 끊음")
	}

	// 이전 A에서 사용자가 직접 '연결'을 누르면 다시 넘겨받습니다.
	_ = r.agent.Connect()
	waitFor(t, "직접 연결로 되찾기", 5*time.Second, func() bool {
		return r.agent.Status().Link.State == "connected" && a2.Status().Link.State == "off"
	})
}

func TestWrongKeyAndWrongPin(t *testing.T) {
	r := newRig(t, "127.0.0.34")
	good := r.hub.Key()

	// 비밀값이 틀린 키: B가 거부, A는 다시 시도하지 않고 멈춤
	bad := good
	bad.Secret[0] ^= 0xFF
	if err := r.agent.SetKey(bad.String()); err != nil {
		t.Fatal(err)
	}
	_ = r.agent.Connect()
	waitFor(t, "거부 처리", 5*time.Second, func() bool {
		s := r.agent.Status().Link
		return s.State == "off" && strings.Contains(s.Error, "받아들이지 않았습니다")
	})
	if !logsContain(r.hlog, "맞지 않는 연결 키") {
		t.Fatal("B에 기록 없음")
	}

	// 지문이 다른 키(다른 B로 착각): A가 먼저 끊음
	other := good
	other.Pin[0] ^= 0xFF
	if err := r.agent.SetKey(other.String()); err != nil {
		t.Fatal(err)
	}
	_ = r.agent.Connect()
	waitFor(t, "지문 불일치", 5*time.Second, func() bool {
		s := r.agent.Status().Link
		return s.State == "off" && strings.Contains(s.Error, "인증 정보가 연결 키와 다릅니다")
	})

	// 새 키를 만들면 예전 키는 못 씀
	if err := r.agent.SetKey(good.String()); err != nil {
		t.Fatal(err)
	}
	if err := r.hub.RegenerateKey(); err != nil {
		t.Fatal(err)
	}
	_ = r.agent.Connect()
	waitFor(t, "예전 키 거부", 5*time.Second, func() bool { return r.agent.Status().Link.State == "off" })
	// 새 키로는 연결됨
	if err := r.agent.SetKey(r.hub.Key().String()); err != nil {
		t.Fatal(err)
	}
	_ = r.agent.Connect()
	waitFor(t, "새 키로 연결", 5*time.Second, func() bool { return r.hub.Status().Link.State == "connected" })
}

// A가 연결되지 않았을 때·차량을 못 찾았을 때 E-SYS 연결은 바로 끊기고 이유가 기록됩니다.
func TestNoPeerNoCar(t *testing.T) {
	r := newRig(t, "127.0.0.35")
	c := r.esysDial()
	_ = c.SetReadDeadline(time.Now().Add(3 * time.Second))
	if _, err := c.Read(make([]byte, 1)); err == nil {
		t.Fatal("A 없이 연결이 유지됨")
	}
	_ = c.Close()
	if !logsContain(r.hlog, "A PC가 연결되어 있지 않아") {
		t.Fatal("A 없음 기록이 없음")
	}

	// 차량이 없는 주소를 직접 입력한 경우
	_ = r.agent.SetCarIP("127.0.0.36")
	_ = r.agent.SetKey(r.hub.Key().String())
	_ = r.agent.Connect()
	waitFor(t, "연결", 5*time.Second, func() bool { return r.hub.Status().Link.State == "connected" })
	c = r.esysDial()
	_ = c.SetReadDeadline(time.Now().Add(8 * time.Second))
	if _, err := c.Read(make([]byte, 1)); err == nil {
		t.Fatal("차량 없이 연결이 유지됨")
	}
	_ = c.Close()
	waitFor(t, "차량 연결 실패 기록", 3*time.Second, func() bool { return logsContain(r.hlog, "E-SYS 연결 실패") })
	if st := r.agent.Status().Car.State; st != "manual" {
		t.Fatalf("차량 상태: %s", st)
	}
}

// 설정이 파일에 남아 다시 켜도 같은 키·자동 연결이 유지되는지
func TestConfigPersistence(t *testing.T) {
	r := newRig(t, "127.0.0.37")
	r.connect()
	key := r.hub.Key().String()
	r.agent.Close()
	a2 := r.newAgent("a.json", logx.New(nil, 100))
	defer a2.Close()
	st := a2.Status()
	if !st.Link.KeySet || st.Car.ManualIP != r.car.IP {
		t.Fatalf("설정이 남지 않음: %+v", st)
	}
	waitFor(t, "자동 다시 연결", 5*time.Second, func() bool { return a2.Status().Link.State == "connected" })
	var acfg AgentConfig
	if err := loadJSON(filepath.Join(r.dir, "a.json"), &acfg); err != nil || len(acfg.DeviceID) != 16 {
		t.Fatalf("기기 번호가 저장되지 않음: %+v %v", acfg, err)
	}
	// B도 같은 설정 파일로 다시 만들면 같은 비밀값
	var cfg HubConfig
	if err := loadJSON(filepath.Join(r.dir, "b.json"), &cfg); err != nil || cfg.Secret == "" {
		t.Fatalf("B 설정: %v", err)
	}
	k, _ := ParseConnKey(key)
	if hexSecret := cfg.Secret; len(hexSecret) != 32 || k.Secret != r.hub.Key().Secret {
		t.Fatal("비밀값")
	}
}
