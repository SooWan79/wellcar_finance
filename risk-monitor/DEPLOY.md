# 설치와 운영 안내

## 1. 어떤 방법이 맞을까

| 하려는 일 | 방법 | 준비할 것 |
|---|---|---|
| 동료나 고객에게 보여 주기 | 데모 링크, 또는 데모 파일 하나(`dist/demo/index.html`) | 없음 |
| 내 노트북에서 시연하기 | `start_demo_windows.bat` | Node.js |
| 실제 자료로 시험 운영하기 | 사내 PC나 서버에서 `start_windows.bat` 또는 Docker | ERP의 읽기 전용 계정 |
| 여러 사람이 늘 쓰기 | 리눅스 서버에 Docker와 HTTPS | 서버 1대, 도메인이나 사내 주소 |

ERP DB에 접속해야 하므로 **ERP와 같은 사내망**에 두는 것이 보통 가장 쉽고 안전합니다. 서버는 한 대만 씁니다. DB 파일 두 개로 돌기 때문에
여러 대로 늘리면 자료가 어긋납니다.

데모로 켠 서버는 비밀번호 없이 역할을 바꿀 수 있습니다. **실제 자료를 넣거나 밖에 열어 두지 마세요.** 데모 자료는 `data/demo`에 따로 쌓이므로
같은 PC에서 데모와 실제 운영을 모두 써도 섞이지 않습니다.

## 2. 설치

### 윈도 PC나 서버

1. <https://nodejs.org>에서 LTS 버전(22.18 이상)을 설치합니다.
2. 이 저장소의 `risk-monitor` 폴더를 `C:\risk-monitor` 같은 곳에 둡니다.
3. `start_windows.bat`을 두 번 누릅니다. 처음에는 필요한 구성 요소를 내려받아 1~3분 걸립니다.
4. 창에 나온 **처음 사용 설정 코드**를 브라우저 화면에 넣고 관리자 계정을 만듭니다.

다른 PC와 휴대폰에서도 쓰려면 `start_windows.bat`을 메모장으로 열어 `set HOST=0.0.0.0` 줄 앞의 `rem`을 지웁니다. 윈도 방화벽이 물으면 개인
네트워크를 허용합니다. 주소는 `http://PC주소:8080`입니다. 다만 암호화하지 않은 주소라 사내망 안에서만 쓰고, 휴대폰 카메라로 바로 찍는 기능은
HTTPS 주소에서만 됩니다(사진 고르기는 됩니다).

### Docker

```bash
cd risk-monitor
docker build -t risk-monitor .
docker run -d --name risk-monitor --restart unless-stopped -p 8080:8080 -v risk-data:/data risk-monitor
docker logs risk-monitor          # 처음 사용 설정 코드
```

### Docker와 HTTPS 주소

`compose.yaml`은 앞단에 Caddy를 두어 인증서를 저절로 받고 갱신합니다. 도메인의 A 레코드를 서버로 돌린 뒤 `.env` 파일에 두 줄을 적습니다.

```
RM_DOMAIN=risk.example.com
RM_SECRET=길고 무작위인 글자 32자 이상
```

```bash
docker compose up -d --build
docker compose logs app           # 처음 사용 설정 코드
```

`RM_SECRET`은 저장한 DB 비밀번호를 잠그는 열쇠입니다. 잃어버리거나 바꾸면 연결마다 비밀번호를 다시 넣어야 하므로 따로 보관해 주세요.

### Node.js로 바로

```bash
npm ci && npm run build && npm start
```

## 3. 처음 할 일

1. **관리자 만들기**: 서버 창의 설정 코드를 넣습니다. 비밀번호는 10자 이상입니다.
2. **법인 등록**: 최상위 회사를 먼저, 그다음 계열사와 해외법인을 넣습니다. 업종, 나라, 통화, 중요성 금액이 추천과 심각도에 쓰입니다.
3. **리스크 Pool 정하기**: 회사마다 추천을 받아 담습니다. 담은 리스크에 이어진 지표만 점검하므로, 아무것도 담지 않으면 알림이 생기지 않습니다.
4. **데이터 연결**: 연결 시험, 표 고르기, 열 잇기, 미리 보기, 수집 순서로 합니다. 수집이 끝나면 적재 점검 결과를 꼭 확인합니다.
5. **첫 점검**: 상황판이나 탐지 엔진에서 '지금 점검'을 누릅니다. 그다음부터는 날마다 정한 시각에 저절로 돕니다(기본 06:30).
6. **사용자 추가**: 역할과 볼 수 있는 법인을 정합니다.

| 역할 | 할 수 있는 일 |
|---|---|
| 시스템 관리자 | 모든 일 |
| 리스크 관리자 | 알림, 증빙, Pool, 라이브러리, 지표 기준, 점검, 수집, 법인 정보, 작업 기록, 개인정보 원문 보기 |
| 법인 담당자 | 맡은 법인의 알림, 증빙, Pool. 계좌번호와 연락처는 가려서 보입니다 |
| 감사 조회 | 보기만 합니다. 작업 기록까지 봅니다 |

## 4. ERP 연결

**읽기 전용 계정을 따로 만들어 쓰세요.** 이 시스템은 조회만 하지만, 계정에 쓰기 권한이 없으면 어떤 경우에도 원장이 바뀌지 않습니다.

```sql
-- PostgreSQL
CREATE ROLE risk_reader LOGIN PASSWORD '…';
GRANT USAGE ON SCHEMA erp TO risk_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA erp TO risk_reader;

-- SQL Server
CREATE LOGIN risk_reader WITH PASSWORD = '…';
USE ERP; CREATE USER risk_reader FOR LOGIN risk_reader; ALTER ROLE db_datareader ADD MEMBER risk_reader;

-- MySQL, MariaDB
CREATE USER 'risk_reader'@'10.0.%' IDENTIFIED BY '…'; GRANT SELECT ON erp.* TO 'risk_reader'@'10.0.%';

-- Oracle
CREATE USER risk_reader IDENTIFIED BY "…"; GRANT CREATE SESSION TO risk_reader; GRANT SELECT ON erp.ap_invoices TO risk_reader;
```

| 연결 | 확인한 범위 |
|---|---|
| PostgreSQL | 실제 서버(16)에 접속해 시험했습니다 |
| MySQL, MariaDB | MariaDB 실제 서버로 시험했습니다. MySQL 서버로는 시험하지 못했습니다 |
| SQL Server, Oracle | 드라이버를 흉내 낸 시험만 했습니다. 처음 붙일 때 연결 시험부터 해 주세요 |
| SQLite 파일 | `data/import` 폴더(또는 `RM_SQLITE_DIR`)에 넣어 둔 파일을 읽습니다 |
| CSV, 엑셀 | 파일 하나 20MB까지 올립니다 |
| REST | JSON 응답. 사내 주소를 부르려면 `RM_ALLOW_PRIVATE_REST=1`을 켭니다 |

- SAP은 S/4HANA나 ECC의 DB에 직접 붙기보다, 표를 내려받은 중간 DB나 파일을 읽는 편이 안전합니다. 사용권과 지원 조건도 SAP 담당자와 확인해 주세요.
- 증분 수집은 바뀐 행만 가져오므로 원천에서 지운 행은 알 수 없습니다. 한 달에 한 번쯤 전체 수집을 권합니다.
- 상위 법인이 볼 자료와 섞이지 않게, 한 DB에 여러 회사가 있으면 '회사 코드'를 꼭 적습니다.

## 5. Claude 연결

연결하지 않아도 모든 화면이 돕니다. 연결하면 자유로운 질문, 사진 인식, 심층 분석을 Claude가 맡습니다.

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

Docker에서는 `.env`에 `ANTHROPIC_API_KEY=…`를 적습니다. 서버를 다시 켜면 시작 문구에 연결 여부가 나옵니다.

**밖으로 나가는 것**

| 기능 | Claude에 보내는 것 |
|---|---|
| 질문하기 | 질문, 표와 열의 이름, 볼 수 있는 법인 이름, 조회 결과의 앞부분 |
| 심층 분석 | 목표, 표와 열의 이름, 단계마다 조회한 결과의 앞부분 |
| 알림 설명 | 그 알림의 근거로 남긴 값 |
| 증빙 인식 | 올린 사진이나 PDF, 메일 그 자체 |

- 계좌번호, 전화번호, 이메일은 사용자의 권한과 상관없이 가려서 보냅니다. 다만 **올린 증빙의 그림 안에 있는 번호는 가릴 수 없습니다.**
- 관리 > 설정에서 '조회한 거래 내용도 보내기'를 끄면 질문과 표 구조만 나갑니다. Claude를 아예 끄면 아무것도 나가지 않습니다. 서버에서 막으려면 `RM_CLAUDE=0`을 줍니다.
- 기본 모델은 30일 동안 자료를 보관하는 조건에서 쓸 수 있습니다. 보관하지 않는 계약(zero data retention)이라면 `RM_CLAUDE_MODEL`로 다른 모델을 정해야 합니다.
- 모델이 안전 규칙으로 답을 거절하면 다른 모델로 한 번 더 묻게 해 두었습니다.
- 회사의 정보보호 규정과 위탁 계약을 먼저 확인해 주세요.

## 6. 설정값

환경 변수로 줍니다. 모두 비워 두어도 돕니다.

| 이름 | 기본값 | 뜻 |
|---|---|---|
| `HOST`, `PORT` | `127.0.0.1`, `8080` | 열 주소. 다른 기기에서 접속하게 하려면 `0.0.0.0` |
| `RM_DATA_DIR` | `risk-monitor/data` | DB, 열쇠, 백업을 두는 폴더 |
| `RM_SECRET` | 자료 폴더의 `secret.key` | DB 비밀번호를 잠그는 열쇠(16자 이상) |
| `RM_TRUST_PROXY` | 끔 | HTTPS 프록시 뒤에 둘 때 `1`. 로그인 쿠키를 HTTPS로만 보냅니다 |
| `RM_QUERY_TIMEOUT_MS` | `10000` | 사용자 SQL 한 건의 제한 시간 |
| `RM_SQLITE_DIR` | 자료 폴더의 `import` | SQLite 파일 연결이 읽는 폴더 |
| `RM_ALLOW_PRIVATE_REST` | 끔 | REST 연결이 사내 주소를 부르게 할 때 `1` |
| `ANTHROPIC_API_KEY` | 없음 | Claude 연결. `ant auth login`으로 대신할 수 있습니다 |
| `RM_CLAUDE` | 켬 | `0`이면 열쇠가 있어도 쓰지 않습니다 |
| `RM_CLAUDE_MODEL` | 코드의 기본값 | 쓸 모델 |
| `RM_DEMO`, `RM_DEMO_PASSWORD` | 끔 | 가상 자료로 켜기. `--demo`와 같습니다 |

화면에서 정하는 것(점검 시각, 알림을 보낼 웹훅 주소와 심각도, 개인정보 가리기, Claude 사용)은 관리 > 설정에 있습니다.

## 7. 백업, 복원, 새 버전

- 날마다 03:30에 자료 폴더의 `backups/날짜/`에 DB 두 개를 저장하고 7일 치를 남깁니다. 지금 바로 하려면 `npm run manage -- backup`입니다.
- **다른 곳에도 복사해 두세요.** `backups` 폴더와 `secret.key`(또는 `RM_SECRET`)가 함께 있어야 완전히 되살릴 수 있습니다.
- 복원: 서버를 끄고, 자료 폴더의 `mart.db`와 `system.db`를 백업한 파일로 바꾸고(`-wal`, `-shm` 파일이 있으면 지웁니다) 다시 켭니다.
- 새 버전: 서버를 끄고 백업한 뒤 폴더를 덮어쓰고 `npm ci && npm run build`를 하고 켭니다. Docker는 `docker compose up -d --build`입니다. 자료 폴더는 건드리지 않습니다.

## 8. 켜기 전에 확인할 것

- [ ] ERP 계정이 읽기 전용이고, 필요한 표에만 권한이 있다
- [ ] 여러 사람이 쓰면 HTTPS 주소로 연다(`RM_TRUST_PROXY=1`)
- [ ] `RM_SECRET`과 백업을 서버 밖에 따로 보관했다
- [ ] 데모로 켜지 않았다(화면 왼쪽 아래에 '가상 자료'가 보이면 데모입니다)
- [ ] 사용자마다 볼 수 있는 법인과 역할을 정했다. 관리자는 두 명 이상 둔다
- [ ] Claude를 쓴다면 밖으로 나가는 자료를 정보보호 담당자와 확인했다
- [ ] 퇴사자의 계정을 중지하는 절차가 있다

## 9. 문제가 생기면

| 증상 | 할 일 |
|---|---|
| 비밀번호를 잊어 아무도 못 들어온다 | 서버에서 `npm run manage -- reset-password 아이디` |
| 설정 코드를 못 봤다 | 서버를 껐다 켜면 새 코드가 나옵니다(관리자를 만들기 전까지) |
| `화면 파일이 없습니다` | `npm run build`를 먼저 합니다 |
| 포트가 이미 쓰이고 있다 | `PORT=8090`처럼 다른 번호로 켭니다 |
| 알림이 하나도 없다 | 그 회사의 리스크 Pool에 담은 것이 있는지, 데이터 연결의 마지막 수집이 성공했는지 봅니다 |
| 지표에 '자료 없음'이 뜬다 | 그 지표에 필요한 표를 아직 잇지 않았습니다. 지표 상세에 필요한 표가 적혀 있습니다 |
| 한 IP에서 로그인이 막혔다 | 10분 뒤에 다시 하거나 서버를 다시 켭니다 |

## 10. 지금 할 수 없는 것

- 서버 여러 대로 나누기, 회사 계정으로 로그인하기(SSO), 두 단계 인증은 없습니다. 필요하면 앞단 프록시나 VPN에서 먼저 막아 주세요.
- 휴대폰은 브라우저로 씁니다. 앱과 푸시 알림은 없습니다.
- 글자 인식은 한국어와 영어만 됩니다. Claude를 연결하면 다른 언어도 읽습니다.
