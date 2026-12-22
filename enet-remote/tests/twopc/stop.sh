#!/usr/bin/env bash
# 모의 시험 정리: 프로그램(Wine)·가상 차량·지연 중계·가상 화면을 끄고 네트워크 공간을 지웁니다(Wine 접두사·캡처는 남김).
source "$(dirname "$0")/lib.sh"
for p in A B; do WINEPREFIX=$T/wine-$p /usr/lib/wine/wineserver -k 2> /dev/null; done
sleep 1
for f in car.pid xvfb81.pid xvfb82.pid; do
  [ -f "$T/$f" ] && kill "$(cat "$T/$f")" 2> /dev/null
  rm -f "$T/$f"
done
"$TWOPC/net.sh" down
echo "남은 네트워크 공간: $(ip netns list | wc -l)개"
