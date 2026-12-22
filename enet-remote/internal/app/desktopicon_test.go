package app

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"enetremote/internal/sys"
)

// 가짜 바로 가기 만들기: 파일만 쓰고, 받은 내용을 기록합니다.
type fakeLinks struct {
	calls []sys.Shortcut
	fail  error
}

func (f *fakeLinks) create(s sys.Shortcut) error {
	f.calls = append(f.calls, s)
	if f.fail != nil {
		return f.fail
	}
	return os.WriteFile(s.Path, []byte("lnk"), 0o644)
}

func testPlan(t *testing.T) (iconPlan, *fakeLinks) {
	t.Helper()
	root := t.TempDir()
	user := filepath.Join(root, "user", "Desktop")
	public := filepath.Join(root, "Public", "Desktop")
	for _, d := range []string{user, public} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	f := &fakeLinks{}
	ri := roles["B"]
	p := iconPlan{
		supported: true, name: ri.LinkName, desc: ri.LinkDesc,
		userDesk: user, publicDesk: public,
		marker: filepath.Join(root, "cfg", "desktop_icon_b.txt"),
		exe:    filepath.Join(root, "ENETRemote-1.1.0", "ENETRemote-B.exe"),
		create: f.create,
	}
	return p, f
}

func exists(path string) bool { _, err := os.Stat(path); return err == nil }

func TestIconFirstRunCreatesOnce(t *testing.T) {
	p, f := testPlan(t)
	res, path, err := p.firstRun()
	if err != nil || res != iconCreated {
		t.Fatalf("처음 실행: %v %v", res, err)
	}
	want := filepath.Join(p.userDesk, "ENET 원격 브리지 B (E-SYS측).lnk")
	if path != want || !exists(want) {
		t.Fatalf("아이콘 위치 %q, 기대 %q", path, want)
	}
	s := f.calls[0]
	if s.Target != p.exe || s.Icon != p.exe || s.WorkDir != filepath.Dir(p.exe) || s.Desc == "" || s.Args != "" {
		t.Fatalf("바로 가기 내용이 이상합니다: %+v", s)
	}
	if !exists(p.marker) {
		t.Fatal("표시 파일이 없습니다")
	}
	// 사용자가 아이콘을 지워도 다음 실행 때 되살리지 않습니다.
	if err := os.Remove(want); err != nil {
		t.Fatal(err)
	}
	if res, _, _ := p.firstRun(); res != iconSkipped || len(f.calls) != 1 {
		t.Fatalf("두 번째 실행: %v, 만든 횟수 %d", res, len(f.calls))
	}
	// 화면의 '아이콘 만들기'로는 다시 만듭니다.
	if path, created, err := p.fromButton(); err != nil || !created || path != want || !exists(want) {
		t.Fatalf("아이콘 만들기: %q %v %v", path, created, err)
	}
	// 이미 있으면 겹쳐 만들지 않습니다.
	if _, created, err := p.fromButton(); err != nil || created || len(f.calls) != 2 {
		t.Fatalf("이미 있을 때: %v %v, 만든 횟수 %d", created, err, len(f.calls))
	}
}

func TestIconInstalledOnPublicDesktop(t *testing.T) {
	p, f := testPlan(t)
	// 설치 프로그램이 모든 사용자 바탕 화면에 만든 아이콘이 있으면 새로 만들지 않고 처리 끝으로 남깁니다.
	pub := filepath.Join(p.publicDesk, p.name+".lnk")
	if err := os.WriteFile(pub, []byte("lnk"), 0o644); err != nil {
		t.Fatal(err)
	}
	res, path, err := p.firstRun()
	if err != nil || res != iconExisted || path != pub || len(f.calls) != 0 || !exists(p.marker) {
		t.Fatalf("설치본: %v %q %v, 만든 횟수 %d", res, path, err, len(f.calls))
	}
	if _, created, _ := p.fromButton(); created {
		t.Fatal("공용 바탕 화면에 있는데 또 만들었습니다")
	}
}

func TestIconInTempAndFailure(t *testing.T) {
	p, f := testPlan(t)
	p.inTemp = true
	if res, _, _ := p.firstRun(); res != iconTemp || len(f.calls) != 0 || exists(p.marker) {
		t.Fatalf("압축 파일 안에서 실행: %v, 만든 횟수 %d", res, len(f.calls))
	}
	if _, _, err := p.fromButton(); !errors.Is(err, errIconInTemp) {
		t.Fatalf("압축 파일 안에서 아이콘 만들기: %v", err)
	}
	// 압축을 풀고 실행하면 그때 만듭니다.
	p.inTemp = false
	f.fail = errors.New("COM 오류")
	if res, _, err := p.firstRun(); res != iconFailed || err == nil || exists(p.marker) {
		t.Fatalf("실패: %v %v", res, err)
	}
	f.fail = nil
	if res, _, err := p.firstRun(); res != iconCreated || err != nil {
		t.Fatalf("실패 뒤 다시 실행: %v %v", res, err)
	}
}

func TestIconUnsupported(t *testing.T) {
	p, f := testPlan(t)
	p.supported = false
	if res, _, _ := p.firstRun(); res != iconSkipped || len(f.calls) != 0 {
		t.Fatalf("지원 안 함: %v", res)
	}
	if _, _, err := p.fromButton(); err == nil {
		t.Fatal("지원하지 않는데 오류가 없습니다")
	}
}

// 설치 프로그램(installer/setup.nsi)과 프로그램이 같은 아이콘 이름을 써야 겹쳐 만들지 않습니다.
func TestIconNamesMatchInstaller(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "installer", "setup.nsi"))
	if err != nil {
		t.Fatal(err)
	}
	src := string(b)
	for _, r := range []string{"A", "B"} {
		ri := roles[r]
		mark := filepath.Base(newIconPlan(r, ri, t.TempDir()).marker)
		for _, want := range []string{`!define SHORTNAME "` + ri.LinkName + `"`, `!define LINKDESC  "` + ri.LinkDesc + `"`, `!define ICON_MARK "` + mark + `"`} {
			if !strings.Contains(src, want) {
				t.Errorf("setup.nsi에 %s 이 없습니다", want)
			}
		}
	}
}
