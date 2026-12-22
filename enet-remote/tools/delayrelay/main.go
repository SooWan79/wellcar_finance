// delayrelay는 PC 두 대 모의 시험(tests/twopc)의 '인터넷' 지연 중계입니다(공유기 네트워크 공간 안에서 실행, 배포물에는 넣지 않음).
// 공유기가 A→B(TCP 26801) 연결을 이 프로그램으로 돌리고(iptables REDIRECT), 이 프로그램이 B에 대신 연결해
// 양방향 자료를 지연 파일(delay_ms jitter_ms)에 적힌 만큼 늦춰 전달합니다. 순서는 지키고, 한쪽이 닫으면 다른 쪽도 닫습니다.
package main

import (
	"flag"
	"fmt"
	"io"
	"log"
	"math/rand"
	"net"
	"os"
	"sync"
	"sync/atomic"
	"time"
)

var delayMS, jitterMS atomic.Int64

func watch(path string) {
	last := ""
	for {
		if b, err := os.ReadFile(path); err == nil && string(b) != last {
			last = string(b)
			var d, j int64
			fmt.Sscanf(last, "%d %d", &d, &j)
			delayMS.Store(d)
			jitterMS.Store(j)
			log.Printf("지연 %dms ± %dms", d, j)
		}
		time.Sleep(300 * time.Millisecond)
	}
}

type chunk struct {
	b   []byte
	at  time.Time
	eof bool
}

func pipe(dst, src net.Conn, done func()) {
	q := make(chan chunk, 4096)
	go func() { // 읽기: 받은 시각 + 지연에 내보냄
		var last time.Time
		for {
			buf := make([]byte, 32*1024)
			n, err := src.Read(buf)
			at := time.Now().Add(time.Duration(delayMS.Load()) * time.Millisecond)
			if j := jitterMS.Load(); j > 0 {
				at = at.Add(time.Duration(rand.Int63n(j+1)) * time.Millisecond)
			}
			if at.Before(last) {
				at = last
			}
			last = at
			if n > 0 {
				q <- chunk{b: buf[:n], at: at}
			}
			if err != nil {
				q <- chunk{eof: true, at: at}
				return
			}
		}
	}()
	for c := range q {
		time.Sleep(time.Until(c.at))
		if c.eof {
			if tc, ok := dst.(*net.TCPConn); ok {
				_ = tc.CloseWrite()
			}
			done()
			return
		}
		if _, err := dst.Write(c.b); err != nil {
			done()
			return
		}
	}
}

func main() {
	listen := flag.String("listen", ":36801", "")
	up := flag.String("upstream", "203.0.113.20:26801", "")
	ctl := flag.String("ctl", "delay.txt", "")
	flag.Parse()
	go watch(*ctl)
	ln, err := net.Listen("tcp", *listen)
	if err != nil {
		log.Fatal(err)
	}
	for {
		c, err := ln.Accept()
		if err != nil {
			log.Fatal(err)
		}
		go func(a net.Conn) {
			b, err := net.DialTimeout("tcp", *up, 5*time.Second)
			if err != nil {
				log.Printf("%s → B 연결 실패: %v", a.RemoteAddr(), err)
				a.Close()
				return
			}
			log.Printf("연결 %s ↔ %s", a.RemoteAddr(), *up)
			var n int32
			var once sync.Once
			closeBoth := func() {
				if atomic.AddInt32(&n, 1) == 2 {
					once.Do(func() { a.Close(); b.Close(); log.Printf("닫힘 %s", a.RemoteAddr()) })
				}
			}
			go pipe(b, a, closeBoth)
			pipe(a, b, closeBoth)
		}(c)
	}
}

var _ = io.EOF
