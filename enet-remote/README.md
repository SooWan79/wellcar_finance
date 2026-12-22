# ENET 원격 브리지 (ENET Remote Bridge)

E-SYS가 **없는** 차량 옆 PC(A)와 E-SYS가 **있는** PC(B)를 이어, B의 E-SYS로 A에 ENET 케이블로 연결된 BMW를
코딩하게 해 주는 Windows 프로그램입니다. ToDesk·AnyDesk는 B의 화면만 전달하므로, 차량 진단 통신(HSFZ/DoIP)은
이 프로그램이 A↔B 사이의 암호화된 연결로 따로 옮깁니다.

```
 BMW 차량 ──ENET 케이블── A PC [차량측 A] ══ TLS 1.3 (TCP 26801) ══ B PC [E-SYS측 B] ── E-SYS
                          차량 자동 찾기                              127.0.0.1:6801 입구
                          (UDP 6811·13400 식별)                       (E-SYS: Connection via gateway URL)
                 ToDesk·AnyDesk ······· B의 화면·마우스·키보드만 ·······
```

- 설치·사용 매뉴얼: [`docs/guide.html`](docs/guide.html) (프로그램 화면의 '사용 안내', 설치 폴더·zip의 `ENETRemote-Guide.html`과 같은 문서,
  인쇄용 PDF는 `build.sh`가 같은 파일로 만듦). 실제 PC 두 대로 처음 점검하는 표는 매뉴얼 '부록 A', 시험 결과는 '부록 B'.
- 인수인계(설계 결정·시험 방법·알려진 한계): [`CLAUDE.md`](CLAUDE.md)

## 배포 파일 만들기

```bash
go install github.com/tc-hib/go-winres@latest   # 아이콘·버전 정보 도구(한 번)
sudo apt install nsis zip                        # makensis 3.x
./build.sh
```

`dist/`에 다음이 생깁니다.

| 파일 | 내용 |
|---|---|
| `ENETRemote-A-Setup.exe` | 차량 옆 PC(A)용 설치 프로그램 |
| `ENETRemote-B-Setup.exe` | E-SYS PC(B)용 설치 프로그램 (Windows 시작 시 자동 실행 선택 가능) |
| `ENETRemote-<버전>.zip` | 위 두 설치 파일 + `portable\A`·`portable\B`(설치 없이 실행) + `practice\ENETRemote-PracticeCar.exe`(연습용 가상 차량) + 매뉴얼(HTML·PDF) |
| `ENETRemote-Manual-<버전>.pdf` | 설치·사용 매뉴얼 PDF(A4). node + Playwright, python3 pypdf가 있을 때만 만들고, 없으면 건너뜀 |
| `SHA256SUMS.txt` | 파일 확인용 해시 |

설치 프로그램은 NSIS(64비트, 한국어)이며 프로그램 파일·바탕 화면 실행 아이콘(항상, 모든 사용자 바탕 화면)·시작 메뉴·
Windows 방화벽 허용 규칙·제거 정보를 만듭니다. 조용히 설치는 `/S`, 제거는 `uninstall.exe /S`(설정은 남김)입니다. 코드 서명은 없습니다(SmartScreen 경고가 뜸).
설치 없이 쓰는 실행 파일도 처음 실행할 때 현재 사용자 바탕 화면에 같은 이름의 아이콘을 만듭니다(압축 파일 안에서 바로 실행하면 만들지 않음).

## 개발

- Go 1.24 이상(`GOTOOLCHAIN=local`로 개발). 외부 모듈은 `github.com/hashicorp/yamux`, `golang.org/x/sys`뿐입니다.
- 화면은 각 프로그램이 `127.0.0.1`에 띄우는 작은 웹 서버(바닐라 JS, 외부 라이브러리 없음)입니다.

```bash
go vet ./... && GOOS=windows go vet ./...
go test -race ./...                                  # 단위·종단 시험(가상 차량 + B + A를 루프백에서)
ENR_BROADCAST_TEST=1 go test -run Broadcast ./internal/proto   # 실제 브로드캐스트로 찾기(포트 6811이 비어 있어야 함)
```

화면 시험(Playwright): 가상 차량을 **별도 네트워크 공간(netns)**에 띄우고(같은 공간이면 B의 `127.0.0.1:6801` 입구와
포트가 겹침), B·A를 띄운 뒤 실행합니다. netns 만드는 명령은 `CLAUDE.md`의 '시험 방법'에 있습니다.

```bash
go build -o /tmp/fakecar ./cmd/fakecar && go build -o /tmp/a ./cmd/enetremote-a && go build -o /tmp/b ./cmd/enetremote-b
ip netns exec enrcar /tmp/fakecar -ip 0.0.0.0 -vin WBAFAKEVIN0000001 &
/tmp/b --no-browser --config-dir /tmp/rb & sleep 2
/tmp/a --no-browser --config-dir /tmp/ra &
EXPECT_VIN=WBAFAKEVIN0000001 NODE_PATH=$(npm root -g) node tests/ui_test.js   # 17단계
```

**PC 두 대 모의 시험**: 네트워크 공간 4개(차량·A·공유기·B)와 PC마다 따로 된 Wine으로 실제 설치 프로그램·exe를 돌리고,
공유기에서 지연·손실·끊김을 만듭니다. 순서와 시나리오는 [`tests/twopc/README.md`](tests/twopc/README.md).

**매뉴얼 그림·PDF**: 모의 시험 캡처(`tests/twopc/figs.sh`) → `tools/manual/make_images.py`(번호 표시, `docs/img/*.webp`)
→ `tools/manual/inline.py`(guide.html 안의 `data-img` 그림을 data URI로 바꿔 넣음) → `go test ./docs`(그림이 최신인지 확인)
→ `node tools/manual/make_pdf.js <출력.pdf>`(목차 쪽 번호를 채우는 두 번 찍기, `build.sh`가 부름).

### 폴더 구조

| 경로 | 역할 |
|---|---|
| `cmd/enetremote-a`, `cmd/enetremote-b` | A·B 실행 파일 진입점(`app.Main("A"/"B")`) |
| `cmd/fakecar` | 연습·시험용 가상 차량(HSFZ 식별·VIN 읽기에 답함) |
| `internal/app` | 명령줄 옵션, 한 번만 실행, 콘솔 안내, 화면↔엔진 연결(동작 `set_key`, `connect`, `check_car`, `desktop_icon` …), 첫 실행 때 바탕 화면 아이콘(`desktopicon.go`) |
| `internal/link` | 통신 엔진: `agent.go`(A), `hub.go`(B), `wire.go`(핸드셰이크·통로·중계), `key.go`(연결 키), `identity.go`(B 인증서) |
| `internal/proto` | HSFZ·DoIP 식별 요청/응답 해석, ENET 네트워크에서 차량 찾기(`Discover`) |
| `internal/ui` | 로컬 웹 서버(토큰·Host 확인·CSP)와 화면(`web/`) |
| `internal/sys` | Windows 기능: 브라우저 열기, 콘솔 제목·최소화, 자동 실행(HKCU Run), 방화벽 규칙(netsh), 바탕 화면 바로 가기(COM `IShellLinkW`) |
| `internal/fakecar`, `internal/logx` | 가상 차량, 화면·콘솔 기록 |
| `docs/guide.html` | 설치·사용 매뉴얼(실행 파일에 내장, 설치 폴더·zip에도 복사, 안내서 아티팩트와 같은 파일). 그림은 `docs/img/*.webp`를 data URI로 넣음 |
| `docs/img` | 매뉴얼 그림 원본(WebP). 고친 뒤 `python3 tools/manual/inline.py` |
| `installer/` | NSIS 스크립트, 설치 전 확인 문안, zip 안내문 |
| `build/` | 아이콘(.ico)·버전 정보(go-winres)·설치 화면 그림(.bmp)과 그 생성 스크립트 |
| `tools/mkico` | PNG 여러 장 → .ico |
| `tools/esyssim` | 시험용 'E-SYS 흉내': B의 입구에 HSFZ로 연결해 VIN 읽기·큰 자료 왕복·연결 유지(끊김 시각)를 잼 |
| `tools/delayrelay` | PC 두 대 모의 시험의 '인터넷' 지연 중계(커널에 netem이 없어서) |
| `tools/manual` | 매뉴얼 그림 만들기(`make_images.py`), 그림 넣기(`inline.py`), PDF 만들기(`make_pdf.js`·`pdf_pages.py`) |
| `tests/ui_test.js` | 화면 시험(연결 키 복사 → 연결 → E-SYS 흉내로 VIN 읽기 → 끊기·재연결 → 좁은 화면·보안 헤더) |
| `tests/twopc` | PC 두 대 모의 시험 스크립트(네트워크 공간·Wine·지연·끊김, 매뉴얼 캡처) |

### 통신 규약 요약

1. A가 B의 TCP 26801로 접속 → TLS 1.3(B는 자체 서명 인증서, A는 연결 키의 인증서 지문과 대조).
2. A가 `hello`(JSON 한 줄)로 연결 키 증명 = HMAC-SHA256(비밀값, "enet-remote auth v1" ‖ TLS exporter 32바이트) → B가 `welcome`/`denied`.
   `hello`에는 A의 기기 번호(`id`, a.json에 저장)와 사용자가 직접 누른 연결인지(`manual`)가 들어갑니다.
3. 그 위에 yamux. A가 먼저 제어 통로(`{"t":"ctl"}`)를 열면 B가 이 A를 받을지 정해 `{"t":"ok"}` 또는
   `{"t":"bye","code":"busy|replaced","msg":…}`로 답합니다. 같은 A의 재연결은 늘 받고, 다른 A는 지금 A를 거쳐
   E-SYS가 통신 중이면 `busy`, 다른 A에게 자리를 넘긴 A의 자동 재연결(24시간 안)은 `replaced`로 거절합니다.
   다른 A로 바꿀 때는 이전 A에 `bye`(replaced)를 보내 자동 재연결을 멈추게 합니다(두 A가 서로 끊지 않게).
   그 뒤 제어 통로로 차량 정보·응답 확인을 주고받고, B는 E-SYS 연결마다 통로를 열어 `{"t":"tcp","port":6801}`
   → A가 차량에 연결하고 `{"ok":true}` 뒤 그대로 중계합니다. UDP는 `{"t":"udp"}` 통로에 [길이 2바이트][내용] 틀로 담고,
   차량 주소가 바뀌면 A가 통로를 닫아 B가 새로 엽니다.
4. 연결 키 `ENR1-…`: base32(버전 1 + 비밀값 16 + 인증서 지문 16 + 포트 2 + 주소 목록 + 확인값 2).
