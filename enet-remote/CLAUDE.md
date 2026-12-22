# CLAUDE.md — ENET 원격 브리지 (enet-remote/)

이 폴더는 저장소의 웰카오디오 매출/지출 앱(루트)과 **무관한 별개 프로젝트**입니다. 루트 `CLAUDE.md`의 브랜치·데모 규칙은
매출/지출 앱 이야기이고, 이 프로젝트는 아래 내용을 따릅니다. 기능·규칙·결정이 바뀌면 이 문서도 같은 커밋에서 갱신하세요.

## 한 줄 요약

E-SYS가 없는 차량 옆 PC(A)와 E-SYS가 있는 PC(B)를 잇는 Windows 프로그램(Go). A는 ENET으로 연결된 BMW를 찾아 B에
암호화 연결로 이어 주고, B는 `127.0.0.1:6801`에 입구를 열어 E-SYS가 'Connection via gateway URL'
(`tcp://127.0.0.1:6801`)로 원격 차량과 통신하게 합니다. ToDesk·AnyDesk는 화면만 전달하므로 이 통로가 따로 필요합니다.
배포물은 NSIS 설치 프로그램 2개(A·B) + zip(설치 없는 실행 파일, 연습용 가상 차량, 안내서)입니다.
설치하면 바탕 화면에 실행 아이콘이 생깁니다(A 'ENET 원격 브리지 A (차량측)' 파란 자동차, B 'ENET 원격 브리지 B (E-SYS측)' 초록 노트북).
설치 없이 쓰는 실행 파일도 첫 실행 때 같은 아이콘을 만듭니다. 설치·사용 매뉴얼은 `docs/guide.html` 한 파일(프로그램의 '사용 안내'·설치 폴더·zip·
아티팩트)과 그것으로 만든 PDF(zip·dist)입니다.

## 브랜치

- 개발 브랜치: `claude/peaceful-galileo-7y3v9w` (2026-12-21 세션이 매출/지출 앱 브랜치 위에서 만듦, PR 없음).
- 루트 앱의 작업 브랜치 `claude/welkaudio-income-expense-system-fw15tm`에는 이 폴더가 없습니다. 합칠지는 사용자에게 물어보세요.

## 개발 환경

```bash
export GOTOOLCHAIN=local                       # 컨테이너의 Go 1.24.7 그대로 사용
go vet ./... && GOOS=windows GOARCH=amd64 go vet ./...
go test -race -count=1 ./...                   # 36개: link 20(종단·규칙) + app 5 + proto 6 + logx 3 + sys 1 + docs 1(매뉴얼 그림 최신)
go install github.com/tc-hib/go-winres@latest  # build.sh에 필요
./build.sh                                     # dist/ 에 설치 파일·zip·매뉴얼 PDF (시험도 먼저 돌림)
```

- `golang.org/x/sys`는 **v0.36.0에 고정**: 최신(v0.51)은 go 1.26을 요구해 Go 1.24로 빌드가 안 됩니다. `go get -u` 하지 마세요.
- `go.mod`에 x/sys가 빠지면 리눅스 빌드는 되지만 `GOOS=windows`에서만 깨집니다(Windows 파일만 씀). 늘 양쪽 vet을 돌리세요.
- `cmd/*/rsrc_windows_amd64.syso`는 build.sh가 만드는 생성물(git 제외)입니다. 없으면 아이콘·버전 정보 없는 exe가 됩니다.
- 아이콘·설치 그림은 저장소의 `build/icons/*.ico`, `build/installer/*.bmp`를 씁니다. 다시 그리려면
  `build/icons/render_icons.js` → `go run ./tools/mkico`, `build/installer/render_art.js` → Pillow로 BMP(각 파일 머리말 참고).

## 시험 방법

1. **Go 시험**: 위 `go test`. `internal/link/e2e_test.go`·`multi_test.go`가 가상 차량 + B + A를 루프백(127.0.0.31~50)에 띄워 VIN 읽기,
   300KB 왕복, UDP 식별, 응답 확인, 허용 안 된 포트 거절, 재연결, 두 번째 A의 넘겨받기·되찾기(서로 끊지 않음), E-SYS 통신 중
   다른 A 거절, 틀린 키·틀린 인증서(주소 하나만 다른 B면 계속 시도), 주소 없음 뒤 '연결', 빈 연결 40개 속 연결, 차량 상태 순서,
   UDP 차량 바뀜, 깨진·못 읽는 설정, 포트 바꾸기 실패, 긴 제어 줄, 직접 입력한 주소의 차량이 다른 주소로 답할 때를 봅니다.
   새 차량 IP는 127.0.0.51부터 쓰세요(31~50은 사용 중, 겹치면 포트 충돌).
   `logx` 시험은 멈춘 콘솔(빠른 편집)에서도 기록이 막히지 않는지 봅니다.
2. **실제 브로드캐스트**: 차량을 별도 netns에 두면 A가 ENET처럼 169.254 대역 방송으로 찾습니다.
   ```bash
   ip netns add enrcar
   ip link add enet0 type veth peer name carif && ip link set carif netns enrcar
   ip addr add 169.254.10.20/16 dev enet0 && ip link set enet0 up
   ip netns exec enrcar sh -c 'ip addr add 169.254.77.1/16 dev carif; ip link set carif up; ip link set lo up'
   ip netns exec enrcar /tmp/fakecar -ip 0.0.0.0 -vin WBAFAKEVIN0000001 &
   ENR_BROADCAST_TEST=1 go test -run Broadcast ./internal/proto   # 루트 공간의 6811이 비어 있어야 함(B를 끄고)
   ```
3. **화면 시험**: B·A를 `--no-browser --config-dir <임시>`로 띄우고 `EXPECT_VIN=... NODE_PATH=$(npm root -g) node tests/ui_test.js`
   (17단계, JS 콘솔 오류 0건, `SHOT_DIR`로 캡처). 같은 네트워크 공간에 가상 차량을 `0.0.0.0`으로 띄우면 B의 6801과 겹칩니다.
4. **Windows 실행 파일(Wine)**: 컨테이너의 Wine 9은 그냥은 안 뜹니다. 아래를 지키면 설치 프로그램과 exe가 동작합니다.
   - `mkdir -p /run/user/0 && chmod 700 /run/user/0` — 없으면 wineserver가 `free(): invalid pointer`로 죽음(데비안 패치 버그).
   - `WINEPREFIX=<스크래치>/wine64 WINEARCH=win64 XDG_RUNTIME_DIR=/run/user/0 LANG=C.UTF-8 /usr/lib/wine/wine64 …`
     (`ko_KR.UTF-8` 로캘이 없어 그걸 쓰면 한글 파일명 쓰기가 실패). wine32가 없으니 64비트 프로그램만.
   - Wine에서는 `GetAdaptersAddresses`가 '지원 안 됨'이라 네트워크 목록이 비어, A는 0.0.0.0 브로드캐스트 예비 경로로,
     B는 경로 조회(`routeIPs`) 예비 경로로 동작합니다(실제 Windows에서는 목록을 씀).
   - wineserver가 출력 파이프를 붙잡아 `| tail`이 끝나지 않습니다. 출력은 파일로 받으세요.
   - 설치 화면 캡처: `Xvfb :77` + `xdotool`(apt로 설치) + `import -window root`. 그냥 두면 대화상자 한글이 네모로 보입니다.
     한글을 보려면 `reg add 'HKCU\Software\Wine\Fonts\Replacements' /v 굴림 /d "WenQuanYi Zen Hei"`(NSIS 한국어 글꼴이 굴림)와
     `HKLM\…\FontLink\SystemLink`의 Tahoma·MS Shell Dlg 등에 `wqy-zenhei.ttc,WenQuanYi Zen Hei`(REG_MULTI_SZ)를 넣습니다.
     2026-12-22부터는 `fonts-nanum`을 설치하고 대체 글꼴을 NanumGothic으로 바꿔(`tests/twopc/setup.sh`) 설치 화면 글자가 제대로
     보입니다(매뉴얼 그림에 씀). WenQuanYi만 쓰면 9pt 안팎의 작은 글자가 깨져 보이고('바탕'이 '니탕'처럼), 콘솔 창의 한글은
     나눔으로도 글자가 겹쳐 보이므로 그런 캡처는 사용자에게 보내지 마세요.
   - **Wine은 소켓을 wineserver가 만듭니다.** 네트워크 공간을 나눠 시험할 때는 그 PC의 첫 Wine 명령부터 그 공간 안에서 실행하고,
     바깥에서 띄운 wineserver가 남아 있지 않게 하세요(남아 있으면 통신이 바깥 공간으로 샘).
   - Wine은 특정 주소에 묶은 UDP 소켓을 모든 주소로 묶어, 127.0.0.2의 연습용 가상 차량이 다른 주소(127.0.0.1 등)에서 답합니다.
     실제 Windows와는 무관하지만 일부 어댑터도 비슷할 수 있어 A가 감싸 둡니다(아래 '설계 결정'). `taskkill /IM`은 `/F` 없이는 콘솔 프로그램을 못 끕니다.
   - 바탕 화면 아이콘 보기: `wine explorer /desktop=shell,1280x800` — 가상 바탕 화면에 모든 사용자·현재 사용자 바탕 화면의
     바로 가기가 아이콘으로 나오고, `xdotool mousemove X Y click --repeat 2 --delay 120 1`로 두 번 눌러 실행할 수 있습니다.
     실행된 콘솔 창이 화면을 덮으므로 다음 아이콘을 누르기 전에 그 창의 최소화 단추를 누르세요.
     B 콘솔 창이 앞에 있으면 키가 그쪽으로 가므로 `xdotool windowactivate --sync <설치 창>` 뒤에 키를 보내세요.
   - Wine의 `find`는 `/I`를 모르고(종료 코드 2), bash에서 넘긴 따옴표는 `\"`로 바뀌어 명령줄 시험이 틀어집니다. 설치 프로그램의
     명령줄은 작은 NSIS 시험 스크립트로 확인하세요(`setup.nsi`의 `StopRunning` 머리말 참고).
   - 2026-12-21: 설치(화면·`/S`) → 설치된 A·B로 화면 시험 17단계 통과 → `uninstall.exe /S`로 파일·바로 가기·레지스트리·자동 실행 삭제 확인.
     프로그램이 켜진 채 설치하면 확인 창이 뜨고 '취소'면 멈춤(B는 그대로), `/S` 설치·제거는 '확인'으로 보고 끝낸 뒤 계속하는 것도 확인.
     1.0.1: 화면·`/S` 설치 모두 모든 사용자 바탕 화면에 A·B 아이콘 생성 → 가상 바탕 화면에서 두 번 눌러 A·B 실행(화면 응답 200) →
     켜진 B의 아이콘을 다시 누르면 '이미 실행 중' 안내 후 2초 뒤 끝남(B는 하나) → 제거하면 아이콘·시작 메뉴·폴더 삭제 확인.
5. **PC 두 대 모의 시험**(`tests/twopc/README.md`): 네트워크 공간 4개(차량·A·공유기·B), PC마다 컴퓨터 이름·Wine 접두사·가상 화면,
   공유기의 주소 변환과 지연(`tools/delayrelay`, 커널에 netem 없음)·손실(iptables statistic)·끊김으로 실제 배포 파일을 시험합니다.
   E-SYS 대신 `tools/esyssim`(B 안에서 127.0.0.1:6801로 VIN 읽기·큰 자료 왕복·연결 유지). 2026-12-22 1.1.0으로 11가지 시나리오 통과
   (설치, 처음 연결 1.2초, 정상 VIN 30/30 평균 54ms, 나쁜 인터넷 30/30 평균 352ms, 30초 끊김 → 13초 뒤 감지·복구 1초 안, B 꺼짐 → 1~4초 안 재연결,
   A 재실행, 새 키, 연습용 가상 차량, 업데이트 설치, 제거). 결과 표는 매뉴얼 '부록 B'. 이때 고친 것 4가지: B 꺼짐 때 영어 오류 → 안내 문장,
   직접 입력한 주소의 차량이 다른 주소로 답하면 B에 'VIN 없음'(위 Wine UDP), '차량 응답 확인' 결과 주소도 같게, 연습 끝내는 순서 안내. 스크립트는 같은 날 새 작업 폴더에서
   준비 → 조용히 설치 → 아이콘으로 실행 → 키 연결 → VIN 10/10까지 다시 돌려 확인했습니다.

## 구조와 코드 규칙

- 파일 역할과 통신 규약은 `README.md`. UI 문구·주석은 한국어, 사용자에게 보이는 오류는 할 일을 알려 주는 문장으로.
- 화면(`internal/ui/web`)은 바닐라 JS, 외부 라이브러리·CDN 없음. CSP `script-src 'self'`라 인라인 스크립트 금지.
  상대 PC·차량에서 온 값은 `textContent`로만 넣습니다. API는 실행마다 새 토큰(`X-ENR-Token`) + Host 확인 + JSON POST.
  안내서(`/guide`)만 인라인 스타일을 허용하는 따로 된 CSP를 씁니다(파일로 열어도 보이게).
- 화면 상태는 1초마다 `/api/status`를 다시 그리는 방식. 동작은 `/api/do` `{action, …}` (A: `set_key`, `set_override`, `set_car_ip`,
  `select_car`, `connect`, `disconnect`, `rescan` / B: `regen_key`, `set_port`, `set_extra`, `set_esys_port`, `check_car` / 공통: `firewall`, `autostart`,
  `desktop_icon`). 요청 모양은 `{"action": …, "args": {…}}`.
- 설정: `%APPDATA%\ENETRemote`(`ENR_CONFIG_DIR`·`--config-dir`로 바꿈) — `a.json`, `b.json`, `b_identity.pem`, `desktop_icon_a.txt`·`_b.txt`(아이콘 표시 파일).
- **매뉴얼**(`docs/guide.html`): 그림은 `<img data-img="이름" src="data:…">`로 넣고 원본은 `docs/img/이름.webp`입니다. 그림을 바꾸면
  `python3 tools/manual/inline.py`(안 쓰는 그림도 알려 줌), `go test ./docs`가 둘이 같은지 봅니다. 그림은 모의 시험 캡처를
  `tools/manual/make_images.py`로 줄이고 주황 번호 표시(가·나·다…)를 그린 것(표 설명과 짝). 인쇄용 CSS(@page 여백 상자의 머리글·쪽 번호,
  첫 쪽 여백 0의 표지, 장마다 새 쪽)가 들어 있고, `tools/manual/make_pdf.js`가 두 번 찍어 목차 쪽 번호를 채웁니다. 내용을 바꾸면
  400px 폭 넘침·다크 모드·PDF 쪽 넘김(한 줄만 남는 쪽)을 확인하세요. 한국어 줄바꿈은 `word-break: keep-all`(띄어쓰기에서).
- Windows 연동 이름: 자동 실행 HKCU Run 값 `ENETRemoteBridge-B`(`"<exe>" --background`), 방화벽 규칙 `ENET Remote Bridge (A)`/`(B)`,
  제거 정보 `HKLM\…\Uninstall\ENETRemoteBridge-A|B`, 바탕 화면·시작 메뉴 아이콘 `ENET 원격 브리지 A (차량측).lnk`·`B (E-SYS측).lnk`. 설치 프로그램과 프로그램이 같은 이름을 쓰므로 바꿀 때 양쪽을 함께.
- 버전: `VERSION` 파일 → build.sh가 `-X enetremote/internal/app.Version=`과 설치 프로그램·리소스에 넣음.
- 기록(`logx`)은 화면용 목록에는 바로 넣고 콘솔은 따로 도는 고루틴이 씁니다(대기열 512줄, 넘치면 콘솔 줄만 생략하고 그 자리에
  안내). Windows 콘솔은 '빠른 편집' 선택 상태가 되면 출력이 멈추기 때문이며, 시작할 때 빠른 편집도 끕니다(`sys.DisableQuickEdit`).
- 설정·인증서 파일: 없으면 새로 만들고, 못 읽으면(백신 등) 오류로 멈추며(덮어쓰면 연결 키가 바뀜), 깨졌으면 `.bad`로 옮기고 새로 만들며 경고.
  설정 변경은 저장에 성공했을 때만 반영(`updateCfgLocked`), 포트 변경은 새 포트를 먼저 열어 본 뒤 바꿉니다.

## 설계 결정 (이유)

- **A가 B로 접속**: B(E-SYS PC)는 사무실·집에 켜 두는 PC라 주소가 고정되기 쉽고(Tailscale·포트포워딩), A는 현장마다 네트워크가 바뀜.
- **TLS + 인증서 고정 + 키 증명**: 연결 키에 B 인증서 지문(SPKI SHA-256 앞 16바이트)과 비밀값(16바이트)을 넣음. A는 지문으로 B를 확인하고,
  비밀값은 TLS exporter에 묶은 HMAC으로만 증명(재전송 불가). 비밀값이 128비트라 IP 차단은 두지 않음(같은 공유기·통신사 주소의
  진짜 A까지 막히므로) — 틀린 키는 기록만(30초에 한 번). 인증 전 연결은 6초 제한, 동시 32개·주소당 8개(자리가 없으면 5초 기다림).
- **차량 보호**: 게이트웨이는 진단 연결을 하나만 받으므로 A는 스스로 TCP로 차량을 두드리지 않음(UDP 식별만, E-SYS 통신 중에는 멈춤).
  A는 고른 차량 IP의 6801·6811·13400·3496(TCP), 6811·13400(UDP)로만 중계(그 밖은 거절, 시험 있음).
- **A가 여러 대일 때(B의 `admitLocked`)**: A마다 기기 번호(a.json `device_id`). 같은 A의 재연결은 늘 받아 옛 연결을 닫음(끊긴 줄 모르는
  옛 연결 때문에 재접속이 막히지 않게). 다른 A는 ① 지금 A를 거쳐 E-SYS가 통신 중이면 거절(busy, 코딩 중 끊김 방지) ② 아니면 받고
  옛 A에 bye(replaced)를 보내 옛 A가 자동 연결을 끄고 멈춤 ③ 자리를 넘긴 A의 '자동' 재연결은 24시간 동안 거절(사용자가 '연결'을
  누르면 받음). 판단은 A가 제어 통로를 연 뒤 B가 `ok`/`bye`로 답하는 한 곳에서만 합니다.
- **A의 연결 멈춤 기준**: 키 틀림·버전 다름(진짜 B의 답)과 bye는 곧바로 멈추고 자동 연결을 끔. 인증서 지문 다름은 모든 주소가 그럴 때만
  멈춤(다른 주소가 시간 초과면 계속 시도 — 집·매장의 같은 사설 주소에 다른 B가 있을 수 있음).
- **콘솔 프로그램 + 브라우저 화면**: GUI 라이브러리 없이 한 파일로 배포. 창을 닫으면 끝(사용자가 이해하기 쉬움). 자동 실행 때만 최소화.
- **설치 프로그램은 관리자 권한**(Program Files·방화벽 규칙). 마침 화면의 '지금 실행'은 `explorer.exe`를 거쳐 보통 권한으로 실행.
  설치되는 안내서 파일 이름은 영문(`ENETRemote-Guide.html`), 바로 가기 이름은 한글.
- **바탕 화면 실행 아이콘은 필수 항목**(고를 수 없음, 2026-12-21 사용자 요청 "설치 후 A와 B에 각각 실행 아이콘이 바탕화면에 생성되게").
  모든 사용자 바탕 화면(`C:\Users\Public\Desktop`)에 만듭니다: 표준 사용자 PC에서 다른 관리자 계정으로 권한을 올려 설치해도
  실제 사용자의 바탕 화면에 보이게 하려는 것. 마침 화면 글은 확인란 때문에 칸이 좁아 `MUI_FINISHPAGE_TEXT_LARGE`로 넓혔습니다.
- **네트워크 목록 실패 대비**: A는 0.0.0.0 소켓으로 169.254.255.255·255.255.255.255 방송, B는 UDP '연결'만 해서(전송 없음)
  100.100.100.100(Tailscale)·26.0.0.1(Radmin)·8.8.8.8 방향의 자기 주소를 연결 키에 넣음.
- **연습용 가상 차량**은 zip에만 넣음(설치 프로그램에는 없음). 기본 주소 127.0.0.2라 같은 PC의 B(127.0.0.1:6801)와 겹치지 않음.
- **설치 없이 쓸 때의 바탕 화면 아이콘**(2026-12-22 "실행 파일 설치하면 아이콘이 생기도록"): 실행 파일이 처음 실행될 때 바탕 화면(내 것·모든 사용자)에
  같은 이름의 아이콘이 없으면 내 바탕 화면에 만들고 표시 파일을 남깁니다. 표시 파일이 있으면 다시 만들지 않습니다(사용자가 지운 아이콘을
  되살리지 않게, 다시 만들기는 '이 PC 설정 → 아이콘 만들기'). 압축 파일 안에서 바로 실행(임시 폴더)하면 만들지 않고 안내만 합니다.
  설치 프로그램은 모든 사용자 바탕 화면에 만들기 전에 내 바탕 화면의 같은 이름 아이콘을 지워(설치 없이 쓰던 아이콘이 둘로 보이지 않게)
  표시 파일도 남기고, 제거할 때 둘 다 지웁니다.
- **직접 입력한 차량 주소로 물었는데 답이 하나뿐이고 다른 주소에서 왔으면** 그 차량을 입력한 주소의 차량으로 봅니다(`probe`·`answerCheck`).
  E-SYS 연결은 어차피 입력한 주소로 하므로, 그러지 않으면 A 화면엔 답한 주소가, B엔 'VIN 없음'이 보였습니다(Wine 모의 시험에서 발견).

## 매뉴얼 아티팩트

- 「ENET 원격 브리지 매뉴얼」 https://claude.ai/artifact/LY3vqQ2Z6wHTMrgscKojUD (slug `9e337ef7-8b8c-4466-9f7c-e97e58ef9442`).
  2026-12-21 「ENET 원격 브리지 사용 안내」로 만들고 2026-12-22 매뉴얼로 바꾸며 이름도 바꿈(`publish_files`의 `title`). 비공개(사용자 본인만 열람,
  공유는 사용자가 페이지의 공유 메뉴에서).
- `docs/guide.html`을 그대로 올린 파일 하나(`index.html`)입니다. 프로그램 안의 `/guide`, 설치되는 `ENETRemote-Guide.html`과 같은 파일이라
  안내서를 고치면 아티팩트도 같이 갱신하세요: `get_artifact`로 지금 version을 확인 → `publish_files`에 slug·base_version과
  `{"as": "index.html", "path": "<저장소>/enet-remote/docs/guide.html"}`. 머리의 `<meta name="claude:search">`는 아티팩트 검색용
  설명(프로그램 동작과 무관)이니 내용이 크게 바뀌면 같이 고치세요.

## 작업 이력 (사용자 요청 → 결과)

| 날짜 | 내용 |
|---|---|
| 2026-12-21 | "원격으로 E-SYS를 사용할 수 있는 프로그램 — A(E-SYS 없음, ENET으로 차량 연결)와 B(E-SYS 있음)를 ToDesk·AnyDesk로 잇고, A에 설치할 프로그램과 B에 설치할 프로그램을 만들어 줘" → ToDesk·AnyDesk는 화면만 전달하므로 A↔B 진단 통로 프로그램으로 해석. A(차량 자동 찾기·중계)·B(E-SYS 입구·연결 키) 프로그램, 브라우저 화면, NSIS 설치 프로그램 2개, zip(설치 없는 실행 파일·연습용 가상 차량), 한국어 안내서. 가상 차량 종단 시험·화면 시험·Wine 설치 시험 통과. 실제 차량·E-SYS로는 시험하지 못함 |
| 2026-12-21 | 같은 요청에 "설치 후 A와 B에 각각 실행 아이콘이 바탕화면에 생성되게 만들어줘"를 더함 → 바탕 화면 아이콘을 선택 항목에서 필수 항목으로(모든 사용자 바탕 화면), 아이콘 설명·시작 위치·아이콘 새로 고침, 마침 화면 글 칸 넓힘, 안내서·README 갱신, 버전 1.0.1. Wine 가상 바탕 화면에서 아이콘 생성·두 번 눌러 실행·제거 시 삭제 확인 |
| 2026-12-22 | "설치, 사용 가이드 매뉴얼처럼 만들어 주고, 윈도우 PC 간 테스트를 어떻게 통과했는지 결과 알려 줘. 실행 파일 설치하면 아이콘이 생기도록 해 줘" → (1) 아이콘: 설치 없이 쓰는 실행 파일도 첫 실행 때 바탕 화면 아이콘을 만들고(표시 파일로 한 번만), 화면 '이 PC 설정'에 아이콘 상태·'아이콘 만들기'. (2) PC 두 대 모의 시험(네트워크 공간 + PC마다 Wine, 지연·손실·끊김)으로 실제 배포 파일 11가지 시나리오 통과, 그 과정에서 4가지 고침(B 꺼짐 안내 문장, 직접 입력 주소 차량의 VIN·응답 확인 주소, 연습 끝내는 순서). 실제 Windows PC 두 대로는 시험하지 못했다고 그대로 알림. (3) 매뉴얼: 표지·목차·15장·부록 3개(처음 점검표, 시험 결과, 용어), 모의 시험 화면 그림 21개(번호 표시), PDF 30쪽. 아티팩트 이름을 「ENET 원격 브리지 매뉴얼」로. 버전 1.1.0 |

## 사용자와 소통

- 한국어, 기술 용어는 풀어서. 결과는 바로 써 볼 수 있는 파일과 화면 캡처를 함께 주는 방식이 잘 받아들여짐(루트 문서와 같음).

## 알려진 공백과 고도화 후보 (착수 전 사용자 확인)

1. **실제 Windows PC 두 대, 실제 BMW·E-SYS로 시험하지 못했습니다.** HSFZ 규격(EdiabasLib 구현과 대조), 가상 차량, 리눅스 안의 모의 PC 두 대(Wine)로만
   확인했습니다. 실제 PC에서의 첫 점검은 매뉴얼 '부록 A'(12줄 점검표)로 안내했습니다. 첫 사용 때
   '차량 응답 확인' → E-SYS 연결 → 읽기(FA·SVT)까지만 해 보고, 코딩은 그다음에 하도록 안내하세요. 문제가 나면 A·B 화면의 '기록'을 받으세요.
2. 코드 서명 인증서가 없어 SmartScreen 경고가 뜨고, 백신이 오탐할 수 있습니다(서명하려면 인증서 구매 필요).
3. AnyDesk TCP 터널 방법은 문서로만 안내했고 시험하지 않았습니다. Tailscale이 중계(DERP)로 붙으면 지연이 커질 수 있습니다.
4. DoIP(13400)·TLS(3496) 포트도 같은 방식으로 중계하지만 그 경로로 E-SYS를 연결해 본 적은 없습니다.
5. 한 B에는 A 하나만(위 '여러 대일 때' 규칙), 한 번에 차량 하나만 중계합니다.
6. 자동 업데이트·트레이 아이콘·ARM64 빌드는 없습니다. A·B 연결 키 형식 버전은 `ENR1`(다른 버전끼리는 연결 거부, 안내 문구 있음).
7. 로그는 화면·콘솔에만 있고 파일로 남기지 않습니다(문제 보고용 '기록 저장'이 필요하면 추가 후보).
8. 2026-12-21 독립 검토에서 남긴 것(확인·결정 필요):
   - Windows 11 기본 터미널(Windows Terminal)에서 `--background`의 창 최소화가 안 될 수 있음(실기 미확인, 보기만의 문제).
     안 되면 Run 값을 `conhost.exe "<exe>" --background`로 바꾸는 방법을 시험해 볼 것.
   - 다른 관리자 계정으로 권한을 올려 설치하면(표준 사용자 PC) 자동 실행·설정 삭제가 그 관리자 계정 기준이 됨(B 화면에서 자동 실행을 켜면 됨).
   - 방화벽 규칙 경로 대조는 경로가 영문일 때만(netsh 출력이 언어별 코드 페이지라). 한글 경로는 이름만 확인합니다.
   - 한쪽이 끊으면 반대 방향의 남은 바이트를 기다리지 않고 닫습니다(HSFZ에는 문제없음).
9. 매뉴얼 그림은 Wine 모의 시험에서 찍어 실제 Windows와 창 테두리·글꼴이 다르고, 그림의 VIN·PC 이름·주소는 시험용입니다(매뉴얼에 안내).
   실제 PC로 시험하면 그 화면으로 바꾸는 것이 좋습니다. PDF는 node + Playwright·pypdf가 있어야 만들어집니다(없으면 build.sh가 건너뜀).
