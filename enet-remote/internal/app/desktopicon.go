package app

import (
	"errors"
	"os"
	"path/filepath"
	"strings"

	"enetremote/internal/sys"
)

// 바탕 화면 실행 아이콘
//
// 설치 프로그램은 모든 사용자 바탕 화면에 아이콘을 만듭니다. 설치 없이 zip의 실행 파일을 쓰는 경우에도
// 아이콘이 생기도록(2026-12-22 사용자 요청 "실행 파일 설치하면 아이콘이 생기도록") 프로그램도 처음 실행할 때
// 바탕 화면에 같은 이름의 아이콘이 없으면 현재 사용자 바탕 화면에 만듭니다.
// 한 번 처리하면 설정 폴더에 표시 파일을 남겨, 사용자가 지운 아이콘을 실행할 때마다 되살리지 않습니다.
// 다시 만들려면 화면 '이 PC 설정'의 '아이콘 만들기'를 누릅니다.

const iconMarkerText = "이 파일이 있으면 ENET 원격 브리지가 실행할 때 바탕 화면 아이콘을 새로 만들지 않습니다(지운 아이콘이 되살아나지 않게).\r\n" +
	"아이콘이 필요하면 프로그램 화면의 '이 PC 설정 → 아이콘 만들기'를 누르세요.\r\n"

type iconPlan struct {
	supported  bool
	name       string // 바로 가기 이름(.lnk 빼고). 설치 프로그램과 같은 이름이라 겹쳐 만들지 않습니다.
	desc       string
	userDesk   string // 현재 사용자 바탕 화면
	publicDesk string // 모든 사용자 바탕 화면(설치 프로그램이 만드는 곳)
	marker     string
	exe        string
	inTemp     bool // 압축 파일 안에서 바로 실행(임시 폴더)
	create     func(sys.Shortcut) error
}

func newIconPlan(role string, ri roleInfo, cfgDir string) iconPlan {
	p := iconPlan{
		supported: sys.ShortcutSupported,
		name:      ri.LinkName,
		desc:      ri.LinkDesc,
		marker:    filepath.Join(cfgDir, "desktop_icon_"+strings.ToLower(role)+".txt"),
		create:    sys.CreateShortcut,
	}
	if p.supported {
		p.userDesk, p.publicDesk = sys.DesktopDirs()
		p.exe = sys.ExePath()
		p.inTemp = sys.InTempDir(p.exe)
	}
	return p
}

// existing은 바탕 화면에 이미 있는 아이콘 경로입니다(없으면 빈 문자열).
func (p iconPlan) existing() string {
	for _, dir := range []string{p.userDesk, p.publicDesk} {
		if dir == "" {
			continue
		}
		path := filepath.Join(dir, p.name+".lnk")
		if fi, err := os.Stat(path); err == nil && !fi.IsDir() {
			return path
		}
	}
	return ""
}

func (p iconPlan) markDone() {
	_ = os.MkdirAll(filepath.Dir(p.marker), 0o755)
	_ = os.WriteFile(p.marker, []byte(iconMarkerText), 0o644)
}

var (
	errIconInTemp  = errors.New("압축 파일(zip)을 풀지 않고 그 안에서 바로 실행 중이라 아이콘을 만들 수 없습니다. 압축을 푼 폴더에서 실행하세요")
	errIconNoDesk  = errors.New("바탕 화면 폴더를 찾지 못했습니다")
	errIconNoExe   = errors.New("실행 파일 위치를 알 수 없습니다")
	errIconUnsuppd = errors.New("Windows에서만 쓸 수 있는 기능입니다")
)

// make는 현재 사용자 바탕 화면에 아이콘을 만듭니다.
func (p iconPlan) make() (string, error) {
	switch {
	case !p.supported:
		return "", errIconUnsuppd
	case p.inTemp:
		return "", errIconInTemp
	case p.userDesk == "":
		return "", errIconNoDesk
	case p.exe == "":
		return "", errIconNoExe
	}
	path := filepath.Join(p.userDesk, p.name+".lnk")
	err := p.create(sys.Shortcut{
		Path: path, Target: p.exe, WorkDir: filepath.Dir(p.exe), Desc: p.desc, Icon: p.exe, IconIndex: 0,
	})
	if err != nil {
		return "", err
	}
	return path, nil
}

type iconResult int

const (
	iconSkipped iconResult = iota // 지원 안 함, 또는 이미 처리함(표시 파일 있음)
	iconExisted                   // 같은 이름의 아이콘이 이미 있음(설치 프로그램 등)
	iconCreated                   // 새로 만듦
	iconTemp                      // 압축 파일 안에서 실행 중이라 만들지 않음(다음에 다시 봄)
	iconFailed                    // 만들지 못함(다음에 다시 시도)
)

// firstRun은 실행할 때마다 부르며, 처음 한 번만 아이콘을 만듭니다.
func (p iconPlan) firstRun() (iconResult, string, error) {
	if !p.supported {
		return iconSkipped, "", nil
	}
	if _, err := os.Stat(p.marker); err == nil {
		return iconSkipped, "", nil
	}
	if path := p.existing(); path != "" {
		p.markDone()
		return iconExisted, path, nil
	}
	if p.inTemp {
		return iconTemp, "", nil
	}
	path, err := p.make()
	if err != nil {
		return iconFailed, "", err
	}
	p.markDone()
	return iconCreated, path, nil
}

// fromButton은 화면의 '아이콘 만들기'입니다. 이미 있으면 새로 만들지 않습니다.
func (p iconPlan) fromButton() (path string, created bool, err error) {
	if path := p.existing(); path != "" {
		return path, false, nil
	}
	path, err = p.make()
	if err != nil {
		return "", false, err
	}
	p.markDone()
	return path, true, nil
}
