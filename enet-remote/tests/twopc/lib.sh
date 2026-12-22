# PC 두 대 모의 시험 공통 설정·함수 (source 해서 씁니다)
TWOPC=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)        # 이 폴더(tests/twopc)
REPO=$(cd "$TWOPC/../.." && pwd)                            # enet-remote
T=${ENR_SIM_DIR:-/tmp/enr-twopc}                            # 작업 폴더: Wine 접두사·도구·기록·캡처
W=${WINE64:-/usr/lib/wine/wine64}
DIST=$REPO/dist
VER=$(tr -d ' \r\n' < "$REPO/VERSION")
SH=$T/shots
LNKA="C:\\users\\Public\\Desktop\\ENET 원격 브리지 A (차량측).lnk"
LNKB="C:\\users\\Public\\Desktop\\ENET 원격 브리지 B (E-SYS측).lnk"
disp() { [ "$1" = A ] && echo :81 || echo :82; }
port() { [ "$1" = A ] && echo 18601 || echo 18602; }
# 그 PC 안에서 화면 API 부르기(토큰은 화면 HTML의 meta에서 읽음)
ptok() { ip netns exec pc$1 curl -s --max-time 3 http://127.0.0.1:$(port $1)/ | grep -o 'name="enr-token" content="[0-9a-f]*"' | sed 's/.*content="//;s/"$//'; }
pstatus() { local t; t=$(ptok $1); ip netns exec pc$1 curl -s --max-time 3 -H "X-ENR-Token: $t" http://127.0.0.1:$(port $1)/api/status; }
pdo() { local t; t=$(ptok $1); ip netns exec pc$1 curl -s --max-time 15 -H "X-ENR-Token: $t" -H 'Content-Type: application/json' -d "$2" http://127.0.0.1:$(port $1)/api/do; }
waitui() { for i in $(seq 1 ${2:-40}); do [ -n "$(ptok $1)" ] && return 0; sleep 1; done; return 1; }
# 모의 PC 화면(Xvfb) 조작·캡처
win() { DISPLAY=$(disp $1) xdotool search --onlyvisible --name "$2" 2>/dev/null | head -1; }
snapwin() { mkdir -p "$SH"; DISPLAY=$(disp $1) import -window "$2" "$SH/$3.png"; echo "  캡처 $3"; }
snaproot() { mkdir -p "$SH"; DISPLAY=$(disp $1) import -window root "$SH/$2.png"; echo "  캡처 $2"; }
pkey() { DISPLAY=$(disp $1) xdotool windowactivate --sync "$2" >/dev/null 2>&1; DISPLAY=$(disp $1) xdotool key --clearmodifiers --window "$2" "$3" 2>/dev/null; sleep "${4:-1.5}"; }
