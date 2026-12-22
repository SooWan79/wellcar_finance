// Package sys는 운영체제(주로 Windows)에 맞춘 기능입니다:
// 브라우저 열기, 콘솔 창 제목, Windows 시작 시 자동 실행, 방화벽 허용 규칙, 바탕 화면 바로 가기.
package sys

import (
	"bytes"
	"os"
	"path/filepath"
)

// Shortcut은 바로 가기(.lnk) 하나입니다.
type Shortcut struct {
	Path      string // 만들 .lnk 파일 경로
	Target    string // 실행할 프로그램
	Args      string // 인수(없으면 빈 문자열)
	WorkDir   string // 시작 위치
	Desc      string // 마우스를 올리면 보이는 설명
	Icon      string // 아이콘이 든 파일(보통 Target과 같음)
	IconIndex int
}

// ConfigDir는 설정 파일을 둘 폴더입니다(Windows: %APPDATA%\ENETRemote).
func ConfigDir() string {
	if d := os.Getenv("ENR_CONFIG_DIR"); d != "" {
		return d
	}
	base, err := os.UserConfigDir()
	if err != nil {
		base = "."
	}
	return filepath.Join(base, "ENETRemote")
}

// ExePath는 실행 중인 프로그램 파일 경로입니다.
func ExePath() string {
	p, err := os.Executable()
	if err != nil {
		return ""
	}
	if r, err := filepath.EvalSymlinks(p); err == nil {
		return r
	}
	return p
}

// Hostname은 상대 화면에 보여 줄 이 PC 이름입니다.
func Hostname() string {
	h, err := os.Hostname()
	if err != nil || h == "" {
		return "PC"
	}
	return h
}

// RuleMatchesExe는 netsh 'show rule … verbose' 출력에 exe 경로가 들어 있는지 봅니다(대소문자 무시).
// 같은 이름의 규칙이 다른 위치의 exe(설치본과 압축 파일본 등)를 가리키면 이 exe는 허용되지 않은 것입니다.
// netsh는 Windows 언어의 코드 페이지로 출력하므로, 경로에 영문 외 글자가 있으면 비교할 수 없어 true(이름만 확인)로 둡니다.
func RuleMatchesExe(out []byte, exe string) bool {
	for i := 0; i < len(exe); i++ {
		if exe[i] >= 0x80 {
			return true
		}
	}
	return exe != "" && bytes.Contains(bytes.ToLower(out), bytes.ToLower([]byte(exe)))
}
