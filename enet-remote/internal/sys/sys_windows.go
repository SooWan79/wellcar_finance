//go:build windows

package sys

import (
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const runKey = `Software\Microsoft\Windows\CurrentVersion\Run`

// AutostartSupported·FirewallSupported는 화면에서 해당 설정을 보여 줄지 정합니다.
const (
	AutostartSupported = true
	FirewallSupported  = true
)

var (
	kernel32             = windows.NewLazySystemDLL("kernel32.dll")
	user32               = windows.NewLazySystemDLL("user32.dll")
	procSetConsoleTitleW = kernel32.NewProc("SetConsoleTitleW")
	procGetConsoleWindow = kernel32.NewProc("GetConsoleWindow")
	procShowWindow       = user32.NewProc("ShowWindow")
)

// OpenBrowser는 기본 브라우저로 주소를 엽니다.
func OpenBrowser(url string) error {
	cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	return cmd.Start()
}

// SetConsoleTitle은 콘솔 창 제목을 바꿉니다.
func SetConsoleTitle(t string) {
	p, err := windows.UTF16PtrFromString(t)
	if err != nil {
		return
	}
	_, _, _ = procSetConsoleTitleW.Call(uintptr(unsafe.Pointer(p)))
}

// DisableQuickEdit는 콘솔 창의 '빠른 편집'을 끄고, 원래대로 되돌리는 함수를 돌려줍니다.
// 빠른 편집이 켜져 있으면 창을 클릭하는 순간 선택 상태가 되어 콘솔 출력이 멈추고(프로그램이 멈춘 것처럼 보임),
// 안내대로 '창을 누르고 Enter'를 쳐도 Enter가 선택 해제에 쓰여 프로그램에 전달되지 않습니다.
// 기록은 브라우저 화면에서 복사할 수 있습니다. 콘솔이 아니면(출력 넘김 등) 아무것도 하지 않습니다.
func DisableQuickEdit() (restore func()) {
	restore = func() {}
	h, err := windows.GetStdHandle(windows.STD_INPUT_HANDLE)
	if err != nil || h == 0 || h == windows.InvalidHandle {
		return
	}
	var mode uint32
	if windows.GetConsoleMode(h, &mode) != nil {
		return
	}
	if windows.SetConsoleMode(h, (mode&^windows.ENABLE_QUICK_EDIT_MODE)|windows.ENABLE_EXTENDED_FLAGS) != nil {
		return
	}
	return func() { _ = windows.SetConsoleMode(h, mode) }
}

// MinimizeConsole은 콘솔 창을 작업 표시줄로 내립니다(자동 실행 때).
func MinimizeConsole() {
	if h, _, _ := procGetConsoleWindow.Call(); h != 0 {
		_, _, _ = procShowWindow.Call(h, 7) // SW_SHOWMINNOACTIVE
	}
}

// Autostart는 Windows 시작 시 자동 실행이 켜져 있는지 봅니다(현재 사용자 Run 키).
func Autostart(name string) (bool, error) {
	k, err := registry.OpenKey(registry.CURRENT_USER, runKey, registry.QUERY_VALUE)
	if err != nil {
		return false, nil
	}
	defer k.Close()
	if _, _, err := k.GetStringValue(name); err != nil {
		if errors.Is(err, registry.ErrNotExist) {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

// SetAutostart는 자동 실행을 켜거나 끕니다.
func SetAutostart(name, command string, on bool) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, runKey, registry.SET_VALUE|registry.QUERY_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	if on {
		return k.SetStringValue(name, command)
	}
	if err := k.DeleteValue(name); err != nil && !errors.Is(err, registry.ErrNotExist) {
		return err
	}
	return nil
}

// systemExe는 Windows 시스템 폴더의 프로그램 경로입니다(검색 경로에 놓인 같은 이름의 파일을 실행하지 않도록).
func systemExe(name string) string {
	if dir, err := windows.GetSystemDirectory(); err == nil && dir != "" {
		return filepath.Join(dir, name)
	}
	return name
}

// FirewallRuleExists는 이 프로그램(exe)을 허용하는, 이름이 name인 Windows 방화벽 규칙이 있는지 봅니다(관리자 권한 불필요).
func FirewallRuleExists(name, exe string) (bool, error) {
	cmd := exec.Command(systemExe("netsh.exe"))
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: 0x08000000, // CREATE_NO_WINDOW
		CmdLine:       fmt.Sprintf(`netsh.exe advfirewall firewall show rule name="%s" verbose`, name),
	}
	out, err := cmd.Output()
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return false, nil // 그 이름의 규칙이 없음
		}
		return false, err
	}
	return RuleMatchesExe(out, exe), nil
}

// AddFirewallRule은 이 프로그램의 들어오는 연결을 허용하는 규칙을 만듭니다.
// 관리자 권한이 필요해 Windows의 '이 앱이 변경하도록 허용' 창이 뜹니다. 같은 이름의 다른 규칙(다른 위치의
// exe용, 예: 설치본)은 그대로 둡니다. 결과는 화면이 FirewallRuleExists로 다시 확인합니다.
func AddFirewallRule(name, exe string) error {
	args := fmt.Sprintf(`advfirewall firewall add rule name="%s" dir=in action=allow program="%s" enable=yes profile=any`, name, exe)
	verb, _ := windows.UTF16PtrFromString("runas")
	file, _ := windows.UTF16PtrFromString(systemExe("netsh.exe"))
	params, _ := windows.UTF16PtrFromString(args)
	if err := windows.ShellExecute(0, verb, file, params, nil, windows.SW_HIDE); err != nil {
		if errors.Is(err, windows.ERROR_CANCELLED) {
			return errors.New("관리자 권한 요청이 취소되었습니다")
		}
		return err
	}
	return nil
}
