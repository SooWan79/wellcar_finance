package docs

import (
	"bytes"
	"encoding/base64"
	"os"
	"regexp"
	"testing"
)

// 안내서에 품은 그림이 docs/img 의 파일과 같은지 봅니다(그림을 바꾸고 tools/manual/inline.py 를 잊으면 실패).
func TestGuideImagesInSync(t *testing.T) {
	tags := regexp.MustCompile(`<img\b[^>]*>`).FindAll(GuideHTML, -1)
	name := regexp.MustCompile(`\bdata-img="([^"]+)"`)
	src := regexp.MustCompile(`\bsrc="data:image/webp;base64,([^"]+)"`)
	n := 0
	for _, tag := range tags {
		nm := name.FindSubmatch(tag)
		if nm == nil {
			if !bytes.Contains(tag, []byte(`src="data:`)) {
				t.Errorf("파일 하나로 열리지 않는 그림: %.80s", tag)
			}
			continue
		}
		n++
		want, err := os.ReadFile("img/" + string(nm[1]) + ".webp")
		if err != nil {
			t.Errorf("그림 파일이 없음: %s", nm[1])
			continue
		}
		s := src.FindSubmatch(tag)
		if s == nil {
			t.Errorf("그림이 들어 있지 않음: %s (tools/manual/inline.py 를 돌리세요)", nm[1])
			continue
		}
		got, err := base64.StdEncoding.DecodeString(string(s[1]))
		if err != nil || !bytes.Equal(got, want) {
			t.Errorf("그림이 파일과 다름: %s (tools/manual/inline.py 를 돌리세요)", nm[1])
		}
	}
	if n == 0 {
		t.Error("안내서에 그림이 없습니다")
	}
}
