package logx

import (
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// 멈춘 콘솔 흉내: 풀어 줄 때까지 쓰기가 막힙니다.
type stuckWriter struct {
	release chan struct{}
	mu      sync.Mutex
	buf     strings.Builder
}

func (w *stuckWriter) Write(p []byte) (int, error) {
	<-w.release
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.buf.Write(p)
}

func (w *stuckWriter) String() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.buf.String()
}

func waitFor(t *testing.T, w *stuckWriter, sub string) string {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		if s := w.String(); strings.Contains(s, sub) {
			return s
		}
		if time.Now().After(deadline) {
			t.Fatalf("콘솔에 %q가 나오지 않았습니다: %q", sub, w.String())
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// 콘솔 출력이 멈춰도(Windows 콘솔 '빠른 편집' 선택 상태) 기록을 남기는 쪽은 기다리지 않아야 하고,
// 다시 움직이면 쓴 줄 + 생략 안내의 줄 수가 남긴 줄 수와 맞아야 하며, 안내는 빠진 자리(맨 끝)에 나와야 합니다.
func TestStuckConsoleDoesNotBlock(t *testing.T) {
	const total = 2000
	w := &stuckWriter{release: make(chan struct{})}
	l := New(w, 100)
	done := make(chan struct{})
	go func() {
		for i := 0; i < total; i++ {
			l.Info("줄 %d", i)
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("콘솔이 멈추자 기록 남기기가 막혔습니다")
	}
	if got := l.Lines(0); len(got) != 100 || got[99].Msg != "줄 1999" {
		t.Fatalf("화면용 기록이 이상합니다: %d줄", len(got))
	}

	close(w.release)
	out := waitFor(t, w, "생략했습니다")
	// 콘솔 고루틴이 늦게 시작하면 빈 곳이 두 군데일 수 있어(대기열이 처음 찬 뒤 한 자리가 비었을 때) 안내도 여러 번입니다.
	written := regexp.MustCompile(`줄 \d+\n`).FindAllString(out, -1)
	n := 0
	for _, m := range regexp.MustCompile(`콘솔 기록 (\d+)줄을 생략`).FindAllStringSubmatch(out, -1) {
		k, _ := strconv.Atoi(m[1])
		n += k
	}
	if len(written)+n != total {
		t.Fatalf("쓴 줄 %d + 생략 %d ≠ %d", len(written), n, total)
	}
	if !strings.HasSuffix(strings.TrimSpace(out), "브라우저 화면의 기록에는 모두 있습니다)") {
		t.Fatalf("생략 안내가 맨 끝에 있지 않습니다: …%q", out[len(out)-200:])
	}

	l.Info("마지막")
	out = waitFor(t, w, "마지막")
	if strings.Index(out, "마지막") < strings.Index(out, "생략했습니다") {
		t.Fatal("안내보다 앞에 새 줄이 나왔습니다")
	}
}

// 콘솔이 밀린 동안 버린 뒤 새 줄이 대기열에 들어가면, 안내가 그 줄 바로 앞에 붙어야 합니다.
func TestDropNoticeBeforeNextLine(t *testing.T) {
	w := &stuckWriter{release: make(chan struct{})}
	l := New(w, 10)
	l.mu.Lock()
	l.dropped = 7 // 대기열이 찼던 때 7줄을 버렸다고 가정
	l.mu.Unlock()
	l.Warn("다음 줄")
	close(w.release)
	out := waitFor(t, w, "다음 줄")
	if !strings.Contains(out, "콘솔 기록 7줄을 생략했습니다. 브라우저 화면의 기록에는 모두 있습니다)\n[") ||
		!strings.Contains(out, "주의: 다음 줄") {
		t.Fatalf("안내 위치가 이상합니다: %q", out)
	}
}

// out이 nil이면 콘솔 고루틴을 만들지 않고 화면 기록만 남깁니다.
func TestNilOut(t *testing.T) {
	l := New(nil, 3)
	for i := 0; i < 5; i++ {
		l.OK("ok %d", i)
	}
	got := l.Lines(0)
	if len(got) != 3 || got[0].Msg != "ok 2" || l.outCh != nil {
		t.Fatalf("이상: %+v", got)
	}
}
