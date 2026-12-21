package link

import (
	"crypto/sha256"
	"encoding/base32"
	"errors"
	"fmt"
	"net"
	"strings"
)

// 연결 키는 B 화면에서 복사해 A에 붙여 넣는 한 줄 문자열입니다.
// 안에 든 것: 비밀값(16바이트, A가 B에 자기를 증명), B 인증서 지문(16바이트, A가 진짜 B인지 확인),
// B의 연결 받는 포트, B에 닿을 수 있는 주소 목록. 끝 2바이트는 복사 실수를 잡는 검사값입니다.
const (
	keyPrefix  = "ENR1"
	keyVersion = 1
	maxAddrs   = 8
	maxHostLen = 100
)

var b32 = base32.StdEncoding.WithPadding(base32.NoPadding)

// ConnKey는 해석한 연결 키입니다.
type ConnKey struct {
	Secret [16]byte
	Pin    [16]byte
	Port   uint16
	Addrs  []string // IPv4 주소 또는 호스트 이름(DDNS 등)
}

// String은 사람이 복사하기 쉬운 형태(ENR1-XXXXX-XXXXX-...)로 바꿉니다.
func (k ConnKey) String() string {
	b := []byte{keyVersion}
	b = append(b, k.Secret[:]...)
	b = append(b, k.Pin[:]...)
	b = append(b, byte(k.Port>>8), byte(k.Port))
	addrs := k.Addrs
	if len(addrs) > maxAddrs {
		addrs = addrs[:maxAddrs]
	}
	b = append(b, byte(len(addrs)))
	for _, a := range addrs {
		if ip := net.ParseIP(a).To4(); ip != nil {
			b = append(b, 4)
			b = append(b, ip...)
			continue
		}
		h := a
		if len(h) > maxHostLen {
			h = h[:maxHostLen]
		}
		b = append(b, 'h', byte(len(h)))
		b = append(b, h...)
	}
	sum := sha256.Sum256(b)
	b = append(b, sum[0], sum[1])
	enc := b32.EncodeToString(b)
	var sb strings.Builder
	sb.WriteString(keyPrefix)
	for i := 0; i < len(enc); i += 5 {
		end := i + 5
		if end > len(enc) {
			end = len(enc)
		}
		sb.WriteByte('-')
		sb.WriteString(enc[i:end])
	}
	return sb.String()
}

// ErrKeyFormat는 연결 키 모양이 틀렸을 때 돌려줍니다.
var ErrKeyFormat = errors.New("연결 키 형식이 아닙니다")

// ErrKeyChecksum는 글자가 빠지거나 바뀌어 검사값이 맞지 않을 때 돌려줍니다.
var ErrKeyChecksum = errors.New("연결 키 일부가 빠졌거나 바뀌었습니다. B 화면에서 다시 복사하세요")

// ParseConnKey는 연결 키 문자열을 해석합니다. 공백·줄바꿈·하이픈은 무시하고,
// 손으로 옮겨 적을 때 헷갈리는 0/1/8은 O/I/B로 읽습니다.
func ParseConnKey(s string) (ConnKey, error) {
	var k ConnKey
	clean := strings.Map(func(r rune) rune {
		switch r {
		case ' ', '\t', '\r', '\n', '-', '_', '\u00a0':
			return -1
		}
		return r
	}, strings.ToUpper(strings.TrimSpace(s)))
	if !strings.HasPrefix(clean, keyPrefix) {
		return k, ErrKeyFormat
	}
	clean = strings.NewReplacer("0", "O", "1", "I", "8", "B").Replace(clean[len(keyPrefix):])
	raw, err := b32.DecodeString(clean)
	if err != nil {
		return k, ErrKeyChecksum
	}
	if len(raw) < 1+16+16+2+1+2 {
		return k, ErrKeyChecksum
	}
	body, chk := raw[:len(raw)-2], raw[len(raw)-2:]
	sum := sha256.Sum256(body)
	if sum[0] != chk[0] || sum[1] != chk[1] {
		return k, ErrKeyChecksum
	}
	if body[0] != keyVersion {
		return k, fmt.Errorf("이 프로그램보다 새 버전의 연결 키입니다(버전 %d). 프로그램을 같은 버전으로 맞추세요", body[0])
	}
	p := body[1:]
	copy(k.Secret[:], p[0:16])
	copy(k.Pin[:], p[16:32])
	k.Port = uint16(p[32])<<8 | uint16(p[33])
	n := int(p[34])
	p = p[35:]
	for i := 0; i < n; i++ {
		if len(p) < 1 {
			return k, ErrKeyChecksum
		}
		switch p[0] {
		case 4:
			if len(p) < 5 {
				return k, ErrKeyChecksum
			}
			k.Addrs = append(k.Addrs, net.IP(p[1:5]).String())
			p = p[5:]
		case 'h':
			if len(p) < 2 || len(p) < 2+int(p[1]) {
				return k, ErrKeyChecksum
			}
			k.Addrs = append(k.Addrs, string(p[2:2+int(p[1])]))
			p = p[2+int(p[1]):]
		default:
			return k, ErrKeyChecksum
		}
	}
	if k.Port == 0 {
		return k, ErrKeyFormat
	}
	return k, nil
}

// SplitAddrList는 사람이 입력한 주소 목록(쉼표·공백·줄바꿈 구분)을 나눕니다.
func SplitAddrList(s string) []string {
	f := strings.FieldsFunc(s, func(r rune) bool {
		return r == ',' || r == ';' || r == ' ' || r == '\n' || r == '\r' || r == '\t'
	})
	out := make([]string, 0, len(f))
	seen := map[string]bool{}
	for _, a := range f {
		a = strings.TrimSpace(a)
		if a == "" || seen[a] {
			continue
		}
		seen[a] = true
		out = append(out, a)
	}
	return out
}
