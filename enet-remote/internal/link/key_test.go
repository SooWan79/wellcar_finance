package link

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"
)

func TestConnKeyRoundTrip(t *testing.T) {
	var k ConnKey
	copy(k.Secret[:], randomBytes(16))
	copy(k.Pin[:], randomBytes(16))
	k.Port = 26801
	k.Addrs = []string{"myshop.iptime.org", "100.101.102.103", "192.168.0.10"}
	s := k.String()
	if !strings.HasPrefix(s, "ENR1-") {
		t.Fatalf("머리말: %s", s)
	}
	got, err := ParseConnKey(s)
	if err != nil {
		t.Fatal(err)
	}
	if got.Secret != k.Secret || got.Pin != k.Pin || got.Port != k.Port || strings.Join(got.Addrs, ",") != strings.Join(k.Addrs, ",") {
		t.Fatalf("다름: %+v", got)
	}
	// 줄바꿈·공백·소문자로 붙여 넣어도 읽힘
	messy := "  " + strings.ToLower(strings.ReplaceAll(s, "-", " - ")) + "\r\n"
	messy = messy[:40] + "\n" + messy[40:]
	if got2, err := ParseConnKey(messy); err != nil || got2.Secret != k.Secret {
		t.Fatalf("지저분한 입력: %v", err)
	}
	// 글자 하나가 바뀌면 검사값으로 잡힘
	b := []byte(s)
	i := len(b) - 9
	if b[i] == 'A' {
		b[i] = 'B'
	} else {
		b[i] = 'A'
	}
	if _, err := ParseConnKey(string(b)); err == nil {
		t.Fatal("바뀐 키를 받아들임")
	}
	// 잘린 키
	if _, err := ParseConnKey(s[:30]); err == nil {
		t.Fatal("잘린 키를 받아들임")
	}
	if _, err := ParseConnKey("hello"); err != ErrKeyFormat {
		t.Fatalf("형식 오류가 아님: %v", err)
	}
}

func TestSplitAddrListAndPort(t *testing.T) {
	got := SplitAddrList(" a.example.com, 1.2.3.4;1.2.3.4\n5.6.7.8:9000 ")
	if strings.Join(got, "|") != "a.example.com|1.2.3.4|5.6.7.8:9000" {
		t.Fatalf("%v", got)
	}
	if withPort("1.2.3.4", 26801) != "1.2.3.4:26801" || withPort("5.6.7.8:9000", 26801) != "5.6.7.8:9000" || withPort("x.org", 1) != "x.org:1" {
		t.Fatal("포트 붙이기")
	}
	if !ValidIPv4("169.254.1.2") || ValidIPv4("169.254.1") || ValidIPv4("::1") || ValidIPv4("abc") {
		t.Fatal("IPv4 확인")
	}
}

func TestHumanNetErr(t *testing.T) {
	cases := []struct {
		err  error
		want string
	}{
		{errors.New("dial tcp 203.0.113.20:26801: connectex: No connection could be made because the target machine actively refused it."), "거부했습니다"},
		{errors.New("read tcp 192.168.0.20:45761->203.0.113.20:26801: wsarecv: Connection reset by peer."), "바로 끊겼습니다"},
		{errors.New("read tcp 10.0.0.2:1->10.0.0.1:26801: wsarecv: An existing connection was forcibly closed by the remote host."), "바로 끊겼습니다"},
		{fmt.Errorf("TLS 연결: %w", io.EOF), "바로 끊겼습니다"},
		{context.DeadlineExceeded, "닿지 않습니다"},
		{errors.New("dial tcp: lookup myshop.example: no such host"), "찾을 수 없습니다"},
	}
	for _, c := range cases {
		if got := humanNetErr(c.err); !strings.Contains(got, c.want) {
			t.Errorf("%v → %q (기대: %q 포함)", c.err, got, c.want)
		}
	}
}
