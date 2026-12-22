#!/bin/bash
# 매뉴얼용 화면 캡처: figs.sh [all|clean|steady|busy|slow|boff|rekey|practice|upgrade|tops]
# 모의 PC 두 대에 A·B가 설치·연결돼 있어야 합니다(README.md). 캡처는 $T/figs 에 남고,
# tools/manual/make_images.py 가 이것으로 docs/img 그림을 만듭니다.
source "$(dirname "$0")/lib.sh"; F=$T/figs; mkdir -p "$F"
NP=$(npm root -g)
ui() { ip netns exec pc$1 env NODE_PATH=$NP node "$TWOPC/ui.js" $1 "$2"; }
step=${1:-all}
if [ $step = all -o $step = clean ]; then
  echo "== 깨끗한 기록으로 다시 시작"
  $TWOPC/pc.sh A $W taskkill /F /IM ENETRemote-A.exe >/dev/null 2>&1; $TWOPC/pc.sh B $W taskkill /F /IM ENETRemote-B.exe >/dev/null 2>&1; sleep 3
  nohup $TWOPC/pc.sh B $W start "$LNKB" >/dev/null 2>&1 </dev/null; waitui B; sleep 3
  nohup $TWOPC/pc.sh A $W start "$LNKA" >/dev/null 2>&1 </dev/null; waitui A
  ui A '[["wait","#stLink","연결됨",30000]]' || exit 1
  sleep 3; ip netns exec pcB $T/bin/esyssim -reads 10 -echo 5 | sed -n 2,3p; sleep 3
fi
if [ $step = all -o $step = steady ]; then
  echo "== 평소 화면"
  BOXB='{"1":"#stepCar","2":"#stepLink","3":"#stepEsys","4":"section.card.esys","5":"section.card:has(#keyText)","6":"section.card:has(#tfActive)","7":"section.log-card","8":"#pcCard"}'
  BOXA='{"1":"#stepCar","2":"#stepLink","3":"#stepEsys","4":"section.card:has(#keyInput)","5":"section.card:has(#carList)","6":"section.card:has(#tfActive)","7":"section.log-card","8":"#pcCard"}'
  ui B '[["sleep",1500],["shot","'$F'/b-full.png",true],["boxes",'"$BOXB"',"'$F'/b-full.json"],["clip","section.flow","'$F'/b-flow-connected.png"],["clip","section.card:has(#keyText)","'$F'/b-key.png"],["clip","section.card.esys","'$F'/b-esys.png"],["clip","#iconRow","'$F'/b-icon-row.png"],["clip","#autoRow","'$F'/b-auto-row.png"]]'
  ui A '[["sleep",1500],["shot","'$F'/a-full.png",true],["boxes",'"$BOXA"',"'$F'/a-full.json"],["clip","section.flow","'$F'/a-flow-connected.png"],["clip","section.card:has(#carList)","'$F'/a-car.png",".nets"],["clip","section.log-card","'$F'/a-log.png"]]'
fi
if [ $step = all -o $step = busy ]; then
  echo "== E-SYS 통신 중"
  ip netns exec pcB $T/bin/esyssim -reads 0 -echo 0 -hold 14s -every 300ms > $T/hold-fig.txt 2>&1 & H=$!
  sleep 3
  ui B '[["wait","#stEsys","통신 중"],["clip","section.flow","'$F'/b-flow-busy.png"]]'
  ui A '[["wait","#stEsys","통신 중"],["clip","section.flow","'$F'/a-flow-busy.png"],["clip","section.card:has(#tfActive)","'$F'/a-traffic.png"]]'
  wait $H; tail -1 $T/hold-fig.txt
  ui B '[["click","#btnCheckCar"],["wait","#checkResult","WBA",20000],["clip","section.card.esys","'$F'/b-checkcar.png"]]'
fi
if [ $step = all -o $step = slow ]; then
  echo "== 느린 인터넷"
  $TWOPC/net.sh delay 160 30; $TWOPC/net.sh loss 2; sleep 12
  ui A '[["wait","#stLinkSub","느림",30000],["clip","section.flow","'$F'/a-flow-slow.png"]]'
  $TWOPC/net.sh delay 25 0; $TWOPC/net.sh loss 0; sleep 8
fi
if [ $step = all -o $step = boff ]; then
  echo "== B 꺼짐"
  $TWOPC/pc.sh B $W taskkill /F /IM ENETRemote-B.exe >/dev/null 2>&1; sleep 10
  ui A '[["wait","#stLinkSub","바로 끊겼습니다",30000],["clip","section.flow","'$F'/a-flow-boff.png"]]'
  nohup $TWOPC/pc.sh B $W start "$LNKB" >/dev/null 2>&1 </dev/null; waitui B
  ui A '[["wait","#stLink","연결됨",30000]]'
fi
if [ $step = all -o $step = rekey ]; then
  echo "== 새 키 → A 거절 → 새 키 붙여 넣기"
  ui B '[["click","#btnRegen"],["sleep",500],["click","#btnRegen"],["sleep",2500]]'
  ui A '[["wait","#stLinkSub","받아들이지",30000],["sleep",1500],["clip","section.flow","'$F'/a-flow-refused.png"]]'
  KEY=$(pstatus B | python3 -c 'import json,sys; print(json.load(sys.stdin)["key"]["text"])')
  ui B '[["clip","section.card:has(#keyText)","'$F'/b-key.png"]]'
  ui A '[["fill","#keyInput","'$KEY'"],["clip","section.card:has(#keyInput)","'$F'/a-key-paste.png"],["click","#btnConnect"],["wait","#stLink","연결됨",30000],["sleep",1500],["clip","section.flow","'$F'/a-flow-connected2.png"]]'
fi
if [ $step = all -o $step = practice ]; then
  echo "== 연습용 가상 차량"
  $TWOPC/net.sh enet down
  Z="$T/wine-A/drive_c/users/root/Downloads/zip"
  [ -d "$Z/ENETRemote-$VER" ] || { mkdir -p "$Z"; unzip -q -o "$DIST/ENETRemote-$VER.zip" -d "$Z"; }
  nohup $TWOPC/pc.sh A $W "C:\\users\\root\\Downloads\\zip\\ENETRemote-$VER\\practice\\ENETRemote-PracticeCar.exe" > $T/practice3.log 2>&1 < /dev/null &
  sleep 6
  ui A '[["eval","document.querySelector(\"#manualBox\").open = true"],["fill","#carIpInput","127.0.0.2"],["click","#btnCarIp"],["wait","#stCarSub","WBAPRACTICE000001 · 127.0.0.2",30000],["sleep",1500],["clip","section.flow","'$F'/a-flow-practice.png"],["eval","document.querySelector(\"#manualBox\").open = true"],["clip","section.card:has(#carList)","'$F'/a-car-practice.png",".nets"]]'
  ui B '[["wait","#stCarSub","WBAPRACTICE000001"],["click","#btnCheckCar"],["wait","#checkResult","WBAPRACTICE000001",20000],["clip","section.card.esys","'$F'/b-checkcar-practice.png"]]'
  ip netns exec pcB $T/bin/esyssim -reads 10 -echo 5 | sed -n 2,3p
  echo "-- 연습 끝: 가상 차량 창 먼저 닫고, 직접 입력 비우기"
  $TWOPC/pc.sh A $W taskkill /F /IM ENETRemote-PracticeCar.exe >/dev/null 2>&1; sleep 2
  ui A '[["eval","document.querySelector(\"#manualBox\").open = true"],["fill","#carIpInput",""],["click","#btnCarIp"],["sleep",1000]]'
  $TWOPC/net.sh enet up; sleep 10
  pstatus A | python3 -c 'import json,sys; d=json.load(sys.stdin); c=d["car"]; print("A 차량:", c["state"], [(v["ip"], v["vin"]) for v in c["list"]])'
fi
if [ $step = upgrade ]; then
  echo "== 새 빌드로 업그레이드 설치(조용히)"
  for p in A B; do timeout 150 $TWOPC/pc.sh $p $W "Z:$DIST/ENETRemote-$p-Setup.exe" /S; echo "PC-$p rc=$?"; done
fi
if [ $step = tops ]; then
  echo "== 화면 설명용(위쪽, 방화벽·네트워크 목록 줄 제외)"
  BOXB='{"flow":"section.flow","esys":"section.card.esys","key":"section.card:has(#keyText)","tf":"section.card:has(#tfActive)","log":"section.log-card","safe":"section.card:has-text(\"안전 수칙\")","guide":".top-meta a","pc":"#pcCard"}'
  BOXA='{"flow":"section.flow","key":"section.card:has(#keyInput)","car":"section.card:has(#carList)","tf":"section.card:has(#tfActive)","log":"section.log-card","safe":"section.card:has-text(\"안전 수칙\")","guide":".top-meta a","nets":".nets"}'
  ui B '[["sleep",1500],["boxes",'"$BOXB"',"'$F'/b-top.json"],["clip","header.top","'$F'/b-top.png","#pcCard",true]]'
  ui A '[["sleep",1500],["boxes",'"$BOXA"',"'$F'/a-top.json"],["clip","header.top","'$F'/a-top.png",".nets",true]]'
fi
