package link

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// HumanBytes는 바이트 수를 '12.3KB'처럼 바꿉니다.
func HumanBytes(n int64) string {
	switch {
	case n < 1024:
		return fmt.Sprintf("%dB", n)
	case n < 1024*1024:
		return fmt.Sprintf("%.1fKB", float64(n)/1024)
	case n < 1024*1024*1024:
		return fmt.Sprintf("%.1fMB", float64(n)/1024/1024)
	default:
		return fmt.Sprintf("%.2fGB", float64(n)/1024/1024/1024)
	}
}

// HumanDuration은 시간을 '3분 2초'처럼 바꿉니다.
func HumanDuration(d time.Duration) string {
	s := int(d.Round(time.Second) / time.Second)
	switch {
	case s < 60:
		return fmt.Sprintf("%d초", s)
	case s < 3600:
		return fmt.Sprintf("%d분 %d초", s/60, s%60)
	default:
		return fmt.Sprintf("%d시간 %d분", s/3600, (s%3600)/60)
	}
}

// humanNetErr는 네트워크 오류를 사용자가 할 일이 보이는 문장으로 바꿉니다.
func humanNetErr(err error) string {
	if err == nil {
		return ""
	}
	switch {
	case errors.Is(err, ErrPinMismatch), errors.Is(err, ErrDenied), errors.Is(err, ErrVersion):
		return err.Error()
	case errors.Is(err, syscall.ECONNREFUSED) || strings.Contains(err.Error(), "refused"):
		return "B PC가 연결을 거부했습니다. B PC에서 프로그램이 실행 중인지, 포트 번호가 맞는지 확인하세요"
	case errors.Is(err, context.DeadlineExceeded) || errors.Is(err, os.ErrDeadlineExceeded) || isTimeout(err):
		return "B PC에 닿지 않습니다. 두 PC가 같은 VPN(Tailscale 등)에 연결돼 있는지, B PC 방화벽·공유기 포트포워딩을 확인하세요"
	case isDropped(err):
		return "B PC 쪽에서 연결이 바로 끊겼습니다. B PC에서 프로그램이 실행 중인지 확인하세요(중간에 AnyDesk 터널·포트포워딩 장치가 있으면 그 설정도 확인)"
	case strings.Contains(err.Error(), "no such host"):
		return "B PC 주소(이름)를 찾을 수 없습니다. 주소를 확인하세요"
	case strings.Contains(err.Error(), "unreachable"):
		return "B PC로 가는 네트워크 경로가 없습니다. 인터넷·VPN 연결을 확인하세요"
	}
	return err.Error()
}

// isDropped는 접속은 됐지만 상대가 곧바로 끊은 경우입니다. B 프로그램이 꺼진 PC 앞에 연결을 대신 받아 주는
// 장치(AnyDesk 터널·포트포워딩 중계 등)가 있으면 '거부' 대신 이렇게 보입니다(2026-12-22 PC 두 대 모의 시험에서 발견).
// Windows는 'forcibly closed', 그 밖에는 'reset by peer'·EOF로 나옵니다.
func isDropped(err error) bool {
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, syscall.ECONNRESET) || errors.Is(err, syscall.ECONNABORTED) {
		return true
	}
	s := strings.ToLower(err.Error())
	for _, w := range []string{"reset by peer", "forcibly closed", "connection was aborted", "eof"} {
		if strings.Contains(s, w) {
			return true
		}
	}
	return false
}

func isTimeout(err error) bool {
	var ne net.Error
	return errors.As(err, &ne) && ne.Timeout()
}

func randomBytes(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return b
}

// saveJSON은 설정을 임시 파일에 쓴 뒤 바꿔 넣습니다(쓰는 도중 꺼져도 기존 설정이 남도록).
func saveJSON(path string, v any) error {
	if path == "" {
		return nil
	}
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(path, b)
}

func writeFileAtomic(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// loadConfig는 설정 파일을 읽습니다.
//   - 파일이 없으면 기본값으로 시작합니다(nil).
//   - 읽을 수 없으면(백신이 검사 중이거나 권한 문제) 오류를 돌려줍니다. 새로 만들어 덮어쓰면
//     연결 키가 바뀌어 버리므로 시작하지 않고 사용자에게 알립니다.
//   - 내용이 깨졌으면 파일을 '이름.bad'로 옮겨 두고 기본값으로 시작하며 broken=true를 돌려줍니다.
func loadConfig(path string, v any) (broken bool, err error) {
	if path == "" {
		return false, nil
	}
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("설정 파일(%s)을 읽지 못했습니다: %w. 백신 검사 중일 수 있으니 잠시 뒤 다시 실행하세요", path, err)
	}
	if err := json.Unmarshal(b, v); err != nil {
		reflect.ValueOf(v).Elem().SetZero()
		_ = os.Remove(path + ".bad")
		if err := os.Rename(path, path+".bad"); err != nil {
			return false, fmt.Errorf("손상된 설정 파일(%s)을 옮기지 못했습니다: %w", path, err)
		}
		return true, nil
	}
	return false, nil
}

func loadJSON(path string, v any) error {
	if path == "" {
		return os.ErrNotExist
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

// withPort는 'host' 또는 'host:port'에 기본 포트를 붙입니다.
func withPort(addr string, port uint16) string {
	if h, p, err := net.SplitHostPort(addr); err == nil {
		if _, err := strconv.Atoi(p); err == nil {
			return net.JoinHostPort(h, p)
		}
	}
	return net.JoinHostPort(strings.Trim(addr, "[]"), strconv.Itoa(int(port)))
}

// ValidIPv4는 a.b.c.d 형태의 IPv4 주소인지 확인합니다.
func ValidIPv4(s string) bool {
	ip := net.ParseIP(strings.TrimSpace(s))
	return ip != nil && ip.To4() != nil && strings.Count(s, ".") == 3
}
