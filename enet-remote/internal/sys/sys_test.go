package sys

import "testing"

func TestRuleMatchesExe(t *testing.T) {
	out := []byte("Rule Name:   ENET Remote Bridge (B)\r\nProgram:     C:\\Program Files\\ENET Remote Bridge\\B\\ENETRemote-B.exe\r\nAction:      Allow\r\n")
	if !RuleMatchesExe(out, `c:\program files\enet remote bridge\b\enetremote-b.exe`) {
		t.Fatal("같은 경로(대소문자만 다름)를 못 찾음")
	}
	if RuleMatchesExe(out, `C:\Users\me\Downloads\ENETRemote-1.0.0\portable\B\ENETRemote-B.exe`) {
		t.Fatal("다른 위치의 exe를 허용됨으로 봄")
	}
	if !RuleMatchesExe(out, `C:\Users\홍길동\Downloads\ENETRemote-B.exe`) {
		t.Fatal("영문 외 글자 경로는 이름만 확인해야 함")
	}
	if RuleMatchesExe(out, "") {
		t.Fatal("빈 경로")
	}
}
