#!/usr/bin/env bash
# PC 두 대 모의 시험 준비: 도구 빌드 → 가상 화면(Xvfb :81·:82) → Wine 접두사 2개(PC-A·PC-B)와 한글 글꼴 설정
# 필요: root(네트워크 공간), iproute2·iptables, Wine 9(wine64), Xvfb·xdotool·ImageMagick, fonts-nanum, Go, node+playwright
#   [ENR_SIM_DIR=작업 폴더] tests/twopc/setup.sh      (기본 작업 폴더 /tmp/enr-twopc)
source "$(dirname "$0")/lib.sh"
set -e
mkdir -p "$T/bin" "$SH" /run/user/0 && chmod 700 /run/user/0
echo "== 도구 빌드 → $T/bin (delayrelay·esyssim·fakecar)"
(cd "$REPO" && export GOTOOLCHAIN=${GOTOOLCHAIN:-local} && go build -o "$T/bin/delayrelay" ./tools/delayrelay \
  && go build -o "$T/bin/esyssim" ./tools/esyssim && go build -o "$T/bin/fakecar" ./cmd/fakecar)
echo "== 가상 화면 :81(PC-A) :82(PC-B)"
for d in 81 82; do
  if [ ! -f "$T/xvfb$d.pid" ] || ! kill -0 "$(cat "$T/xvfb$d.pid")" 2>/dev/null; then
    nohup Xvfb :$d -screen 0 1280x800x24 > "$T/xvfb$d.log" 2>&1 < /dev/null & echo $! > "$T/xvfb$d.pid"
  fi
done
sleep 1
echo "== Wine 접두사"
for p in A B; do
  export WINEPREFIX=$T/wine-$p WINEARCH=win64 WINEDEBUG=-all XDG_RUNTIME_DIR=/run/user/0 LANG=C.UTF-8 DISPLAY=$(disp $p)
  [ -f "$WINEPREFIX/system.reg" ] || $W wineboot -i > "$T/wineboot-$p.log" 2>&1
  # 설치 화면(NSIS 한국어 = 굴림)·콘솔의 한글이 네모로 보이지 않게 나눔고딕으로 바꿔 보여 줌
  for f in 굴림 Gulim 돋움 Dotum "맑은 고딕" "Malgun Gothic" Tahoma "MS Shell Dlg" "MS Shell Dlg 2" "Segoe UI" "Microsoft Sans Serif"; do
    $W reg add 'HKCU\Software\Wine\Fonts\Replacements' /v "$f" /d NanumGothic /f > /dev/null 2>&1
  done
  for f in Tahoma "MS Shell Dlg" "MS Shell Dlg 2" "Microsoft Sans Serif" "Segoe UI" "Courier New" "Lucida Console"; do
    $W reg add 'HKLM\Software\Microsoft\Windows NT\CurrentVersion\FontLink\SystemLink' /v "$f" /t REG_MULTI_SZ \
      /d 'NanumGothic.ttf,NanumGothic\0wqy-zenhei.ttc,WenQuanYi Zen Hei' /f > /dev/null 2>&1
  done
  $W reg add 'HKCU\Console' /v FaceName /d NanumGothicCoding /f > /dev/null 2>&1
  # 중요: Wine은 소켓을 wineserver가 만듭니다. 여기(바깥 네트워크 공간)서 띄운 wineserver가 남아 있으면
  # 나중에 pc.sh로 실행한 프로그램의 통신도 바깥 공간으로 나가므로 반드시 끕니다.
  /usr/lib/wine/wineserver -k 2> /dev/null || true
  /usr/lib/wine/wineserver -w 2> /dev/null || true
  echo "  PC-$p: $WINEPREFIX"
done
echo "다음: net.sh up → 가상 차량 → B·A 설치(README.md '순서')"
