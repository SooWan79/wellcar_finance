// Package fakecar는 시험용 가상 차량(게이트웨이)입니다.
// HSFZ 식별(UDP 6811)·DoIP 식별(UDP 13400)에 답하고, TCP 6801에서 간단한 진단 요청
// (VIN 읽기 22 F1 90)에 답합니다. 실제 E-SYS 작업을 흉내 내지는 않으며, 통로가
// 바이트를 빠짐없이 그대로 옮기는지 확인하는 데 씁니다.
package fakecar

import (
	"encoding/binary"
	"errors"
	"io"
	"net"
	"strconv"
	"sync"
	"sync/atomic"

	"enetremote/internal/proto"
)

// Car는 실행 중인 가상 차량입니다.
type Car struct {
	IP   string
	VIN  string
	MAC  string
	DoIP bool

	Conns   atomic.Int64 // 지금까지 받은 TCP 연결 수
	Active  atomic.Int64 // 지금 열린 TCP 연결 수
	Idents  atomic.Int64 // 받은 식별 요청 수
	closers []io.Closer
	mu      sync.Mutex
}

// Start는 ip(예: 127.0.0.2)에서 가상 차량을 띄웁니다.
func Start(ip, vin string, doip bool) (*Car, error) {
	c := &Car{IP: ip, VIN: vin, MAC: "001A37C0FFEE", DoIP: doip}
	for _, p := range []int{proto.PortHSFZDiag, proto.PortHSFZControl} {
		ln, err := net.Listen("tcp4", net.JoinHostPort(ip, strconv.Itoa(p)))
		if err != nil {
			c.Close()
			return nil, err
		}
		c.closers = append(c.closers, ln)
		go c.acceptLoop(ln, p)
	}
	udpPorts := []int{proto.PortHSFZControl}
	if doip {
		udpPorts = append(udpPorts, proto.PortDoIP)
	}
	for _, p := range udpPorts {
		pc, err := net.ListenPacket("udp4", net.JoinHostPort(ip, strconv.Itoa(p)))
		if err != nil {
			c.Close()
			return nil, err
		}
		c.closers = append(c.closers, pc)
		go c.udpLoop(pc, p)
	}
	return c, nil
}

// Close는 가상 차량을 끕니다.
func (c *Car) Close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, x := range c.closers {
		_ = x.Close()
	}
	c.closers = nil
}

func (c *Car) udpLoop(pc net.PacketConn, port int) {
	buf := make([]byte, 1500)
	for {
		n, from, err := pc.ReadFrom(buf)
		if err != nil {
			if errors.Is(err, net.ErrClosed) {
				return
			}
			continue
		}
		switch {
		case port == proto.PortHSFZControl && n >= 6 && buf[4] == 0x00 && buf[5] == 0x11:
			c.Idents.Add(1)
			_, _ = pc.WriteTo(proto.HSFZIdentResponse(c.VIN, c.MAC), from)
		case port == proto.PortDoIP && n >= 8 && buf[2] == 0x00 && buf[3] == 0x01:
			c.Idents.Add(1)
			_, _ = pc.WriteTo(proto.DoIPIdentResponse(c.VIN, 0x0010, []byte{0x00, 0x1A, 0x37, 0xC0, 0xFF, 0xEE}), from)
		}
	}
}

func (c *Car) acceptLoop(ln net.Listener, port int) {
	for {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		c.Conns.Add(1)
		c.Active.Add(1)
		c.mu.Lock()
		c.closers = append(c.closers, conn)
		c.mu.Unlock()
		go func() {
			defer c.Active.Add(-1)
			defer conn.Close()
			c.serveHSFZ(conn)
		}()
	}
}

// serveHSFZ는 HSFZ 틀([길이 4][제어어 2][내용])을 읽어 답합니다.
//   - 0x0001 진단: [보낸 주소][받는 주소][UDS…] → 확인(0x0002) 뒤 응답(0x0001)
//     22 F1 90(VIN 읽기)이면 62 F1 90 + VIN, 0x31 ‘ECHO’(시험용)이면 받은 내용을 그대로, 나머지는 7F xx 11
//   - 0x0010 점화 상태: 켜짐(0x05)으로 답함
func (c *Car) serveHSFZ(conn net.Conn) {
	hdr := make([]byte, 6)
	for {
		if _, err := io.ReadFull(conn, hdr); err != nil {
			return
		}
		n := binary.BigEndian.Uint32(hdr[0:4])
		ctl := binary.BigEndian.Uint16(hdr[4:6])
		if n > 1<<24 {
			return
		}
		body := make([]byte, n)
		if _, err := io.ReadFull(conn, body); err != nil {
			return
		}
		switch ctl {
		case 0x0001:
			if len(body) < 3 {
				continue
			}
			src, dst, uds := body[0], body[1], body[2:]
			ack := append([]byte{src, dst}, uds[:min(len(uds), 5)]...)
			if write(conn, 0x0002, ack) != nil {
				return
			}
			var resp []byte
			switch {
			case len(uds) >= 3 && uds[0] == 0x22 && uds[1] == 0xF1 && uds[2] == 0x90:
				resp = append([]byte{0x62, 0xF1, 0x90}, []byte(c.VIN)...)
			case uds[0] == 0x31 && len(uds) > 1 && uds[1] == 'E':
				resp = append([]byte{0x71}, uds[1:]...)
			default:
				resp = []byte{0x7F, uds[0], 0x11}
			}
			if write(conn, 0x0001, append([]byte{dst, src}, resp...)) != nil {
				return
			}
		case 0x0010:
			if write(conn, 0x0010, []byte{0x05}) != nil {
				return
			}
		}
	}
}

func write(w io.Writer, ctl uint16, body []byte) error {
	b := make([]byte, 6+len(body))
	binary.BigEndian.PutUint32(b[0:4], uint32(len(body)))
	binary.BigEndian.PutUint16(b[4:6], ctl)
	copy(b[6:], body)
	_, err := w.Write(b)
	return err
}

// Request는 시험용 진단 요청을 보내고 확인·응답 두 틀을 받아 응답 내용(UDS)을 돌려줍니다.
func Request(conn io.ReadWriter, uds []byte) ([]byte, error) {
	if err := write(conn, 0x0001, append([]byte{0xF4, 0x10}, uds...)); err != nil {
		return nil, err
	}
	for i := 0; i < 2; i++ {
		hdr := make([]byte, 6)
		if _, err := io.ReadFull(conn, hdr); err != nil {
			return nil, err
		}
		n := binary.BigEndian.Uint32(hdr[0:4])
		body := make([]byte, n)
		if _, err := io.ReadFull(conn, body); err != nil {
			return nil, err
		}
		if binary.BigEndian.Uint16(hdr[4:6]) == 0x0001 {
			if len(body) < 2 {
				return nil, errors.New("응답이 짧습니다")
			}
			return body[2:], nil
		}
	}
	return nil, errors.New("응답이 없습니다")
}
