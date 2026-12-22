// esyssim은 시험용 'E-SYS 흉내' 도구입니다(배포물에는 넣지 않음).
// B PC의 입구(127.0.0.1:6801)에 E-SYS처럼 HSFZ로 연결해 VIN 읽기(22 F1 90)와 큰 자료 왕복(가상 차량의
// ECHO, 코딩 자료 쓰기 대신)을 되풀이하고 걸린 시간을 알려 줍니다. PC 두 대 모의 시험(CLAUDE.md '시험 방법')에 씁니다.
//
//	go run ./tools/esyssim -reads 30 -echo 20 -size 4000          # 한 번 재기
//	go run ./tools/esyssim -hold 90s -every 500ms                  # 연결을 붙잡고 끊김·복구 시각 기록
//
// 결과는 사람이 읽는 줄과, -json이면 마지막 줄에 JSON 한 줄로 냅니다.
package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"net"
	"os"
	"sort"
	"time"

	"enetremote/internal/fakecar"
)

type stats struct {
	Name   string  `json:"name"`
	OK     int     `json:"ok"`
	Fail   int     `json:"fail"`
	MinMS  float64 `json:"min_ms"`
	AvgMS  float64 `json:"avg_ms"`
	P95MS  float64 `json:"p95_ms"`
	MaxMS  float64 `json:"max_ms"`
	Detail string  `json:"detail,omitempty"`
	times  []time.Duration
}

func (s *stats) add(d time.Duration, err error) {
	if err != nil {
		s.Fail++
		if s.Detail == "" {
			s.Detail = err.Error()
		}
		return
	}
	s.OK++
	s.times = append(s.times, d)
}

func ms(d time.Duration) float64 { return float64(d.Microseconds()) / 1000 }

func (s *stats) done() {
	if len(s.times) == 0 {
		return
	}
	t := append([]time.Duration(nil), s.times...)
	sort.Slice(t, func(i, j int) bool { return t[i] < t[j] })
	var sum time.Duration
	for _, d := range t {
		sum += d
	}
	s.MinMS, s.MaxMS = ms(t[0]), ms(t[len(t)-1])
	s.AvgMS = ms(sum / time.Duration(len(t)))
	s.P95MS = ms(t[(len(t)*95+99)/100-1])
}

func (s *stats) String() string {
	return fmt.Sprintf("%s: 성공 %d · 실패 %d · 시간(ms) 최소 %.0f / 평균 %.0f / 95%% %.0f / 최대 %.0f %s",
		s.Name, s.OK, s.Fail, s.MinMS, s.AvgMS, s.P95MS, s.MaxMS, s.Detail)
}

type event struct {
	T   string `json:"t"`
	Msg string `json:"msg"`
}

type result struct {
	Addr     string   `json:"addr"`
	ConnMS   float64  `json:"connect_ms"`
	VIN      string   `json:"vin"`
	Stats    []*stats `json:"stats"`
	Events   []event  `json:"events,omitempty"`
	Outages  []string `json:"outages,omitempty"`
	ErrorMsg string   `json:"error,omitempty"`
}

func request(c net.Conn, uds []byte, timeout time.Duration) ([]byte, time.Duration, error) {
	_ = c.SetDeadline(time.Now().Add(timeout))
	t0 := time.Now()
	resp, err := fakecar.Request(c, uds)
	return resp, time.Since(t0), err
}

func readVIN(c net.Conn, timeout time.Duration) (string, time.Duration, error) {
	resp, d, err := request(c, []byte{0x22, 0xF1, 0x90}, timeout)
	if err != nil {
		return "", d, err
	}
	if len(resp) < 3 || resp[0] != 0x62 {
		return "", d, fmt.Errorf("VIN 응답이 아닙니다: % X", resp[:min(len(resp), 8)])
	}
	return string(resp[3:]), d, nil
}

func main() {
	addr := flag.String("addr", "127.0.0.1:6801", "E-SYS가 연결하는 주소(B PC 안의 입구)")
	reads := flag.Int("reads", 30, "VIN 읽기 횟수")
	echo := flag.Int("echo", 20, "큰 자료 왕복 횟수")
	size := flag.Int("size", 4000, "큰 자료 한 번의 크기(바이트)")
	timeout := flag.Duration("timeout", 10*time.Second, "요청 하나의 제한 시간")
	hold := flag.Duration("hold", 0, "이 시간 동안 연결을 붙잡고 -every마다 VIN을 읽음(끊기면 다시 연결)")
	every := flag.Duration("every", 500*time.Millisecond, "-hold 때 읽는 간격")
	asJSON := flag.Bool("json", false, "마지막 줄에 결과 JSON")
	flag.Parse()

	res := &result{Addr: *addr}
	out := func() {
		if *asJSON {
			b, _ := json.Marshal(res)
			fmt.Println(string(b))
		}
	}
	if *hold > 0 {
		runHold(res, *addr, *hold, *every, *timeout)
		out()
		return
	}

	t0 := time.Now()
	c, err := net.DialTimeout("tcp", *addr, 5*time.Second)
	if err != nil {
		res.ErrorMsg = err.Error()
		fmt.Println("연결 실패:", err)
		out()
		os.Exit(1)
	}
	defer c.Close()
	res.ConnMS = ms(time.Since(t0))
	fmt.Printf("연결: %s (%.0f ms)\n", *addr, res.ConnMS)

	vs := &stats{Name: fmt.Sprintf("VIN 읽기 %d회", *reads)}
	for i := 0; i < *reads; i++ {
		v, d, err := readVIN(c, *timeout)
		if err == nil {
			if res.VIN == "" {
				res.VIN = v
			} else if v != res.VIN {
				err = fmt.Errorf("VIN이 바뀜: %s", v)
			}
		}
		vs.add(d, err)
	}
	vs.done()
	res.Stats = append(res.Stats, vs)
	fmt.Println(vs.String(), "VIN", res.VIN)

	es := &stats{Name: fmt.Sprintf("큰 자료 왕복 %d회 × %d바이트", *echo, *size)}
	payload := make([]byte, *size)
	for i := range payload {
		payload[i] = byte(i*7 + 3)
	}
	for i := 0; i < *echo; i++ {
		uds := append([]byte{0x31, 'E'}, payload...)
		resp, d, err := request(c, uds, *timeout)
		if err == nil && (len(resp) != len(uds) || resp[0] != 0x71 || !bytes.Equal(resp[1:], uds[1:])) {
			err = fmt.Errorf("돌아온 자료가 다릅니다(%d바이트)", len(resp))
		}
		es.add(d, err)
	}
	es.done()
	if *echo > 0 {
		res.Stats = append(res.Stats, es)
		fmt.Println(es.String())
	}
	out()
	if vs.Fail+es.Fail > 0 {
		os.Exit(1)
	}
}

// runHold는 연결을 붙잡고 주기적으로 VIN을 읽으며, 끊긴 때와 다시 된 때를 기록합니다.
func runHold(res *result, addr string, hold, every, timeout time.Duration) {
	start := time.Now()
	logf := func(f string, a ...any) {
		m := fmt.Sprintf(f, a...)
		t := fmt.Sprintf("%5.1fs", time.Since(start).Seconds())
		res.Events = append(res.Events, event{T: t, Msg: m})
		fmt.Println(t, m)
	}
	st := &stats{Name: "연결 유지 중 VIN 읽기"}
	var c net.Conn
	var downAt time.Time
	for time.Since(start) < hold {
		if c == nil {
			cc, err := net.DialTimeout("tcp", addr, 3*time.Second)
			if err != nil {
				if downAt.IsZero() {
					downAt = time.Now()
					logf("연결 안 됨: %v", err)
				}
				time.Sleep(time.Second)
				continue
			}
			c = cc
		}
		v, d, err := readVIN(c, timeout)
		st.add(d, err)
		if err != nil {
			if downAt.IsZero() {
				downAt = time.Now()
				logf("통신 끊김: %v", err)
			}
			c.Close()
			c = nil
			time.Sleep(time.Second)
			continue
		}
		if res.VIN == "" {
			res.VIN = v
			logf("VIN %s (%.0f ms)", v, ms(d))
		}
		if !downAt.IsZero() {
			gap := time.Since(downAt)
			logf("다시 통신됨: %.1f초 만 (VIN %s, %.0f ms)", gap.Seconds(), v, ms(d))
			res.Outages = append(res.Outages, fmt.Sprintf("%.1f", gap.Seconds()))
			downAt = time.Time{}
		}
		time.Sleep(every)
	}
	if c != nil {
		c.Close()
	}
	st.done()
	res.Stats = append(res.Stats, st)
	fmt.Println(st.String())
}
