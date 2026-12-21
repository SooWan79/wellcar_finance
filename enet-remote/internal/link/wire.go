package link

import (
	"bufio"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"sync"
	"sync/atomic"
	"time"

	"github.com/hashicorp/yamux"
)

// A와 B 사이의 약속(프로토콜)입니다.
//
//  1. A가 B의 포트(기본 26801)로 TCP 연결 → TLS 1.3. A는 B 인증서 지문을 연결 키의 값과 비교합니다.
//  2. A가 hello 한 줄(JSON)을 보냅니다. proof = HMAC-SHA256(비밀값, 문맥 ‖ TLS 내보낸 키).
//     TLS 세션마다 값이 달라 엿듣거나 중간에서 가로채도 다시 쓸 수 없습니다.
//  3. B가 welcome(또는 denied) 한 줄로 답하고, 이후 같은 연결 위에서 yamux로 여러 통로를 나눠 씁니다.
//     - A가 처음 여는 통로 = 제어. A가 {"t":"ctl"}을 보내면 B는 이 A를 받을지 정해 {"t":"ok"} 또는
//     {"t":"bye","code":"busy|replaced","msg":…}로 답합니다(다른 A가 E-SYS 통신 중이면 busy).
//     그 뒤로 차량 정보·차량 확인 요청이 오갑니다. B가 다른 A로 바꿀 때 이전 A에게도 bye(replaced)를 보냅니다.
//     - B가 여는 통로 = E-SYS 연결 하나마다 하나. 첫 줄에 {"t":"tcp","port":6801}처럼 차량 포트를 적고,
//     A가 차량에 연결한 뒤 {"ok":true}로 답하면 그 뒤로는 바이트를 그대로 주고받습니다.
const (
	ProtoVersion     = 1
	serverName       = "enet-remote-b"
	alpnProto        = "enr/1"
	ekmLabel         = "EXPORTER-enet-remote-auth"
	authContext      = "enet-remote auth v1"
	handshakeTimeout = 10 * time.Second
	// B는 인증 전 연결을 오래 붙잡지 않습니다(빈 연결로 자리를 채우는 일을 막음). TLS 1.3 + 첫 줄은 왕복 2번이면 끝납니다.
	serverHandshakeTimeout = 6 * time.Second
	maxLine                = 16 * 1024
)

// 연결 실패 이유
var (
	ErrPinMismatch = errors.New("B PC의 인증 정보가 연결 키와 다릅니다. B 화면에서 연결 키를 다시 복사하세요")
	ErrDenied      = errors.New("B PC가 연결 키를 받아들이지 않았습니다. B 화면에서 연결 키를 다시 복사하세요")
	ErrBadKey      = errors.New("맞지 않는 연결 키")
	ErrVersion     = errors.New("A와 B의 프로그램 버전이 맞지 않습니다")
	errLineTooLong = errors.New("메시지가 너무 깁니다")
)

type hello struct {
	T     string `json:"t"`
	V     int    `json:"v"`
	Proof string `json:"proof"`
	Name  string `json:"name"`
	App   string `json:"app"`
	// ID는 A PC마다 정해진 기기 번호(설정에 저장)입니다. B가 '같은 A의 재연결'과 '다른 A'를 구분하는 데 씁니다.
	ID string `json:"id,omitempty"`
	// Manual은 사용자가 방금 '연결'을 누른 시도인지입니다(자동 연결·재연결은 false).
	Manual bool `json:"manual,omitempty"`
}

type welcome struct {
	T      string `json:"t"` // welcome 또는 denied
	V      int    `json:"v,omitempty"`
	Name   string `json:"name,omitempty"`
	App    string `json:"app,omitempty"`
	Reason string `json:"reason,omitempty"`
}

// openReq는 B가 새 통로를 열며 보내는 첫 줄입니다.
type openReq struct {
	T    string `json:"t"` // tcp 또는 udp
	Port int    `json:"port"`
}

type openResp struct {
	OK  bool   `json:"ok"`
	Err string `json:"err,omitempty"`
}

// CarInfo는 A가 B에 알려 주는 차량 상태입니다.
type CarInfo struct {
	State    string `json:"state"` // searching, found, lost, manual
	VIN      string `json:"vin,omitempty"`
	IP       string `json:"ip,omitempty"`
	Protocol string `json:"protocol,omitempty"`
	Count    int    `json:"count"`
	Net      string `json:"net,omitempty"`
}

// ctlMsg는 제어 통로의 한 줄입니다.
//   - A→B: ctl(처음 한 번), car(차량 상태), check_result
//   - B→A: ok(연결을 받음, 처음 한 번), bye(연결을 받지 않거나 끊음: Code busy·replaced, Msg 안내), check
type ctlMsg struct {
	T    string   `json:"t"`
	Car  *CarInfo `json:"car,omitempty"`
	OK   bool     `json:"ok,omitempty"`
	Msg  string   `json:"msg,omitempty"`
	Code string   `json:"code,omitempty"`
}

func authProof(secret []byte, cs tls.ConnectionState) ([]byte, error) {
	ekm, err := cs.ExportKeyingMaterial(ekmLabel, nil, 32)
	if err != nil {
		return nil, err
	}
	m := hmac.New(sha256.New, secret)
	m.Write([]byte(authContext))
	m.Write(ekm)
	return m.Sum(nil), nil
}

func clientTLS(pin [16]byte) *tls.Config {
	return &tls.Config{
		MinVersion: tls.VersionTLS13,
		ServerName: serverName,
		NextProtos: []string{alpnProto},
		// 인증 기관 대신 연결 키에 든 지문으로 B를 확인합니다(VerifyConnection은 항상 실행됨).
		InsecureSkipVerify: true,
		VerifyConnection: func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 {
				return ErrPinMismatch
			}
			got := PinOf(cs.PeerCertificates[0])
			if subtle.ConstantTimeCompare(got[:], pin[:]) != 1 {
				return ErrPinMismatch
			}
			return nil
		},
	}
}

func serverTLS(id *Identity) *tls.Config {
	return &tls.Config{
		MinVersion:   tls.VersionTLS13,
		Certificates: []tls.Certificate{id.Cert},
		NextProtos:   []string{alpnProto},
	}
}

// clientHandshake는 A 쪽 연결 절차입니다. hi에는 이름·버전·기기 번호를 채워 넘깁니다(증명은 여기서 채움).
func clientHandshake(ctx context.Context, raw net.Conn, key ConnKey, hi hello) (*tls.Conn, welcome, error) {
	deadline := time.Now().Add(handshakeTimeout)
	if d, ok := ctx.Deadline(); ok && d.Before(deadline) {
		deadline = d
	}
	_ = raw.SetDeadline(deadline)
	tc := tls.Client(raw, clientTLS(key.Pin))
	if err := tc.HandshakeContext(ctx); err != nil {
		if errors.Is(err, ErrPinMismatch) {
			return nil, welcome{}, ErrPinMismatch
		}
		return nil, welcome{}, err
	}
	proof, err := authProof(key.Secret[:], tc.ConnectionState())
	if err != nil {
		return nil, welcome{}, err
	}
	hi.T, hi.V, hi.Proof = "hello", ProtoVersion, hex.EncodeToString(proof)
	if err := writeJSONLine(tc, hi); err != nil {
		return nil, welcome{}, err
	}
	var w welcome
	if err := readJSONLine(tc, &w); err != nil {
		return nil, welcome{}, err
	}
	switch w.T {
	case "welcome":
	case "denied":
		if w.Reason == ErrVersion.Error() {
			return nil, w, ErrVersion
		}
		return nil, w, ErrDenied
	default:
		return nil, w, ErrDenied
	}
	_ = raw.SetDeadline(time.Time{})
	return tc, w, nil
}

// serverHandshake는 B 쪽 연결 절차입니다. 키가 틀리면 ErrBadKey를 돌려줍니다.
func serverHandshake(raw net.Conn, id *Identity, secret []byte, name, app string) (*tls.Conn, hello, error) {
	_ = raw.SetDeadline(time.Now().Add(serverHandshakeTimeout))
	tc := tls.Server(raw, serverTLS(id))
	if err := tc.Handshake(); err != nil {
		return nil, hello{}, err
	}
	var h hello
	if err := readJSONLine(tc, &h); err != nil {
		return nil, h, err
	}
	want, err := authProof(secret, tc.ConnectionState())
	if err != nil {
		return nil, h, err
	}
	got, err := hex.DecodeString(h.Proof)
	if h.T != "hello" || err != nil || !hmac.Equal(got, want) {
		_ = writeJSONLine(tc, welcome{T: "denied", Reason: "연결 키가 맞지 않습니다"})
		return nil, h, ErrBadKey
	}
	if h.V != ProtoVersion {
		_ = writeJSONLine(tc, welcome{T: "denied", Reason: ErrVersion.Error()})
		return nil, h, ErrVersion
	}
	if err := writeJSONLine(tc, welcome{T: "welcome", V: ProtoVersion, Name: name, App: app}); err != nil {
		return nil, h, err
	}
	_ = raw.SetDeadline(time.Time{})
	return tc, h, nil
}

func muxConfig() *yamux.Config {
	c := yamux.DefaultConfig()
	c.EnableKeepAlive = true
	c.KeepAliveInterval = 5 * time.Second
	c.ConnectionWriteTimeout = 10 * time.Second
	c.StreamOpenTimeout = 15 * time.Second
	c.StreamCloseTimeout = 15 * time.Second
	c.LogOutput = io.Discard
	return c
}

func writeJSONLine(w io.Writer, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	_, err = w.Write(append(b, '\n'))
	return err
}

// readLine은 줄바꿈까지 한 바이트씩 읽습니다. 그 뒤의 데이터를 미리 읽어 버리지 않기 위해서입니다.
func readLine(r io.Reader) ([]byte, error) {
	var buf []byte
	one := make([]byte, 1)
	for len(buf) < maxLine {
		n, err := r.Read(one)
		if n == 1 {
			if one[0] == '\n' {
				return buf, nil
			}
			buf = append(buf, one[0])
		}
		if err != nil {
			return nil, err
		}
	}
	return nil, errLineTooLong
}

func readJSONLine(r io.Reader, v any) error {
	line, err := readLine(r)
	if err != nil {
		return err
	}
	return json.Unmarshal(line, v)
}

// newCtlReader·readCtlLine은 제어 통로의 줄을 읽습니다. maxLine보다 긴 줄은 버리고 다음 줄을 읽습니다
// (긴 줄 하나 때문에 제어 통로 읽기가 멈추지 않도록).
func newCtlReader(r io.Reader) *bufio.Reader { return bufio.NewReaderSize(r, maxLine) }

func readCtlLine(r *bufio.Reader) ([]byte, error) {
	for {
		line, err := r.ReadSlice('\n')
		if err == nil {
			return line, nil
		}
		if !errors.Is(err, bufio.ErrBufferFull) {
			return nil, err
		}
		for errors.Is(err, bufio.ErrBufferFull) { // 너무 긴 줄: 줄 끝까지 버림
			_, err = r.ReadSlice('\n')
		}
		if err != nil {
			return nil, err
		}
	}
}

// ctlWriter는 제어 통로에 여러 고루틴이 함께 쓰도록 잠금을 둡니다.
type ctlWriter struct {
	mu sync.Mutex
	st *yamux.Stream
}

func (c *ctlWriter) send(m ctlMsg) error {
	if c == nil {
		return errors.New("제어 통로 없음")
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	_ = c.st.SetWriteDeadline(time.Now().Add(10 * time.Second))
	return writeJSONLine(c.st, m)
}

// pipe는 두 연결 사이에서 바이트를 그대로 옮기고, 한쪽이 끝나면 둘 다 닫습니다.
func pipe(a, b io.ReadWriteCloser, aToB, bToA *atomic.Int64) {
	done := make(chan struct{}, 2)
	cp := func(dst, src io.ReadWriteCloser, n *atomic.Int64) {
		buf := make([]byte, 32*1024)
		for {
			k, err := src.Read(buf)
			if k > 0 {
				if _, werr := dst.Write(buf[:k]); werr != nil {
					break
				}
				n.Add(int64(k))
			}
			if err != nil {
				break
			}
		}
		done <- struct{}{}
	}
	go cp(b, a, aToB)
	go cp(a, b, bToA)
	<-done
	_ = a.Close()
	_ = b.Close()
	<-done
}

// writeFrame·readFrame은 UDP 데이터그램을 통로 위에서 [길이 2바이트][내용]으로 주고받습니다.
func writeFrame(w io.Writer, p []byte) error {
	if len(p) > 0xFFFF {
		p = p[:0xFFFF]
	}
	b := make([]byte, 2+len(p))
	b[0], b[1] = byte(len(p)>>8), byte(len(p))
	copy(b[2:], p)
	_, err := w.Write(b)
	return err
}

func readFrame(r io.Reader, buf []byte) ([]byte, error) {
	if _, err := io.ReadFull(r, buf[:2]); err != nil {
		return nil, err
	}
	n := int(buf[0])<<8 | int(buf[1])
	if n > len(buf) {
		return nil, errLineTooLong
	}
	if _, err := io.ReadFull(r, buf[:n]); err != nil {
		return nil, err
	}
	return buf[:n], nil
}

// TrafficStatus는 화면에 보여 줄 통신량입니다.
type TrafficStatus struct {
	Active  int    `json:"active"`   // 지금 열린 E-SYS 연결 수
	Total   int    `json:"total"`    // 지금까지 연결 수
	ToCar   int64  `json:"to_car"`   // 차량으로 보낸 바이트
	FromCar int64  `json:"from_car"` // 차량에서 받은 바이트
	Since   string `json:"since"`    // 이번 통신 시작 시각
}

type traffic struct {
	mu      sync.Mutex
	active  int
	total   int
	since   time.Time
	base    [2]int64
	toCar   atomic.Int64
	fromCar atomic.Int64
}

// start는 연결이 하나 열릴 때 부릅니다. 0개→1개가 되면 true(통신 시작)를 돌려줍니다.
func (t *traffic) start() bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.active++
	t.total++
	if t.active == 1 {
		t.since = time.Now()
		t.base = [2]int64{t.toCar.Load(), t.fromCar.Load()}
		return true
	}
	return false
}

// end는 연결이 닫힐 때 부릅니다. 1개→0개가 되면 이번 통신의 시간과 양을 돌려줍니다.
func (t *traffic) end() (last bool, dur time.Duration, up, down int64) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.active--
	if t.active > 0 {
		return false, 0, 0, 0
	}
	if t.active < 0 {
		t.active = 0
	}
	return true, time.Since(t.since), t.toCar.Load() - t.base[0], t.fromCar.Load() - t.base[1]
}

func (t *traffic) count() int {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.active
}

func (t *traffic) status() TrafficStatus {
	t.mu.Lock()
	defer t.mu.Unlock()
	s := TrafficStatus{Active: t.active, Total: t.total, ToCar: t.toCar.Load(), FromCar: t.fromCar.Load()}
	if t.active > 0 {
		s.Since = t.since.Format("15:04:05")
	}
	return s
}
