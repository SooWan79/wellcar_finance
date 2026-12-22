// Package app은 실행 파일의 시작점입니다. 역할(A: 차량측, B: E-SYS측)에 따라
// 엔진(link.Agent 또는 link.Hub)과 화면(ui)을 띄우고, 콘솔 창에 진행 상황을 남깁니다.
package app

import (
	"bufio"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"enetremote/docs"
	"enetremote/internal/link"
	"enetremote/internal/logx"
	"enetremote/internal/sys"
	"enetremote/internal/ui"
)

// Version은 빌드할 때 -ldflags "-X enetremote/internal/app.Version=1.0.0"으로 넣습니다.
var Version = "1.0.0-dev"

// 역할별 이름과 기본 화면 포트
type roleInfo struct {
	Title     string
	Short     string
	UIPort    int
	RunName   string // 자동 실행 등록 이름
	RuleName  string // 방화벽 규칙 이름(설치 프로그램과 같음)
	ExeName   string
	PeerShort string
	LinkName  string // 바탕 화면·시작 메뉴 아이콘 이름(설치 프로그램 SHORTNAME과 같음)
	LinkDesc  string // 아이콘 설명(설치 프로그램 LINKDESC와 같음)
}

var roles = map[string]roleInfo{
	"A": {Title: "ENET 원격 브리지 - 차량측(A)", Short: "차량측(A)", UIPort: 18601, RunName: "ENETRemoteBridge-A", RuleName: "ENET Remote Bridge (A)", ExeName: "ENETRemote-A.exe", PeerShort: "B",
		LinkName: "ENET 원격 브리지 A (차량측)", LinkDesc: "차량 옆 PC에서 실행합니다. ENET으로 연결된 차량을 찾아 E-SYS PC(B)로 이어 줍니다."},
	"B": {Title: "ENET 원격 브리지 - E-SYS측(B)", Short: "E-SYS측(B)", UIPort: 18602, RunName: "ENETRemoteBridge-B", RuleName: "ENET Remote Bridge (B)", ExeName: "ENETRemote-B.exe", PeerShort: "A",
		LinkName: "ENET 원격 브리지 B (E-SYS측)", LinkDesc: "E-SYS PC에서 실행합니다. 차량 옆 PC(A)와 연결해 E-SYS가 원격 차량과 통신하게 합니다."},
}

// Main은 역할 A 또는 B로 프로그램을 실행합니다.
func Main(role string) {
	ri := roles[role]
	noBrowser := flag.Bool("no-browser", false, "시작할 때 브라우저를 열지 않음")
	background := flag.Bool("background", false, "Windows 시작 시 자동 실행용: 창을 작업 표시줄로 내리고 브라우저를 열지 않음")
	uiPort := flag.Int("ui-port", ri.UIPort, "화면 포트")
	cfgDir := flag.String("config-dir", "", "설정 폴더(기본: %APPDATA%\\ENETRemote)")
	showVer := flag.Bool("version", false, "버전만 출력")
	flag.Parse()
	if *showVer {
		fmt.Println(ri.Title, Version)
		return
	}
	if *cfgDir == "" {
		*cfgDir = sys.ConfigDir()
	}
	sys.SetConsoleTitle(ri.Title)
	restoreConsole = sys.DisableQuickEdit()
	defer restoreConsole()
	if *background {
		sys.MinimizeConsole()
	}

	// 이미 실행 중이면 그 화면을 열고 끝냅니다.
	if url, ok := ui.Probe(*uiPort, role); ok {
		fmt.Printf("%s 프로그램이 이미 실행 중입니다. 화면을 엽니다: %s\n", ri.Short, url)
		if !*background {
			_ = sys.OpenBrowser(url)
		}
		time.Sleep(2 * time.Second)
		return
	}

	log := logx.New(os.Stdout, 300)
	name := sys.Hostname()
	var be backend
	switch role {
	case "A":
		a, err := link.NewAgent(link.AgentOptions{Name: name, App: Version, ConfigPath: filepath.Join(*cfgDir, "a.json"), Log: log})
		if err != nil {
			fatal(err)
		}
		be = &agentBackend{base: newBase(role, ri, name, *cfgDir, log), a: a}
	case "B":
		h, err := link.NewHub(link.HubOptions{
			Name: name, App: Version, Log: log,
			ConfigPath: filepath.Join(*cfgDir, "b.json"), IdentityPath: filepath.Join(*cfgDir, "b_identity.pem"),
		})
		if err != nil {
			fatal(err)
		}
		be = &hubBackend{base: newBase(role, ri, name, *cfgDir, log), h: h}
	default:
		fatal(fmt.Errorf("알 수 없는 역할: %s", role))
	}

	srv, err := ui.Start(be, ui.Info{Role: role, Title: ri.Title, Version: Version, Guide: docs.GuideHTML}, *uiPort)
	if err != nil {
		fatal(fmt.Errorf("화면을 열지 못했습니다: %w", err))
	}
	printBanner(ri, srv.URL)
	if hb, ok := be.(*hubBackend); ok {
		hb.printKey()
	}
	go be.firstRunIcon()
	if !*noBrowser && !*background {
		if err := sys.OpenBrowser(srv.URL); err != nil {
			log.Warn("브라우저를 열지 못했습니다. 브라우저 주소창에 %s 를 입력하세요", srv.URL)
		}
	}
	go func() { // Enter 키 → 화면 다시 열기
		r := bufio.NewReader(os.Stdin)
		for {
			if _, err := r.ReadString('\n'); err != nil {
				return
			}
			_ = sys.OpenBrowser(srv.URL)
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	<-sig
	fmt.Println("끝내는 중…")
	srv.Close()
	be.close()
}

// restoreConsole은 콘솔의 원래 입력 모드(빠른 편집)를 되돌립니다. 명령 창에서 실행했을 때 그 창을 원래대로 두려는 것입니다.
var restoreConsole = func() {}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "오류:", err)
	fmt.Fprintln(os.Stderr, "이 창은 30초 뒤에 닫힙니다.")
	time.Sleep(30 * time.Second)
	restoreConsole()
	os.Exit(1)
}

func printBanner(ri roleInfo, url string) {
	line := strings.Repeat("=", 64)
	fmt.Println(line)
	fmt.Printf(" %s   v%s\n", ri.Title, Version)
	fmt.Printf(" 화면 주소: %s\n", url)
	fmt.Println(" 화면을 닫았다면 이 창을 누르고 Enter 키를 치면 다시 열립니다.")
	fmt.Println(" 이 창을 닫으면 프로그램이 끝나고 연결이 끊어집니다.")
	fmt.Println(line)
}

// ---- 화면과 엔진 사이 ----

type backend interface {
	ui.Backend
	close()
	firstRunIcon()
}

type base struct {
	role string
	ri   roleInfo
	name string
	log  *logx.Logger

	fwMu    sync.Mutex
	fwState string // ok, missing, unknown, unsupported, checking

	icon iconPlan
}

func newBase(role string, ri roleInfo, name, cfgDir string, log *logx.Logger) *base {
	b := &base{role: role, ri: ri, name: name, log: log, fwState: "unknown", icon: newIconPlan(role, ri, cfgDir)}
	if !sys.FirewallSupported {
		b.fwState = "unsupported"
	} else {
		go b.refreshFirewall(1, 0)
	}
	return b
}

// refreshFirewall은 방화벽 규칙을 확인합니다(netsh 실행이라 상태 조회 때마다 하지 않고 필요할 때만).
func (b *base) refreshFirewall(times int, every time.Duration) {
	for i := 0; i < times; i++ {
		if i > 0 {
			time.Sleep(every)
		}
		ok, err := sys.FirewallRuleExists(b.ri.RuleName, sys.ExePath())
		st := "missing"
		if err != nil {
			st = "unknown"
		} else if ok {
			st = "ok"
		}
		b.fwMu.Lock()
		b.fwState = st
		b.fwMu.Unlock()
		if ok {
			return
		}
	}
}

type pcStatus struct {
	Autostart          bool   `json:"autostart"`
	AutostartSupported bool   `json:"autostart_supported"`
	Firewall           string `json:"firewall"`
	FirewallSupported  bool   `json:"firewall_supported"`
	Exe                string `json:"exe"`
	IconSupported      bool   `json:"icon_supported"`
	Icon               string `json:"icon"`      // ok(있음), missing(없음), temp(압축 파일 안에서 실행 중)
	IconName           string `json:"icon_name"` // 아이콘 이름
}

func (b *base) pc() pcStatus {
	b.fwMu.Lock()
	fw := b.fwState
	b.fwMu.Unlock()
	p := pcStatus{AutostartSupported: sys.AutostartSupported, Firewall: fw, FirewallSupported: sys.FirewallSupported, Exe: sys.ExePath()}
	if sys.AutostartSupported {
		p.Autostart, _ = sys.Autostart(b.ri.RunName)
	}
	if b.icon.supported {
		p.IconSupported, p.IconName = true, b.icon.name
		switch {
		case b.icon.existing() != "":
			p.Icon = "ok"
		case b.icon.inTemp:
			p.Icon = "temp"
		default:
			p.Icon = "missing"
		}
	}
	return p
}

// firstRunIcon은 시작할 때 한 번 부릅니다(바탕 화면 아이콘이 없으면 만듦, desktopicon.go).
func (b *base) firstRunIcon() {
	res, _, err := b.icon.firstRun()
	switch res {
	case iconCreated:
		b.log.Info("바탕 화면에 실행 아이콘을 만들었습니다: %s (다음부터 이 아이콘을 두 번 눌러 실행하세요)", b.icon.name)
	case iconTemp:
		b.log.Warn("압축 파일(zip)을 풀지 않고 그 안에서 바로 실행했습니다. 이 실행 파일은 임시 폴더에 있어 곧 지워지므로 바탕 화면 아이콘을 만들지 않았습니다. 압축을 '모두 풀기'로 푼 뒤 그 폴더에서 실행하세요")
	case iconFailed:
		b.log.Warn("바탕 화면 아이콘을 만들지 못했습니다(%v). 화면의 '이 PC 설정 → 아이콘 만들기'로 다시 만들 수 있습니다", err)
	}
}

func (b *base) common(action string, args map[string]string) (string, bool, error) {
	switch action {
	case "firewall":
		exe := sys.ExePath()
		if err := sys.AddFirewallRule(b.ri.RuleName, exe); err != nil {
			return "", true, err
		}
		b.fwMu.Lock()
		b.fwState = "checking"
		b.fwMu.Unlock()
		go b.refreshFirewall(10, 2*time.Second)
		b.log.Info("방화벽 허용 규칙을 추가하도록 요청했습니다 (관리자 확인 창에서 '예'를 누르세요)")
		return "관리자 확인 창에서 '예'를 누르면 방화벽 허용 규칙이 추가됩니다", true, nil
	case "desktop_icon":
		path, created, err := b.icon.fromButton()
		if err != nil {
			return "", true, err
		}
		if !created {
			return "바탕 화면에 이미 아이콘이 있습니다", true, nil
		}
		b.log.Info("바탕 화면에 실행 아이콘을 만들었습니다: %s (%s)", b.icon.name, filepath.Dir(path))
		return "바탕 화면에 실행 아이콘을 만들었습니다", true, nil
	case "autostart":
		on := args["on"] == "1"
		cmd := fmt.Sprintf(`"%s" --background`, sys.ExePath())
		if err := sys.SetAutostart(b.ri.RunName, cmd, on); err != nil {
			return "", true, err
		}
		if on {
			b.log.Info("Windows 시작 시 자동으로 실행합니다")
			return "Windows를 켜면 자동으로 실행됩니다", true, nil
		}
		b.log.Info("Windows 시작 시 자동 실행을 껐습니다")
		return "자동 실행을 껐습니다", true, nil
	}
	return "", false, nil
}

type head struct {
	Role    string      `json:"role"`
	App     string      `json:"app"`
	Name    string      `json:"name"`
	PC      pcStatus    `json:"pc"`
	Logs    []logx.Line `json:"logs"`
	Updated string      `json:"updated"`
}

func (b *base) head() head {
	return head{Role: b.role, App: Version, Name: b.name, PC: b.pc(), Logs: b.log.Lines(150), Updated: time.Now().Format("15:04:05")}
}

// A(차량측)
type agentBackend struct {
	*base
	a *link.Agent
}

func (b *agentBackend) close() { b.a.Close() }

func (b *agentBackend) Status() any {
	return struct {
		head
		link.AgentStatus
	}{b.head(), b.a.Status()}
}

func (b *agentBackend) Do(action string, args map[string]string) (string, error) {
	if msg, ok, err := b.common(action, args); ok {
		return msg, err
	}
	switch action {
	case "set_key":
		if err := b.a.SetKey(args["key"]); err != nil {
			return "", err
		}
		return "연결 키를 저장했습니다", nil
	case "set_override":
		b.a.SetOverride(args["addrs"])
		return "B 주소를 저장했습니다", nil
	case "set_car_ip":
		if err := b.a.SetCarIP(args["ip"]); err != nil {
			return "", err
		}
		if strings.TrimSpace(args["ip"]) == "" {
			return "차량을 자동으로 찾습니다", nil
		}
		return "차량 주소를 정했습니다", nil
	case "select_car":
		return "차량을 골랐습니다", b.a.SelectCar(args["ip"])
	case "connect":
		if err := b.a.Connect(); err != nil {
			return "", err
		}
		return "B PC에 연결합니다", nil
	case "disconnect":
		b.a.Disconnect()
		return "연결을 끊었습니다", nil
	case "rescan":
		b.a.Rescan()
		return "차량을 다시 찾습니다", nil
	}
	return "", ui.ErrUnknownAction
}

// B(E-SYS측)
type hubBackend struct {
	*base
	h *link.Hub
}

func (b *hubBackend) close() { b.h.Close() }

func (b *hubBackend) Status() any {
	return struct {
		head
		link.HubStatus
	}{b.head(), b.h.Status()}
}

func (b *hubBackend) printKey() {
	s := b.h.Status()
	if s.ESys.URL != "" {
		fmt.Printf(" E-SYS 연결 주소(Connection via gateway URL): %s\n", s.ESys.URL)
	}
	fmt.Printf(" 연결 키(A에 붙여 넣기): %s\n", s.Key.Text)
	fmt.Println(strings.Repeat("=", 64))
}

func (b *hubBackend) Do(action string, args map[string]string) (string, error) {
	if msg, ok, err := b.common(action, args); ok {
		return msg, err
	}
	switch action {
	case "regen_key":
		if err := b.h.RegenerateKey(); err != nil {
			return "", err
		}
		return "새 연결 키를 만들었습니다. A에 다시 붙여 넣으세요", nil
	case "set_port":
		p, err := strconv.Atoi(strings.TrimSpace(args["port"]))
		if err != nil {
			return "", fmt.Errorf("포트는 숫자로 적어 주세요")
		}
		if err := b.h.SetPort(p); err != nil {
			return "", err
		}
		b.refreshFirewall(1, 0)
		return "연결 받는 포트를 바꿨습니다. A에 새 연결 키를 붙여 넣으세요", nil
	case "set_extra":
		if err := b.h.SetExtraAddrs(args["addrs"]); err != nil {
			return "", err
		}
		return "외부 주소를 저장했습니다. A에 새 연결 키를 붙여 넣으세요", nil
	case "set_esys_port":
		p, err := strconv.Atoi(strings.TrimSpace(args["port"]))
		if err != nil {
			return "", fmt.Errorf("포트는 숫자로 적어 주세요")
		}
		if err := b.h.SetESysPort(p); err != nil {
			return "", err
		}
		return "E-SYS 접속 포트를 바꿨습니다. E-SYS의 주소도 바꾸세요", nil
	case "check_car":
		if err := b.h.CheckCar(); err != nil {
			return "", err
		}
		return "A에 차량 응답 확인을 요청했습니다", nil
	}
	return "", ui.ErrUnknownAction
}
