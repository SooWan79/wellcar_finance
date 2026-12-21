// Package logx는 콘솔 창과 화면(기록 목록)에 함께 남기는 작업 기록입니다.
package logx

import (
	"fmt"
	"io"
	"sync"
	"time"
)

// Line은 기록 한 줄입니다.
type Line struct {
	Seq   int64  `json:"seq"`
	Clock string `json:"t"`
	Level string `json:"lvl"` // info, ok, warn, err
	Msg   string `json:"msg"`
}

// Logger는 최근 기록을 정해진 개수만큼 보관합니다. 여러 고루틴에서 함께 써도 안전합니다.
//
// 콘솔 출력은 따로 도는 고루틴이 씁니다. Windows 콘솔은 사용자가 창을 클릭해 '빠른 편집' 선택 상태가 되면
// 출력이 멈추는데, 기록을 남기는 쪽(연결·중계 처리)이 그 때문에 기다리면 안 되기 때문입니다.
// 콘솔이 밀려 대기열이 가득 차면 콘솔 줄만 버리고(나중에 생략한 줄 수를 알림), 화면용 기록은 그대로 남깁니다.
type Logger struct {
	mu      sync.Mutex
	lines   []Line
	max     int
	seq     int64
	now     func() time.Time
	outCh   chan string
	dropped int // 콘솔에 못 보낸 줄 수(mu로 보호)
}

const dropNotice = "(콘솔 기록 %d줄을 생략했습니다. 브라우저 화면의 기록에는 모두 있습니다)\n"

// New는 out(콘솔, nil이면 출력 안 함)으로도 내보내는 기록기를 만듭니다.
func New(out io.Writer, max int) *Logger {
	if max <= 0 {
		max = 300
	}
	l := &Logger{max: max, now: time.Now}
	if out != nil {
		l.outCh = make(chan string, 512)
		go l.writeLoop(out)
	}
	return l
}

// writeLoop는 대기열의 줄을 콘솔에 씁니다. 대기열을 다 비웠는데 버린 줄이 남아 있으면(그 뒤로 새 줄이 없었다는 뜻)
// 생략 안내를 그 자리에 씁니다. 버린 뒤에 새 줄이 들어오면 add가 안내를 그 줄 앞에 붙이므로 안내는 늘 빠진 자리에 나옵니다.
func (l *Logger) writeLoop(out io.Writer) {
	for s := range l.outCh {
		_, _ = io.WriteString(out, s)
		l.mu.Lock()
		n := 0
		if len(l.outCh) == 0 {
			n, l.dropped = l.dropped, 0
		}
		l.mu.Unlock()
		if n > 0 {
			fmt.Fprintf(out, dropNotice, n)
		}
	}
}

func (l *Logger) add(level, format string, a []any) {
	msg := fmt.Sprintf(format, a...)
	l.mu.Lock()
	defer l.mu.Unlock()
	l.seq++
	ln := Line{Seq: l.seq, Clock: l.now().Format("15:04:05"), Level: level, Msg: msg}
	l.lines = append(l.lines, ln)
	if len(l.lines) > l.max {
		l.lines = append([]Line(nil), l.lines[len(l.lines)-l.max:]...)
	}
	if l.outCh != nil {
		prefix := ""
		switch level {
		case "warn":
			prefix = "주의: "
		case "err":
			prefix = "오류: "
		}
		s := fmt.Sprintf("[%s] %s%s\n", ln.Clock, prefix, msg)
		if l.dropped > 0 {
			s = fmt.Sprintf(dropNotice, l.dropped) + s
		}
		select { // 기다리지 않습니다(위 설명)
		case l.outCh <- s:
			l.dropped = 0
		default:
			l.dropped++
		}
	}
}

// Info는 일반 진행 상황을 남깁니다.
func (l *Logger) Info(format string, a ...any) { l.add("info", format, a) }

// OK는 성공(연결됨 등)을 남깁니다.
func (l *Logger) OK(format string, a ...any) { l.add("ok", format, a) }

// Warn은 확인이 필요한 일을 남깁니다.
func (l *Logger) Warn(format string, a ...any) { l.add("warn", format, a) }

// Err는 실패를 남깁니다.
func (l *Logger) Err(format string, a ...any) { l.add("err", format, a) }

// Lines는 최근 n줄을 오래된 것부터 돌려줍니다.
func (l *Logger) Lines(n int) []Line {
	l.mu.Lock()
	defer l.mu.Unlock()
	src := l.lines
	if n > 0 && len(src) > n {
		src = src[len(src)-n:]
	}
	return append([]Line(nil), src...)
}
