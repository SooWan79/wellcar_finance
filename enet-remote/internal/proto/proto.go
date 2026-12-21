// Package proto는 ENET 케이블로 연결된 BMW 게이트웨이(ZGW·BDC)를 찾는 데 쓰는
// HSFZ·DoIP 차량 식별 메시지를 만들고 해석합니다.
//
// 메시지 형식은 공개 라이브러리 EdiabasLib(EdInterfaceEnet.cs)와 같습니다.
//   - HSFZ: UDP 6811로 "00 00 00 00 00 11"을 보내면 게이트웨이가
//     "DIAGADR10BMWMAC<MAC 12자>BMWVIN<VIN 17자>"를 돌려줍니다. 진단은 TCP 6801.
//   - DoIP(신형): UDP 13400으로 차량 식별 요청(유형 0x0001)을 보내면
//     유형 0x0004 응답에 VIN·논리 주소·EID가 들어 있습니다.
package proto

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"strings"
)

// 게이트웨이 포트. E-SYS는 진단 포트(6801)로 접속합니다.
const (
	PortHSFZDiag    = 6801  // HSFZ 진단
	PortHSFZControl = 6811  // HSFZ 제어·차량 식별(UDP)
	PortDoIP        = 13400 // DoIP
	PortDoIPTLS     = 3496  // DoIP + TLS
)

// HSFZIdentRequest는 HSFZ 차량 식별 요청입니다(내용 길이 0, 제어어 0x0011).
var HSFZIdentRequest = []byte{0x00, 0x00, 0x00, 0x00, 0x00, 0x11}

// DoIPIdentRequest는 DoIP 차량 식별 요청입니다(프로토콜 버전 3, 유형 0x0001, 길이 0).
var DoIPIdentRequest = []byte{0x03, 0xFC, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00}

// Ident는 식별 응답에서 읽은 차량 정보입니다.
type Ident struct {
	VIN      string
	MAC      string
	DiagAddr string // HSFZ 게이트웨이 진단 주소(보통 "10") 또는 DoIP 논리 주소(16진수)
	Protocol string // "HSFZ" 또는 "DoIP"
}

// ParseHSFZIdent는 HSFZ 식별 응답을 해석합니다.
// 형식이 조금 달라도 읽을 수 있도록 표식 문자열을 찾아서 값을 꺼냅니다.
func ParseHSFZIdent(b []byte) (Ident, bool) {
	if len(b) < 6+9 {
		return Ident{}, false
	}
	if b[4] != 0x00 || b[5] != 0x11 {
		return Ident{}, false
	}
	n := int(binary.BigEndian.Uint32(b[0:4]))
	payload := b[6:]
	if n < len(payload) {
		payload = payload[:n]
	}
	if !bytes.HasPrefix(payload, []byte("DIAGADR")) && !bytes.Contains(payload, []byte("BMWVIN")) {
		return Ident{}, false
	}
	id := Ident{Protocol: "HSFZ"}
	id.DiagAddr = valueAfter(payload, "DIAGADR", 2)
	id.MAC = valueAfter(payload, "BMWMAC", 12)
	id.VIN = valueAfter(payload, "BMWVIN", 17)
	return id, true
}

// ParseDoIPIdent는 DoIP 차량 식별 응답(유형 0x0004)을 해석합니다.
func ParseDoIPIdent(b []byte) (Ident, bool) {
	const minPayload = 17 + 2 + 6 + 6 + 1
	if len(b) < 8+minPayload {
		return Ident{}, false
	}
	if b[1] != ^b[0] || b[2] != 0x00 || b[3] != 0x04 {
		return Ident{}, false
	}
	n := binary.BigEndian.Uint32(b[4:8])
	if n < minPayload || int(n) > len(b)-8 {
		return Ident{}, false
	}
	p := b[8:]
	id := Ident{Protocol: "DoIP"}
	id.VIN = printable(p[0:17])
	id.DiagAddr = strings.ToUpper(hex.EncodeToString(p[17:19]))
	id.MAC = strings.ToUpper(hex.EncodeToString(p[19:25]))
	return id, true
}

// HSFZIdentResponse는 가상 차량(시험용)이 돌려줄 HSFZ 식별 응답을 만듭니다.
func HSFZIdentResponse(vin, mac string) []byte {
	payload := "DIAGADR10BMWMAC" + fit(mac, 12, '0') + "BMWVIN" + fit(vin, 17, '0')
	out := make([]byte, 6+len(payload))
	binary.BigEndian.PutUint32(out[0:4], uint32(len(payload)))
	out[5] = 0x11
	copy(out[6:], payload)
	return out
}

// DoIPIdentResponse는 가상 차량(시험용)이 돌려줄 DoIP 식별 응답을 만듭니다.
func DoIPIdentResponse(vin string, logical uint16, eid []byte) []byte {
	p := make([]byte, 0, 33)
	p = append(p, []byte(fit(vin, 17, '0'))...)
	p = binary.BigEndian.AppendUint16(p, logical)
	e := make([]byte, 6)
	copy(e, eid)
	p = append(p, e...) // EID
	p = append(p, e...) // GID
	p = append(p, 0x00) // 추가 조치 없음
	out := []byte{0x03, 0xFC, 0x00, 0x04}
	out = binary.BigEndian.AppendUint32(out, uint32(len(p)))
	return append(out, p...)
}

func valueAfter(b []byte, marker string, n int) string {
	i := bytes.Index(b, []byte(marker))
	if i < 0 {
		return ""
	}
	rest := b[i+len(marker):]
	if len(rest) > n {
		rest = rest[:n]
	}
	return printable(rest)
}

func printable(b []byte) string {
	var sb strings.Builder
	for _, c := range b {
		if c >= 0x21 && c <= 0x7E {
			sb.WriteByte(c)
		}
	}
	return sb.String()
}

func fit(s string, n int, pad byte) string {
	if len(s) >= n {
		return s[:n]
	}
	return s + strings.Repeat(string(pad), n-len(s))
}
