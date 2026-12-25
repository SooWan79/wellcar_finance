# CLAUDE.md: AI 기반 리스크 상시모니터링 시스템

이 폴더(`risk-monitor/`)만의 인수인계 문서입니다. 저장소 뿌리의 `CLAUDE.md`는 다른 제품(웰카오디오 매출/지출관리)의 것이고, 두 제품은
코드도 DB도 나누어 씁니다. 새 세션은 이 문서와 `README.md`, `docs/design.md`만으로 이어 갈 수 있어야 합니다. 기능이나 규칙이 바뀌면
같은 커밋에서 이 문서도 고치세요.

## 무엇인가

본사, 계열사, 해외법인의 ERP 자료를 날마다 점검해 확인할 거래를 찾아 주는 웹 시스템입니다. TypeScript 한 벌로 **서버**와
**서버 없이 브라우저에서 도는 데모 파일**을 함께 만듭니다. 예시 회사 '누리벨그룹'(법인 13곳)과 거래처, 사람은 모두 지어낸 것입니다.

| 요청(2026-12) | 만든 것 |
|---|---|
| 산업, 밸류체인, 업무 프로세스별 리스크 Pool 라이브러리 | 리스크 186개, 산업 10, 밸류체인 12, 프로세스 20. `src/core/library/` |
| 회사별 리스크 Pool | 추천, 다른 회사에서 복사, 엑셀 통제기술서. **Pool에 담은 리스크의 지표만 그 법인에서 돕니다** |
| 데이터 커넥터 | PostgreSQL, MySQL과 MariaDB, SQL Server, Oracle, SQLite, 파일(CSV, 엑셀), REST. `src/core/connect/` |
| 대화형 SQL | 내장 해석기(`src/core/ask/`)와 Claude. SQL을 보여 주고 고쳐 다시 돌립니다 |
| Agentic BI | 분석 절차 9가지(`src/core/agent/`)와 Claude 도구 호출. 결과를 대시보드로 만듭니다 |
| 지표별 모니터링, Rule과 AI 탐지 | 규칙 지표 80개(`src/core/detect/rules/`), AI 탐지기 9개(`src/core/detect/ai/`), 직접 만드는 지표 |
| 계열사와 해외법인 | 법인 나무, 나라별 휴일과 통화, 법인마다 다른 기준값, 담당 법인만 보이는 권한 |
| 사진과 비정형 문서를 ERP와 비교 | 사진, PDF, 엑셀, 메일, 전자세금계산서 XML. `src/core/docs/` |
| 법인카드 | 카드 지표 13개와 AI 탐지기, 사람과 가맹점과 시간대로 보는 전용 화면 |

## 일하는 규칙

- 브랜치: 이 시스템은 `claude/intelligent-rubin-l8bk1w`에서 만들었습니다. **저장소가 공개**되어 있으니 실제 회사 자료, 비밀번호, 키를 절대 커밋하지 마세요.
- 화면 글과 코드 주석은 한국어로, 짧은 존댓말 문장으로 씁니다. 가운뎃점, 화살표, 긴 줄표, 느낌표, 그림문자, 대문자 영어 라벨을 쓰지 않습니다. 사람을 부정하다고 단정하지 않습니다(`docs/design.md` 6장, `docs/ui.md` 4장).
- 가상 자료에 실제 회사나 상표 이름을 넣지 않습니다.
- 금액은 `won()`, 값은 `show()`, 조사는 `josa()`를 씁니다(`src/core/format.ts`).
- Node가 `.ts`를 그대로 돌립니다(타입 지우기). `enum`, 생성자 매개변수 속성처럼 지울 수 없는 문법을 쓰지 말고, 타입은 `import type`, 경로는 `.ts`까지 적습니다.
- `src/core`는 서버와 브라우저가 함께 씁니다. `node:` 모듈이나 `window`를 쓰지 않습니다(예외 `db/node.ts`).

## 돌리고 시험하기

```bash
npm ci
RM_DEMO=1 RM_DATA_DIR=/tmp/rm npm start          # 가상 자료 서버 8080. 처음에 5초쯤 자료를 만든다
npm run dev:web                                   # 화면 5173 (API는 RM_API로 바꾼다)
npm run check                                     # 타입 점검
npm test                                          # 단위 시험 전부. 파일을 네 묶음으로 나눠 함께 돌리면 1분 안쪽
npm run build && npm run build:demo               # dist/web, dist/demo
NODE_PATH=$(npm root -g) LANG=C.UTF-8 node tests/ui/run.mjs [화면…] --base http://127.0.0.1:5173/ [--view wide,phone,dark] [--shots 폴더]
```

- 시험의 오늘은 2026-12-24로 고정되어 있습니다(`tests/helpers/fixture.ts`). 가상 자료 전체가 필요하면 `tests/helpers/demo.ts`의 `demoApp({ today })`를 씁니다.
- `tests/truth.test.ts`는 심어 둔 거래가 모두 알림으로 나오는지 봅니다. 규칙, 탐지기, 가상 자료를 고치면 꼭 돌리세요. `tests/leak.test.ts`는 담당 밖 법인의 자료가 새는지 모든 읽기 경로로 봅니다.
- 화면 점검은 같은 서버와 같은 사용자로 여러 폭을 한꺼번에 돌리면 서로 부딪힙니다. 폭마다 서버를 따로 띄우거나 차례로 돌립니다. 점검이 알림과 사용자를 실제로 바꾸므로 끝난 뒤의 자료로 화면을 찍지 마세요.
- 화면 점검은 `--base file:///…/dist/demo/index.html`로 데모 파일에도 돌립니다.
- PostgreSQL과 MariaDB 시험(`connect-db`)은 두 프로그램이 있을 때만 돌고, 없으면 건너뜁니다.

## 구조

```
src/core/         서버와 브라우저가 함께 쓰는 것
  api/            Hono 경로(routes/), 약속(contract.ts), 권한과 오류(kit.ts)
  dict/           데이터 사전. 표 46개의 이름, 열, 동의어. 스키마도 여기서 만든다(ddl.ts)
  detect/         지표 카탈로그(catalog.ts), 규칙 SQL(rules/), AI 탐지기(ai/), 엔진(engine.ts)
  library/ pool/  리스크 라이브러리와 추천, 통제기술서 엑셀
  connect/        연결 종류, 자동 맞추기, 변환, 수집, 적재 점검
  ask/            질문 해석(parse, semantic, rules), SQL 만들기(compile), 답 쓰기(answer), 거절(refuse), SQL 가드(sqlguard.ts)
  agent/          심층 분석. books/가 절차, 모델이 있으면 도구 호출로 돈다
  docs/           문서 읽기, 항목 뽑기, 원장 찾기와 대조
  services/       화면이 쓰는 계산. demo/는 가상 자료 만들기
  llm/            Claude를 부르는 유일한 문(use.ts). 실패하면 내장 엔진으로 넘어간다
src/server/       Node 서버, 로그인, 예약, 자식 프로세스(무거운 SQL과 탐지), Claude 연결
src/web/          React 화면. ui/ 부품, shell/ 틀, pages/ 화면, views/ 함께 쓰는 보기
src/demo/         브라우저에서 도는 데모. 서버 대신 app.request()를 sql.js로 부른다
```

- **DB가 둘입니다.** `mart.db`는 ERP에서 받은 표와 탐지 결과, `system.db`는 사용자, 설정, Pool, 연결, 대화, 문서입니다. 사용자가 쓰는 SQL은 mart.db만, 그것도 볼 수 있는 법인으로 거른 뷰로만 봅니다.
- `ctx.mode`는 어디서 도는지('server' | 'demo'), `ctx.demoData`는 가상 자료인지입니다. 서버도 `RM_DEMO=1`이면 가상 자료라 비밀번호 없이 역할을 바꿀 수 있습니다.
- GET이 아닌 요청에는 머리글 `X-Requested-With: risk-monitor`가 필요합니다. 진행 상황을 흘려보내는 응답은 NDJSON입니다.
- 새 API는 `contract.ts`에 모양을 먼저 적고, 경로에 `allow('권한')`을 붙이고, 법인 자료면 `leak.test.ts`가 자동으로 보게 둡니다.

## 바꾸면 안 되는 약속

- **관련 금액**: 같은 원장이 여러 지표에 걸려도 한 번만 셉니다. 비율 지표(kri)의 알림은 금액 합계에서 뺍니다.
- **'최근 N일'**은 오늘을 넣어 N일입니다. 비율 지표의 현재 값은 끝난 달의 값입니다.
- **설정 상속**: 카탈로그 기본값, 그룹 전체('*'), 상위 법인, 그 법인 순으로 덮습니다.
- **위험도 점수** = 100×(1−e^(−S/30)), 20, 45, 70에서 단계를 나눕니다. 법인 점수는 가장 나쁜 업무의 점수입니다.
- **기한**: 위험 3일, 경고 7일, 주의 14일, 참고 30일(`DUE_DAYS`).
- **분석 보고서의 숫자는 모두 근거 표에 있어야 합니다.** 표에 없는 차이나 비율을 문장에서 새로 계산해 적지 않습니다(`tests/agent-books.test.ts`).
- **질문하기는 못 알아들은 말이 있으면 답하지 않고 그 말을 알려 줍니다.** 조건을 흘려듣고 숫자를 내는 것이 가장 나쁜 잘못입니다. 그냥 넘겨도 되는 말만 `text.ts`의 `FILL`에 넣으세요.
- **수집**: 연결마다 자기가 넣은 행만 바꿉니다(`_src` 열). 점검에서 걸리면 되돌리고 앞 자료를 남깁니다.
- **준비 중인 법인은 점검하지 않습니다.** '운영 시작'을 눌러야 합니다.
- 상태 색은 단계 표시에만, 파랑은 행동과 확인, 빨강은 예외에만 씁니다. 차트는 축을 하나만 씁니다.

## 가상 자료

- 오늘(한국 시각)을 기준으로 만듭니다. 거래는 2025-10부터 있고 약 8만 8천 행입니다. 심어 둔 이야기 38가지는 `src/core/demo/scenarios.ts`와 `demo/gen/stories.ts`, 숨은 정답표는 `_truth`입니다.
- 사용자: admin 임하준(시스템 관리자), risk 서민영(그룹 리스크관리), kr10 오태경, kr20 백승아, kr30 구자훈, kr40 민소라, kr50 차은석, kr60 노유진(계열사 담당), vn11 Nguyễn Thị Hạnh(베트남 법인 담당), audit 황보람(감사 조회).
- 전자 인디아(IN14)는 일부러 '준비'로 비워 두었고, 전자 쑤저우(CN12)의 연결 하나는 일부러 '오류'입니다.
- 법인마다 담아 둔 Pool은 추천 화면이 미리 골라 주는 것과 같습니다(`src/core/demo/pools.ts`). 그래서 거의 모든 지표와 AI 탐지기가 운영 중인 12곳에서 돌고, 법인카드 탐지기는 모든 법인에서 켜져 있어야 합니다. 전자 아메리카의 R-SUB-05만 시연에서 담아 보라고 남겨 두었습니다.
- 자료를 만든 뒤 바로 다시 점검해도 새 알림이 생기거나 닫히지 않아야 합니다. 이 두 가지는 `tests/truth.test.ts`가 봅니다.
- 가상 자료의 달력은 알림 수를 지키려고 노동절과 제헌절 등 몇 날을 평일로 둡니다.

## 데모 페이지(claude.ai)

- 「리스크 상시모니터링 데모」 https://claude.ai/artifact/KJDeKwYgABhPLPENFKvH3Y (slug `942bee8d-2791-4e62-bee8-775359df3ebb`). 만든 사람만 보는 상태로 만들었고, 공유는 사용자가 페이지의 공유 메뉴에서 합니다.
- 다시 올리기: `npm run build:demo` 뒤 `dist/demo/`의 파일 다섯 개를 함께 올립니다. `index.html`과 `ocr/core.js`, `ocr/worker.js`, `ocr/kor.txt`, `ocr/eng.txt`(사진 읽기에 필요). 같은 slug에 올려야 링크가 이어집니다. 새로 만들면 사용자가 가진 링크가 끊깁니다.
- 이 페이지는 기능 세 가지를 켜 두었습니다(다시 올려도 남습니다): `sample`(보는 사람의 Claude로 답하기, 단추를 눌렀을 때만), `downloads`(파일 저장), `ui`.
- 페이지 안에서는 `alert`, `confirm`, `<a download>`, 다른 사이트 요청이 막힙니다. 저장은 `src/web/lib/host.ts`의 `saveFile`을 씁니다. 한글 데이터 파일은 `.gz`가 거절되어 글자(base64)로 싣습니다.
- 상태는 브라우저(IndexedDB `rm-demo`)에 7일 남고, '처음 상태로'를 누르면 지웁니다.

## Claude 연결

- `src/server/claude.ts`. 자격 증명은 `ant auth login`이나 `ANTHROPIC_API_KEY`, 모델은 `RM_CLAUDE_MODEL`로 바꿉니다. 문서에 외부로 나가는 자료를 적어 두었습니다(DEPLOY.md 5장).
- 언어 모델에는 도구만 주고, 도구는 사용자와 같은 권한과 SQL 가드를 지납니다. 답에 나온 숫자가 조회 결과에 있는지 확인하고, 없으면 표시합니다.
- 이 저장소의 시험은 모두 흉내 낸 모델로 돌았습니다. **실제 모델을 붙인 답은 아직 확인하지 않았습니다.**

## 아직 확인하지 못했거나 하지 않은 것

- 실제 SAP, 더존 DB. SQL Server와 Oracle은 흉내 낸 드라이버로만, MySQL은 MariaDB로만 시험했습니다.
- 윈도 실행 파일, 실제 도메인의 HTTPS(Caddy), 실제 휴대폰과 사파리, 화면낭독기, 웹훅 받는 쪽.
- 법령 원문 대조(law.go.kr 접속이 막혀 검색으로만 확인). 조문 번호와 점수는 고객사에 내기 전에 확인해야 합니다. 아직 시행 전인 개정은 '시행 예정'으로 적었습니다.
- AI 탐지기의 문턱은 가상 자료로 맞췄습니다. 실제 자료로는 다시 맞춰야 합니다.
- 나라별 휴일은 정부가 아직 발표하지 않은 해에 음력과 이슬람력 휴일이 빠져 있을 수 있습니다. 주말은 어느 나라든 토요일과 일요일로 봅니다.
- SQLite 한 파일, 서버 한 대 전제입니다. 여러 대로 늘리면 안 됩니다.
