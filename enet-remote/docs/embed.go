// Package docs는 프로그램에 함께 넣는 설치·사용 매뉴얼입니다(화면의 '사용 안내', 설치 폴더의 ENETRemote-Guide.html, 안내서 아티팩트와 같은 파일).
package docs

import _ "embed"

// GuideHTML은 사용 안내서(한 파일짜리 HTML)입니다.
//
//go:embed guide.html
var GuideHTML []byte
