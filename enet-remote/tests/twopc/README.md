# PC 두 대 모의 시험 (tests/twopc)

실제 Windows PC 두 대가 없을 때, 리눅스 한 대 안에 **네트워크가 완전히 나뉜 'PC' 두 대**를 만들고 각각 Wine으로
**실제 배포 파일**(설치 프로그램·exe)을 돌려 A↔B 원격 연결을 시험합니다. 2026-12-22에 1.1.0을 이 방법으로 시험했고
(결과는 매뉴얼 '부록 B'), 매뉴얼 그림도 여기서 찍었습니다. **실제 Windows·실제 차량·실제 E-SYS 시험을 대신하지는 못합니다.**

```
 car ──(ENET 직결)── pcA 'SHOP-LAPTOP' ──(매장 Wi-Fi)── rtr(공유기·인터넷) ──── pcB 'OFFICE-ESYS'
 169.254.77.1        enet0 169.254.10.20                  NAT, 지연·손실·끊김      eth0 203.0.113.20
 가상 차량(fakecar)   wlan0 192.168.0.20 → 192.168.0.1     203.0.113.1              B 설치, esyssim(E-SYS 흉내)
```

- 네트워크 공간(netns) 4개: `car`·`pcA`·`rtr`·`pcB`. PC마다 컴퓨터 이름(UTS 공간)·Wine 접두사·가상 화면(Xvfb :81/:82)이 따로입니다.
  가상 차량은 A의 ENET 쪽에만 있어 B에서는 보이지 않고, B에는 A가 공유기 주소(203.0.113.1)로 보입니다.
- 이 컨테이너 커널에는 `netem`이 없어, 공유기가 A→B(TCP 26801)를 `tools/delayrelay`(지연 중계)로 돌려 지연을 만듭니다.
  손실은 iptables `statistic`으로 A↔공유기 구간 패킷을 실제로 버리고(TCP 재전송이 일어남), 끊김은 모두 버립니다.

## 필요한 것

root, iproute2·iptables, Wine 9(`/usr/lib/wine/wine64`), `Xvfb`·`xdotool`·ImageMagick(`import`), `fonts-nanum`(한글),
Go, node + Playwright(화면 조작·캡처). 먼저 `./build.sh`로 `dist/`를 만들어 둡니다. 작업 폴더는 `ENR_SIM_DIR`(기본 `/tmp/enr-twopc`).

## 순서

```bash
cd enet-remote && source tests/twopc/lib.sh        # T·W·DIST·LNKA·LNKB, ptok·pstatus·pdo·waitui 함수
tests/twopc/setup.sh                                # 도구 빌드, Xvfb, Wine 접두사 2개, 글꼴
tests/twopc/net.sh up                               # 네트워크 공간·공유기·지연 중계(기본 한 방향 25ms)
nohup ip netns exec car $T/bin/fakecar -ip 0.0.0.0 -vin WBAFAKEVIN0000001 > $T/car.log 2>&1 & echo $! > $T/car.pid
tests/twopc/pc.sh B $W "Z:$DIST/ENETRemote-B-Setup.exe" /S    # 설치 화면을 보려면 /S 없이 + xdotool·snapwin
tests/twopc/pc.sh A $W "Z:$DIST/ENETRemote-A-Setup.exe" /S
nohup tests/twopc/pc.sh B $W start "$LNKB" > /dev/null 2>&1 < /dev/null; waitui B   # 바탕 화면 아이콘으로 실행
nohup tests/twopc/pc.sh A $W start "$LNKA" > /dev/null 2>&1 < /dev/null; waitui A
KEY=$(pstatus B | python3 -c 'import json,sys; print(json.load(sys.stdin)["key"]["text"])')
pdo A "{\"action\":\"set_key\",\"args\":{\"key\":\"$KEY\"}}"; pdo A '{"action":"connect"}'   # /api/do {action, args}
ip netns exec pcB $T/bin/esyssim -reads 30 -echo 20 -size 4000    # B PC 안에서 E-SYS처럼 127.0.0.1:6801로
tests/twopc/stop.sh                                 # 정리(Wine 접두사는 남김)
```

## 시나리오(2026-12-22에 한 것)

| 시나리오 | 명령 |
|---|---|
| 정상 인터넷 | `esyssim -reads 30 -echo 20 -size 4000`, 연결 유지 `esyssim -hold 25s -every 500ms` |
| 나쁜 인터넷 | `net.sh delay 150 30; net.sh loss 2` 뒤 esyssim, 끝나면 `net.sh delay 25 0; net.sh loss 0` |
| 30초 끊김 | `esyssim -hold 90s -every 500ms &` + `monitor.sh 90 &` → `net.sh cut; sleep 30; net.sh restore` |
| B 꺼짐 | `pc.sh B $W taskkill /F /IM ENETRemote-B.exe` → 20초 뒤 `pc.sh B $W start "$LNKB"` (`monitor.sh`로 시각) |
| A 다시 실행 | `pc.sh A $W taskkill /F /IM ENETRemote-A.exe` → `pc.sh A $W start "$LNKA"` |
| 새 키 | `figs.sh rekey` (B 화면 '새 키 만들기' 두 번 → A 거절 안내 → 새 키 붙여 넣기) |
| 연습용 가상 차량 | `figs.sh practice` (ENET 끊기, zip의 PracticeCar 실행, 127.0.0.2 직접 입력, 응답 확인, 끝내기 순서) |
| 업데이트 설치 | `figs.sh upgrade` (켜진 채 `/S` 덮어 설치) |
| 제거 | `pc.sh A $W "C:\\Program Files\\ENET Remote Bridge\\A\\uninstall.exe" /S` (B도 같음) |
| 매뉴얼 그림 | `figs.sh all` + `figs.sh tops` → `python3 tools/manual/make_images.py $T/shots $T/figs docs/img` → `python3 tools/manual/inline.py` |

화면 조작은 `ui.js`(Playwright, 그 PC의 네트워크 공간 안에서 실행): `ip netns exec pcA env NODE_PATH=$(npm root -g) node tests/twopc/ui.js A '[["wait","#stLink","연결됨"],["shot","a.png"]]'`.
바탕 화면은 `pc.sh A $W explorer /desktop=shell,1280x800`으로 띄워 `snaproot A 이름`으로 찍습니다.

## 알아 둘 것(Wine·모의 환경 탓, 실제 Windows와 무관)

- **Wine은 소켓을 wineserver가 만듭니다.** 그래서 각 PC의 Wine 명령은 늘 `pc.sh`로(그 네트워크 공간 안에서) 실행하고,
  바깥에서 띄운 wineserver가 남아 있지 않게 합니다(`setup.sh`가 끝에 끔). 남아 있으면 그 PC의 통신이 바깥 공간으로 샙니다.
- Wine의 `GetAdaptersAddresses`가 '지원 안 됨'이라 A 화면 '이 PC의 네트워크' 목록이 비고(예비 경로로 동작), `netsh advfirewall`이
  없어 방화벽 줄이 '규칙 없음'으로 보입니다. 매뉴얼 그림은 그 줄을 빼고 찍었습니다.
- Wine은 특정 주소에 묶은 UDP 소켓을 모든 주소로 묶어, 연습용 가상 차량(127.0.0.2)의 답이 다른 주소에서 옵니다. 이 일로 B에
  'VIN 없음'이 보이던 것을 고쳤습니다(`agent.go` `probe`, 시험 `TestManualCarAnswersFromOtherAddress`).
- `taskkill /IM`은 `/F` 없이는 콘솔 프로그램을 끄지 못합니다. 콘솔 창의 한글은 글자가 겹쳐 보여 캡처에 쓰지 않습니다.
- wineserver가 출력 파이프를 붙잡으므로 출력은 파일로 받고(`> 파일`), 오래 도는 프로그램은 `nohup … &`로 띄웁니다.
