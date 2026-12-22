//go:build !windows

package sys

import (
	"errors"
	"os/exec"
	"runtime"
)

// Windows가 아닌 곳(개발·시험용)에서는 자동 실행·방화벽 설정·바탕 화면 아이콘을 지원하지 않습니다.
const (
	AutostartSupported = false
	FirewallSupported  = false
	ShortcutSupported  = false
)

var errUnsupported = errors.New("Windows에서만 쓸 수 있는 기능입니다")

// OpenBrowser는 기본 브라우저로 주소를 엽니다(가능할 때만).
func OpenBrowser(url string) error {
	name := "xdg-open"
	if runtime.GOOS == "darwin" {
		name = "open"
	}
	return exec.Command(name, url).Start()
}

func SetConsoleTitle(string) {}

func DisableQuickEdit() (restore func()) { return func() {} }

func MinimizeConsole() {}

func Autostart(string) (bool, error) { return false, nil }

func SetAutostart(string, string, bool) error { return errUnsupported }

func FirewallRuleExists(string, string) (bool, error) { return false, errUnsupported }

func AddFirewallRule(string, string) error { return errUnsupported }

func DesktopDirs() (user, public string) { return "", "" }

func InTempDir(string) bool { return false }

func CreateShortcut(Shortcut) error { return errUnsupported }
