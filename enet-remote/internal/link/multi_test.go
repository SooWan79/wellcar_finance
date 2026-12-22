package link

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/hashicorp/yamux"

	"enetremote/internal/fakecar"
	"enetremote/internal/logx"
	"enetremote/internal/proto"
)

// 다른 A가 E-SYS 통신 중일 때 새 A가 연결하면 B는 받지 않고, 통신은 그대로 이어져야 합니다(코딩 중 끊김 방지).
func TestBusyRefusesOtherAgent(t *testing.T) {
	r := newRig(t, "127.0.0.38")
	r.connect()
	c := r.esysDial()
	defer c.Close()
	if _, err := fakecar.Request(c, []byte{0x22, 0xF1, 0x90}); err != nil {
		t.Fatal(err)
	}
	a2 := r.newAgent("a2.json", logx.New(nil, 100))
	defer a2.Close()
	_ = a2.SetCarIP(r.car.IP)
	_ = a2.SetKey(r.hub.Key().String())
	cur := r.hub.session()
	_ = a2.Connect()
	waitFor(t, "다른 A 거절", 5*time.Second, func() bool {
		s := a2.Status().Link
		return s.State == "off" && !s.Want && strings.Contains(s.Error, "E-SYS 통신 중")
	})
	if r.hub.session() != cur || r.agent.Status().Link.State != "connected" {
		t.Fatal("통신 중인 A의 연결이 바뀜")
	}
	if _, err := fakecar.Request(c, []byte{0x22, 0xF1, 0x90}); err != nil {
		t.Fatalf("통신이 끊김: %v", err)
	}
	if !logsContain(r.hlog, "E-SYS 통신 중이라 받지 않았습니다") {
		t.Fatal("B 기록 없음")
	}
}

// 연결 키에 주소가 없어 멈춘 뒤, 주소를 직접 입력하고 '연결'을 누르면 연결되어야 합니다.
func TestConnectAfterNoAddress(t *testing.T) {
	r := newRig(t, "127.0.0.39")
	k := r.hub.Key()
	k.Addrs = nil
	if err := r.agent.SetKey(k.String()); err != nil {
		t.Fatal(err)
	}
	_ = r.agent.SetCarIP(r.car.IP)
	_ = r.agent.Connect()
	waitFor(t, "주소 없음", 3*time.Second, func() bool {
		s := r.agent.Status().Link
		return s.State == "off" && strings.Contains(s.Error, "주소가 없습니다")
	})
	r.agent.SetOverride("127.0.0.1")
	if err := r.agent.Connect(); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "직접 입력한 주소로 연결", 5*time.Second, func() bool { return r.hub.Status().Link.State == "connected" })
}

// 주소 하나가 다른 B(인증서 다름)여도, 다른 주소가 일시적으로 안 닿는 것이면 계속 다시 시도해야 합니다.
// 모든 주소가 다른 B일 때만 멈춥니다.
func TestPinMismatchOnOneAddressKeepsTrying(t *testing.T) {
	r := newRig(t, "127.0.0.40")
	otherID, err := NewIdentity()
	if err != nil {
		t.Fatal(err)
	}
	other, err := NewHub(HubOptions{
		Name: "다른 B", App: "test", ConfigPath: filepath.Join(r.dir, "b2.json"), Identity: otherID,
		ListenHost: "127.0.0.1", ListenPort: -1, LocalHost: "127.0.0.1",
		LocalTCP: []PortMap{{Car: proto.PortHSFZDiag}}, LocalUDP: []PortMap{{Car: proto.PortHSFZControl}}, FixedAddrs: []string{"127.0.0.1"},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	closed := ln.Addr().String()
	_ = ln.Close()
	otherAddr := "127.0.0.1:" + strconv.Itoa(int(other.Key().Port))
	realAddr := "127.0.0.1:" + strconv.Itoa(int(r.hub.Key().Port))

	_ = r.agent.SetCarIP(r.car.IP)
	_ = r.agent.SetKey(r.hub.Key().String())
	r.agent.SetOverride(otherAddr + ", " + closed)
	_ = r.agent.Connect()
	waitFor(t, "다시 시도 중", 6*time.Second, func() bool {
		s := r.agent.Status().Link
		return s.State == "retry" && s.Want
	})
	r.agent.SetOverride(otherAddr + ", " + realAddr) // 진짜 B가 다시 닿음
	waitFor(t, "진짜 B로 연결", 15*time.Second, func() bool { return r.agent.Status().Link.State == "connected" })

	r.agent.Disconnect()
	r.agent.SetOverride(otherAddr)
	_ = r.agent.Connect()
	waitFor(t, "모든 주소가 다른 B면 멈춤", 6*time.Second, func() bool {
		s := r.agent.Status().Link
		return s.State == "off" && strings.Contains(s.Error, "인증 정보가 연결 키와 다릅니다")
	})
}

// 한 주소에서 인증 없이 연결만 잔뜩 열어 두어도 진짜 A는 바로 연결되어야 합니다.
func TestIdleConnectionsDoNotBlockA(t *testing.T) {
	r := newRig(t, "127.0.0.41")
	d := net.Dialer{LocalAddr: &net.TCPAddr{IP: net.ParseIP("127.0.0.50")}}
	for i := 0; i < 40; i++ {
		c, err := d.Dial("tcp", "127.0.0.1:"+strconv.Itoa(int(r.hub.Key().Port)))
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close()
	}
	start := time.Now()
	r.connect()
	if d := time.Since(start); d > 4*time.Second {
		t.Fatalf("연결이 늦음: %v", d)
	}
}

// 차량 상태가 빠르게 바뀌어도 B에는 A의 마지막 상태가 닿아야 합니다.
func TestCarStateReachesBInOrder(t *testing.T) {
	r := newRig(t, "127.0.0.42")
	r.connect()
	for i := 0; i < 30; i++ {
		_ = r.agent.SetCarIP("")
		_ = r.agent.SetCarIP(r.car.IP)
	}
	waitFor(t, "B가 마지막 상태를 받음", 5*time.Second, func() bool {
		b, a := r.hub.Status().Car, r.agent.Status().Car
		return b.State == "found" && a.State == "found" && b.IP == r.car.IP && b.VIN == r.car.VIN
	})
}

// 차량 주소를 바꾸면 UDP(식별 요청)도 새 차량으로 가야 합니다.
func TestUDPFollowsCarChange(t *testing.T) {
	r := newRig(t, "127.0.0.43")
	car2, err := fakecar.Start("127.0.0.44", "WBAFAKE0000000044", false)
	if err != nil {
		t.Fatal(err)
	}
	defer car2.Close()
	r.connect()
	uc, err := net.Dial("udp4", "127.0.0.1:"+strconv.Itoa(r.hub.LocalPort("udp", proto.PortHSFZControl)))
	if err != nil {
		t.Fatal(err)
	}
	defer uc.Close()
	ident := func() string {
		_ = uc.SetDeadline(time.Now().Add(700 * time.Millisecond))
		if _, err := uc.Write(proto.HSFZIdentRequest); err != nil {
			return ""
		}
		buf := make([]byte, 1500)
		n, err := uc.Read(buf)
		if err != nil {
			return ""
		}
		id, ok := proto.ParseHSFZIdent(buf[:n])
		if !ok {
			return ""
		}
		return id.VIN
	}
	waitFor(t, "첫 차량 응답", 5*time.Second, func() bool { return ident() == r.car.VIN })
	_ = r.agent.SetCarIP(car2.IP)
	waitFor(t, "바뀐 차량 응답", 8*time.Second, func() bool { return ident() == car2.VIN })
}

// B가 새 A를 받을지 정하는 규칙
func TestAdmitRules(t *testing.T) {
	c1, c2 := net.Pipe()
	srv, err := yamux.Server(c1, muxConfig())
	if err != nil {
		t.Fatal(err)
	}
	cli, err := yamux.Client(c2, muxConfig())
	if err != nil {
		t.Fatal(err)
	}
	defer cli.Close()
	defer srv.Close()
	h := &Hub{replacedAt: map[string]time.Time{}}
	check := func(what string, hl hello, want string) {
		t.Helper()
		if code, msg := h.admitLocked(hl); code != want || (want != "" && msg == "") {
			t.Fatalf("%s: %q (%s), 기대 %q", what, code, msg, want)
		}
	}
	check("연결된 A 없음", hello{ID: "x"}, "")
	h.sess, h.peerID, h.peerName = srv, "aaaa", "A1"
	check("같은 A의 재연결", hello{ID: "aaaa"}, "")
	check("다른 A, 통신 없음", hello{ID: "bbbb"}, "")
	h.tr.start()
	check("다른 A, 통신 중(직접 눌러도)", hello{ID: "bbbb", Manual: true}, "busy")
	check("통신 중이라도 같은 A의 재연결", hello{ID: "aaaa"}, "")
	h.tr.end()
	h.replacedAt["bbbb"] = time.Now()
	check("자리를 넘긴 A의 자동 연결", hello{ID: "bbbb"}, "replaced")
	check("자리를 넘긴 A에서 직접 누름", hello{ID: "bbbb", Manual: true}, "")
	h.replacedAt["bbbb"] = time.Now().Add(-25 * time.Hour)
	check("오래전에 넘긴 A", hello{ID: "bbbb"}, "")
	_ = srv.Close()
	h.tr.start()
	check("이미 끊긴 연결", hello{ID: "cccc"}, "")
}

// 설정·인증서 파일이 깨졌으면 옮겨 두고 새로 시작하고, 읽을 수 없으면 덮어쓰지 않고 오류로 멈춥니다.
func TestBrokenAndUnreadableConfig(t *testing.T) {
	dir := t.TempDir()
	hubOpt := func(path string, log *logx.Logger) HubOptions {
		id, err := NewIdentity()
		if err != nil {
			t.Fatal(err)
		}
		return HubOptions{ConfigPath: path, Identity: id, Log: log, ListenHost: "127.0.0.1", ListenPort: -1, LocalHost: "127.0.0.1",
			LocalTCP: []PortMap{{Car: proto.PortHSFZDiag}}, LocalUDP: []PortMap{{Car: proto.PortHSFZControl}}, FixedAddrs: []string{"127.0.0.1"}}
	}
	bpath := filepath.Join(dir, "b.json")
	if err := os.WriteFile(bpath, []byte("{깨진 내용"), 0o600); err != nil {
		t.Fatal(err)
	}
	log := logx.New(nil, 50)
	h, err := NewHub(hubOpt(bpath, log))
	if err != nil {
		t.Fatal(err)
	}
	h.Close()
	if _, err := os.Stat(bpath + ".bad"); err != nil {
		t.Fatal("깨진 파일을 .bad로 남기지 않음")
	}
	if !logsContain(log, "손상되어") {
		t.Fatal("경고 없음")
	}

	unreadable := filepath.Join(dir, "folder.json") // 폴더라서 읽기 실패
	if err := os.Mkdir(unreadable, 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := NewHub(hubOpt(unreadable, logx.New(nil, 10))); err == nil {
		t.Fatal("B: 읽기 실패인데 시작함")
	}
	if _, err := NewAgent(AgentOptions{ConfigPath: unreadable}); err == nil {
		t.Fatal("A: 읽기 실패인데 시작함")
	}

	ipath := filepath.Join(dir, "id.pem")
	id1, re, err := LoadOrCreateIdentity(ipath)
	if err != nil || re {
		t.Fatalf("새로 만들기: %v %v", re, err)
	}
	id2, re, err := LoadOrCreateIdentity(ipath)
	if err != nil || re || id2.Pin != id1.Pin {
		t.Fatal("다시 읽으면 같은 인증서여야 함")
	}
	if err := os.WriteFile(ipath, []byte("깨진 인증서"), 0o600); err != nil {
		t.Fatal(err)
	}
	id3, re, err := LoadOrCreateIdentity(ipath)
	if err != nil || !re || id3.Pin == id1.Pin {
		t.Fatalf("깨진 인증서: %v %v", re, err)
	}
	if _, _, err := LoadOrCreateIdentity(unreadable); err == nil {
		t.Fatal("읽기 실패인데 인증서를 새로 만듦")
	}
}

// 연결 받는 포트를 이미 쓰는 포트로 바꾸려 하면 아무것도 바꾸지 않아야 합니다.
func TestSetPortKeepsOldOnFailure(t *testing.T) {
	dir := t.TempDir()
	free := func() int {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer ln.Close()
		return ln.Addr().(*net.TCPAddr).Port
	}
	p1 := free()
	bpath := filepath.Join(dir, "b.json")
	if err := os.WriteFile(bpath, []byte(fmt.Sprintf(`{"port": %d}`, p1)), 0o600); err != nil {
		t.Fatal(err)
	}
	id, _ := NewIdentity()
	h, err := NewHub(HubOptions{ConfigPath: bpath, Identity: id, ListenHost: "127.0.0.1", LocalHost: "127.0.0.1",
		LocalTCP: []PortMap{{Car: proto.PortHSFZDiag}}, LocalUDP: []PortMap{{Car: proto.PortHSFZControl}}, FixedAddrs: []string{"127.0.0.1"}})
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	busy, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer busy.Close()
	if err := h.SetPort(busy.Addr().(*net.TCPAddr).Port); err == nil {
		t.Fatal("쓰는 포트인데 바꿈")
	}
	if k := h.Key(); int(k.Port) != p1 {
		t.Fatalf("포트가 바뀜: %d", k.Port)
	}
	var cfg HubConfig
	if err := loadJSON(bpath, &cfg); err != nil || cfg.Port != p1 {
		t.Fatalf("저장된 포트가 바뀜: %+v", cfg)
	}
	c, err := net.Dial("tcp", "127.0.0.1:"+strconv.Itoa(p1))
	if err != nil {
		t.Fatal("이전 포트가 닫힘")
	}
	_ = c.Close()

	p3 := free()
	if err := h.SetPort(p3); err != nil {
		t.Fatal(err)
	}
	if c, err := net.Dial("tcp", "127.0.0.1:"+strconv.Itoa(p3)); err != nil {
		t.Fatal("새 포트가 열리지 않음")
	} else {
		_ = c.Close()
	}
	if c, err := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(p1), time.Second); err == nil {
		_ = c.Close()
		t.Fatal("이전 포트가 그대로 열려 있음")
	}
}

// 제어 통로에 지나치게 긴 줄이 와도 그 줄만 버리고 다음 줄을 읽어야 합니다.
func TestReadCtlLineSkipsLongLines(t *testing.T) {
	in := strings.Repeat("x", maxLine*2+7) + "\n" + `{"t":"ok"}` + "\n"
	r := newCtlReader(strings.NewReader(in))
	line, err := readCtlLine(r)
	if err != nil || strings.TrimSpace(string(line)) != `{"t":"ok"}` {
		t.Fatalf("%q %v", line, err)
	}
}

// 직접 입력한 차량 주소로 보낸 식별 요청에 다른 주소가 답해도, 그 차량을 입력한 주소의 차량으로 보고 B에 VIN을 보냅니다.
func TestManualCarAnswersFromOtherAddress(t *testing.T) {
	r := newRig(t, "127.0.0.46")
	in, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.ParseIP("127.0.0.47"), Port: proto.PortHSFZControl})
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	out, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.ParseIP("127.0.0.48"), Port: proto.PortHSFZControl})
	if err != nil {
		t.Fatal(err)
	}
	defer out.Close()
	const vin = "WBAOTHERADDR00047"
	go func() {
		buf := make([]byte, 1500)
		for {
			_, from, err := in.ReadFromUDP(buf)
			if err != nil {
				return
			}
			_, _ = out.WriteToUDP(proto.HSFZIdentResponse(vin, "001A37000047"), from) // 다른 주소(127.0.0.48)에서 답함
		}
	}()
	if err := r.agent.SetCarIP("127.0.0.47"); err != nil {
		t.Fatal(err)
	}
	if err := r.agent.SetKey(r.hub.Key().String()); err != nil {
		t.Fatal(err)
	}
	if err := r.agent.Connect(); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "A가 입력한 주소의 차량으로 봄", 5*time.Second, func() bool {
		c := r.agent.Status().Car
		return c.State == "found" && c.Target == "127.0.0.47" && c.Selected != nil && c.Selected.IP == "127.0.0.47" && c.Selected.VIN == vin
	})
	waitFor(t, "B가 VIN을 받음", 5*time.Second, func() bool {
		s := r.hub.Status()
		return s.CarOK && s.Car.VIN == vin && s.Car.IP == "127.0.0.47"
	})
	if err := r.hub.CheckCar(); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "차량 응답 확인도 입력한 주소로 보임", 5*time.Second, func() bool {
		ck := r.hub.Status().Check
		return ck.OK && strings.Contains(ck.Msg, vin) && strings.Contains(ck.Msg, "(127.0.0.47,")
	})
}
