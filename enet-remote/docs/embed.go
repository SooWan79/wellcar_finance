// Package docs는 프로그램에 함께 넣는 사용 안내서입니다(화면의 '사용 안내'와 설치 폴더의 사용안내.html).
package docs

import _ "embed"

// GuideHTML은 사용 안내서(한 파일짜리 HTML)입니다.
//
//go:embed guide.html
var GuideHTML []byte
