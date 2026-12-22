#!/usr/bin/env bash
# 모의 PC 안에서 명령 실행: pc.sh A|B <명령...>  (그 PC의 네트워크 공간·컴퓨터 이름·Wine 접두사·화면)
#   예) pc.sh B "$W" "Z:$DIST/ENETRemote-B-Setup.exe" /S      pc.sh A "$W" start "$LNKA"
source "$(dirname "$0")/lib.sh"
pc=$1; shift
export WINEPREFIX=$T/wine-$pc WINEDEBUG=-all XDG_RUNTIME_DIR=/run/user/0 LANG=C.UTF-8 DISPLAY=$(disp $pc)
exec ip netns exec pc$pc nsenter --uts=/run/enr/uts$pc "$@"
