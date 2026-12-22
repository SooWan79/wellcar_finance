#!/usr/bin/env bash
# ENET 원격 브리지: Windows용 실행 파일과 설치 프로그램 만들기
#
#   ./build.sh            → dist/ 에 결과를 만듭니다
#
# 결과물
#   dist/ENETRemote-A-Setup.exe        차량 옆 PC(A)용 설치 프로그램
#   dist/ENETRemote-B-Setup.exe        E-SYS PC(B)용 설치 프로그램
#   dist/ENETRemote-<버전>.zip         위 두 설치 파일 + 설치 없이 쓰는 실행 파일 + 연습용 가상 차량 + 안내
#   dist/ENETRemote-Manual-<버전>.pdf  설치·사용 매뉴얼 PDF(node+playwright, python3 pypdf가 있을 때만)
#   dist/SHA256SUMS.txt                파일 확인용 해시
#
# 필요한 것(리눅스·macOS·WSL): Go 1.24 이상, makensis 3.x(NSIS), python3, zip,
#   go-winres(아이콘·버전 정보): go install github.com/tc-hib/go-winres@latest
# 아이콘(.ico)·설치 화면 그림(.bmp)은 저장소에 들어 있습니다. 다시 그리려면
#   build/icons/render_icons.js, build/installer/render_art.js 를 보세요.
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$(pwd)
VERSION=$(tr -d ' \r\n' < VERSION)
OUT="$ROOT/dist"
WORK="$OUT/work"
export GOTOOLCHAIN=${GOTOOLCHAIN:-local}

need() { command -v "$1" >/dev/null 2>&1 || { echo "필요한 도구가 없습니다: $1 ($2)" >&2; exit 1; }; }
need go "https://go.dev/dl/"
need makensis "apt install nsis / brew install makensis"
need python3 "python3"
need zip "apt install zip"
WINRES=$(command -v go-winres || true)
[ -z "$WINRES" ] && [ -x "$(go env GOPATH)/bin/go-winres" ] && WINRES="$(go env GOPATH)/bin/go-winres"
[ -z "$WINRES" ] && { echo "go-winres가 없습니다: go install github.com/tc-hib/go-winres@latest" >&2; exit 1; }

echo "== ENET 원격 브리지 $VERSION 빌드 =="
rm -rf "$OUT"
mkdir -p "$OUT/bin" "$WORK"

echo "-- 시험"
go vet ./...
GOOS=windows GOARCH=amd64 go vet ./...
go test -count=1 ./...

echo "-- 아이콘·버전 정보(.syso)"
for r in a b; do
  "$WINRES" make --in "build/winres/$r.json" --arch amd64 --out "cmd/enetremote-$r/rsrc" \
    --product-version "$VERSION.0" --file-version "$VERSION.0"
done

echo "-- Windows 실행 파일"
for r in A B; do
  l=$(echo "$r" | tr 'AB' 'ab')
  GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath \
    -ldflags "-s -w -X enetremote/internal/app.Version=$VERSION" \
    -o "$OUT/bin/ENETRemote-$r.exe" "./cmd/enetremote-$l"
done
# 연습용 가상 차량(묶음에만 넣음, 설치 프로그램에는 없음)
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" \
  -o "$OUT/bin/ENETRemote-PracticeCar.exe" ./cmd/fakecar

echo "-- 설치 화면 문서(사용 전 확인 RTF, 오픈소스 고지)"
python3 - "$ROOT/installer/notice.txt" "$WORK/notice.rtf" <<'PY'
import sys
src, dst = sys.argv[1], sys.argv[2]
def esc(s):
    out = []
    for ch in s:
        o = ord(ch)
        if ch in '\\{}':
            out.append('\\' + ch)
        elif o < 128:
            out.append(ch)
        elif o > 0xFFFF:
            o -= 0x10000
            for u in (0xD800 + (o >> 10), 0xDC00 + (o & 0x3FF)):
                out.append('\\u%d?' % (u - 65536))
        else:
            out.append('\\u%d?' % (o if o < 32768 else o - 65536))
    return ''.join(out)
lines = open(src, encoding='utf-8').read().rstrip('\n').split('\n')
body = []
for i, line in enumerate(lines):
    t = esc(line)
    if i == 0:
        t = '\\b\\fs20 ' + t + '\\b0\\fs18'
    elif line.startswith('■'):
        t = '\\b ' + t + '\\b0'
    body.append(t + '\\par')
rtf = ('{\\rtf1\\ansi\\ansicpg949\\deff0{\\fonttbl{\\f0\\fnil\\fcharset129 Malgun Gothic;}}'
       '\\viewkind4\\uc1\\pard\\sa60\\f0\\fs18 ' + '\n'.join(body) + '}')
open(dst, 'w', encoding='ascii').write(rtf)
PY

{
  printf '\xef\xbb\xbf'
  echo "ENET 원격 브리지 $VERSION 에 들어 있는 다른 소프트웨어와 그 라이선스"
  echo "======================================================================"
  echo
  echo "1. Go 표준 라이브러리·런타임 (The Go Authors) — BSD 3-Clause"
  echo "   https://go.dev/"
  echo
  cat "$(go env GOROOT)/LICENSE"
  echo
  echo "----------------------------------------------------------------------"
  echo "2. golang.org/x/sys $(go list -m -f '{{.Version}}' golang.org/x/sys) (The Go Authors) — BSD 3-Clause"
  echo "   https://cs.opensource.google/go/x/sys"
  echo
  cat "$(go list -m -f '{{.Dir}}' golang.org/x/sys)/LICENSE"
  echo
  echo "----------------------------------------------------------------------"
  YV=$(go list -m -f '{{.Version}}' github.com/hashicorp/yamux)
  echo "3. github.com/hashicorp/yamux $YV (HashiCorp) — Mozilla Public License 2.0"
  echo "   수정 없이 사용했습니다. 소스 코드: https://github.com/hashicorp/yamux/tree/$YV"
  echo
  cat "$(go list -m -f '{{.Dir}}' github.com/hashicorp/yamux)/LICENSE"
} > "$WORK/THIRD_PARTY_NOTICES.txt"

echo "-- 설치 프로그램(NSIS)"
for r in A B; do
  l=$(echo "$r" | tr 'AB' 'ab')
  makensis -V2 -INPUTCHARSET UTF8 \
    -DROLE=$r -DVERSION="$VERSION" \
    -DBINDIR="$OUT/bin" -DOUTDIR="$OUT" \
    -DGUIDE="$ROOT/docs/guide.html" -DNOTICE="$WORK/notice.rtf" -DTHIRD="$WORK/THIRD_PARTY_NOTICES.txt" \
    -DICON="$ROOT/build/icons/$l.ico" -DWELCOME="$ROOT/build/installer/welcome-$l.bmp" \
    installer/setup.nsi
done

echo "-- 매뉴얼 PDF"
MANUAL="ENETRemote-Manual-$VERSION.pdf"
NODE_PATH="${NODE_PATH:-$(npm root -g 2>/dev/null || true)}"
if command -v node >/dev/null 2>&1 && NODE_PATH="$NODE_PATH" node -e "require('playwright')" 2>/dev/null \
   && python3 -c "import pypdf" 2>/dev/null; then
  NODE_PATH="$NODE_PATH" node tools/manual/make_pdf.js "$OUT/$MANUAL"
else
  echo "   건너뜀: PDF는 node + playwright(크로미움), python3 pypdf 가 있어야 만듭니다(HTML 매뉴얼은 그대로 들어감)"
  MANUAL=""
fi

echo "-- 묶음(zip)"
PKG="ENETRemote-$VERSION"
STAGE="$WORK/$PKG"
mkdir -p "$STAGE/portable/A" "$STAGE/portable/B" "$STAGE/practice"
cp "$OUT/ENETRemote-A-Setup.exe" "$OUT/ENETRemote-B-Setup.exe" "$STAGE/"
cp "$OUT/bin/ENETRemote-A.exe" "$STAGE/portable/A/"
cp "$OUT/bin/ENETRemote-B.exe" "$STAGE/portable/B/"
cp "$OUT/bin/ENETRemote-PracticeCar.exe" "$STAGE/practice/"
cp "$ROOT/docs/guide.html" "$STAGE/ENETRemote-Guide.html"
PDFLINE=""
if [ -n "$MANUAL" ]; then
  cp "$OUT/$MANUAL" "$STAGE/ENETRemote-Manual.pdf"
  PDFLINE="  ENETRemote-Manual.pdf    같은 매뉴얼의 인쇄용 PDF(A4)"
fi
cp "$WORK/THIRD_PARTY_NOTICES.txt" "$STAGE/"
{ printf '\xef\xbb\xbf'; sed "s/{{VERSION}}/$VERSION/g" "$ROOT/installer/README.txt" \
    | awk -v l="$PDFLINE" '/\{\{MANUAL_PDF\}\}/ { if (l != "") print l; next } { print }'; } > "$STAGE/README.txt"
(cd "$WORK" && zip -q -r -X "$OUT/$PKG.zip" "$PKG")

(cd "$OUT" && sha256sum ENETRemote-A-Setup.exe ENETRemote-B-Setup.exe "$PKG.zip" ${MANUAL:+"$MANUAL"} bin/ENETRemote-A.exe bin/ENETRemote-B.exe bin/ENETRemote-PracticeCar.exe > SHA256SUMS.txt)
rm -rf "$WORK"
echo
echo "== 완료 =="
ls -la "$OUT"
cat "$OUT/SHA256SUMS.txt"
