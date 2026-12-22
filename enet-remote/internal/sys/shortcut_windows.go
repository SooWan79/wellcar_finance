//go:build windows

package sys

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// ShortcutSupported는 바탕 화면 아이콘(바로 가기) 만들기를 화면에 보여 줄지 정합니다.
const ShortcutSupported = true

var (
	ole32                = windows.NewLazySystemDLL("ole32.dll")
	procCoCreateInstance = ole32.NewProc("CoCreateInstance")
)

// Windows 셸의 바로 가기 개체(ShellLink)와 그 인터페이스 번호입니다.
var (
	clsidShellLink  = windows.GUID{Data1: 0x00021401, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
	iidIShellLinkW  = windows.GUID{Data1: 0x000214F9, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
	iidIPersistFile = windows.GUID{Data1: 0x0000010B, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
)

// 함수 표(vtable)에서의 순서입니다. IUnknown(0~2) 다음에 각 인터페이스의 함수가 선언 순서대로 놓입니다.
const (
	vtQueryInterface = 0
	vtRelease        = 2

	slSetDescription      = 7  // IShellLinkW::SetDescription
	slSetWorkingDirectory = 9  // IShellLinkW::SetWorkingDirectory
	slSetArguments        = 11 // IShellLinkW::SetArguments
	slSetIconLocation     = 17 // IShellLinkW::SetIconLocation
	slSetPath             = 20 // IShellLinkW::SetPath

	pfSave = 6 // IPersistFile::Save (IPersist::GetClassID 3, IsDirty 4, Load 5 다음)
)

const (
	clsctxInprocServer = 0x1
	sFalse             = 1          // S_FALSE: 이 스레드는 이미 COM을 쓸 준비가 됨
	rpcEChangedMode    = 0x80010106 // RPC_E_CHANGED_MODE: 다른 방식으로 이미 준비됨(그대로 써도 됨)
)

// comObj는 COM 개체입니다. 첫 칸이 함수 표를 가리킵니다(메모리는 COM이 관리).
type comObj struct {
	vtbl *[32]uintptr
}

func (o *comObj) call(index int, args ...uintptr) error {
	r, _, _ := syscall.SyscallN(o.vtbl[index], append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)...)
	if int32(r) < 0 {
		return fmt.Errorf("COM 오류 0x%08X", uint32(r))
	}
	return nil
}

func (o *comObj) release() { _ = o.call(vtRelease) }

func utf16Arg(s string) (uintptr, *uint16, error) {
	p, err := windows.UTF16PtrFromString(s)
	if err != nil {
		return 0, nil, err
	}
	return uintptr(unsafe.Pointer(p)), p, nil
}

// DesktopDirs는 현재 사용자의 바탕 화면 폴더와 모든 사용자(공용) 바탕 화면 폴더입니다.
// OneDrive 등으로 바탕 화면을 옮긴 PC에서도 실제 위치를 돌려줍니다. 모르면 빈 문자열입니다.
func DesktopDirs() (user, public string) {
	user, _ = windows.KnownFolderPath(windows.FOLDERID_Desktop, 0)
	public, _ = windows.KnownFolderPath(windows.FOLDERID_PublicDesktop, 0)
	return user, public
}

// InTempDir는 path가 Windows 임시 폴더 안에 있는지 봅니다. 압축 파일(zip)을 풀지 않고 그 안의 프로그램을
// 바로 실행하면 Windows(또는 압축 프로그램)가 임시 폴더에 꺼내 실행하는데, 그 파일은 곧 지워집니다.
func InTempDir(path string) bool {
	tmp := os.TempDir() // %TMP% 또는 %TEMP% (GetTempPath)
	if tmp == "" || path == "" {
		return false
	}
	norm := func(p string) string {
		if r, err := filepath.EvalSymlinks(p); err == nil { // 짧은 이름(8.3)을 긴 이름으로 맞춤
			p = r
		}
		return strings.ToLower(filepath.Clean(p))
	}
	t := norm(tmp)
	return strings.HasPrefix(norm(path), strings.TrimSuffix(t, `\`)+`\`)
}

// CreateShortcut은 바로 가기(.lnk) 파일을 만듭니다. 같은 이름의 파일이 있으면 덮어씁니다.
func CreateShortcut(s Shortcut) error {
	if s.Path == "" || s.Target == "" {
		return errors.New("바로 가기 경로가 비어 있습니다")
	}
	// COM은 스레드 단위로 준비하므로 이 고루틴을 한 스레드에 묶어 둡니다.
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED)
	var hr uint32
	if e, ok := err.(syscall.Errno); ok {
		hr = uint32(e)
	}
	switch {
	case err == nil || hr == sFalse:
		defer windows.CoUninitialize()
	case hr == rpcEChangedMode:
		// 이 스레드는 다른 방식으로 이미 준비되어 있습니다. 바로 가기 개체는 어느 방식에서도 동작합니다.
	default:
		return fmt.Errorf("COM을 준비하지 못했습니다: %w", err)
	}

	var link *comObj
	r, _, _ := procCoCreateInstance.Call(
		uintptr(unsafe.Pointer(&clsidShellLink)), 0, clsctxInprocServer,
		uintptr(unsafe.Pointer(&iidIShellLinkW)), uintptr(unsafe.Pointer(&link)))
	if int32(r) < 0 || link == nil {
		return fmt.Errorf("바로 가기 개체를 만들지 못했습니다(0x%08X)", uint32(r))
	}
	defer link.release()

	set := func(index int, value string, extra ...uintptr) error {
		a, p, err := utf16Arg(value)
		if err != nil {
			return err
		}
		err = link.call(index, append([]uintptr{a}, extra...)...)
		runtime.KeepAlive(p)
		return err
	}
	if err := set(slSetPath, s.Target); err != nil {
		return fmt.Errorf("바로 가기 대상: %w", err)
	}
	if s.Args != "" {
		if err := set(slSetArguments, s.Args); err != nil {
			return fmt.Errorf("바로 가기 인수: %w", err)
		}
	}
	if s.WorkDir != "" {
		if err := set(slSetWorkingDirectory, s.WorkDir); err != nil {
			return fmt.Errorf("바로 가기 시작 위치: %w", err)
		}
	}
	if s.Desc != "" {
		if err := set(slSetDescription, s.Desc); err != nil {
			return fmt.Errorf("바로 가기 설명: %w", err)
		}
	}
	if s.Icon != "" {
		if err := set(slSetIconLocation, s.Icon, uintptr(s.IconIndex)); err != nil {
			return fmt.Errorf("바로 가기 아이콘: %w", err)
		}
	}

	var file *comObj
	if err := link.call(vtQueryInterface, uintptr(unsafe.Pointer(&iidIPersistFile)), uintptr(unsafe.Pointer(&file))); err != nil || file == nil {
		return fmt.Errorf("바로 가기를 저장할 수 없습니다: %v", err)
	}
	defer file.release()
	a, p, err := utf16Arg(s.Path)
	if err != nil {
		return err
	}
	err = file.call(pfSave, a, 1) // fRemember = TRUE
	runtime.KeepAlive(p)
	if err != nil {
		return fmt.Errorf("바로 가기 파일을 쓰지 못했습니다: %w", err)
	}
	return nil
}
