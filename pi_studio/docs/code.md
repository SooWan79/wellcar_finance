# 코드 안내

고치기 전에 볼 것만 적습니다. 왜 이렇게 만들었는지는 [design.md](design.md)에 있습니다.

## 큰 그림

`core/`는 서버, 화면, 데모가 함께 쓰는 순수 자바스크립트입니다. 화면도 같은 그래프 사본을 들고 있어 계산은 화면에서, 저장과 권한 판단은 서버에서 합니다.

```
화면(web/js) ── 명령 ──▶ 창구(core/desk.js) ──▶ 서비스(core/studio.js) ──▶ 저장소(server/store/)
     ▲                         │                       │
     └── 달라진 것(ops) ────────┘                       └─▶ AI(server/ai.js)
```

데모는 같은 화면에 서버 대신 `demo/host.js`(창구), `demo/shelf.js`(저장소), `demo/claude.js`(AI)를 끼웁니다.

## 어디를 고치나

| 하고 싶은 것 | 파일 |
|---|---|
| 업무·데이터에 칸을 더하기 | `core/schema.js`의 `NODES`(기존 DB에는 열이 저절로 붙음) → `core/edit.js` → `web/js/parts/unit.js` → `core/book.js` |
| 인터뷰 질문 바꾸기 | `core/interview.js`의 `STAGES`, `GOAL_SLOTS` |
| AI 지시문 | `core/prompts.js`. 시험용 AI(`tests/fake_ai.js`)가 지시문의 문구로 종류를 알아보므로 첫 문장은 함께 고칩니다 |
| AI가 돌려준 결과를 그래프에 넣는 법 | `core/lines.js` |
| 누가 무엇을 고칠 수 있는지, 승인 잠금 | `core/edit.js`(항목마다), `core/desk.js`(컨설턴트만 하는 일) |
| 검증 규칙 | `core/validate.js`의 `RULES`와 `check()` |
| 연결 업무와 Input·Output 계산 | `core/links.js` |
| 흐름 순서와 되돌이 판정, 그림 배치 | `core/flow.js`, `core/layout.js`, `core/map.js` |
| 그래프 분석과 Cypher | `core/analyze.js`(`CYPHER`와 JS 계산을 함께 고칩니다. 두 결과를 견주는 시험이 있음) |
| 엑셀, PPT, Cypher 스크립트 | `core/book.js`, `core/deck.js`, `core/script.js` |
| 예시 업무 | `demo/seed/`. 고치면 데모를 보던 사람의 예시도 손대지 않은 것에 한해 새것으로 바뀝니다 |

## 지켜야 할 것

- 모든 변경은 변경 묶음(ops) 하나로 만들어 이력에 남기고 되돌릴 수 있어야 합니다. 그래프를 직접 고치지 않고 `Tx`를 씁니다.
- AI가 만든 항목은 늘 초안이고, 답변 근거가 없으면 추정입니다. 확인했거나 승인한 항목은 AI가 고치지 않고 의견으로 남깁니다.
- 화면은 `h()`로 그립니다. `innerHTML`, 인라인 스크립트와 스타일은 쓰지 않습니다(CSP가 막습니다). 확인 창은 `app.sure()`, 입력 창은 `app.form()`입니다.
- 화면과 `core/`에 외부 라이브러리나 CDN을 넣지 않습니다.
- 문장의 조사는 ‘은(는)’, ‘을(를)’로 적고 내보낼 때 `say()`(core/words.js)로 맞춥니다.
- 직접 질의는 읽기 전용 트랜잭션 하나, 문장 하나, 8초까지입니다(`core/lbug.js`).
- 웰카오디오 앱(이 폴더 밖)은 건드리지 않습니다.

## 시험

| 명령 | 보는 것 |
|---|---|
| `npm test` | 그래프, 편집 규칙, 검증, 흐름 배치, 인터뷰와 분해(시험용 AI), 저장소, 서버와 권한, 산출물, 데모 |
| `node tests/ui_smoke.js` | 실제 브라우저로 서버 앱을 처음부터 끝까지 28단계. 휴대폰 폭과 어두운 화면 포함 |
| `node tests/ui_demo.js --light` | 실제 브라우저로 데모 15단계 |
| `npm run test:neo4j` | 진짜 Neo4j에 같은 저장소 시험(`PI_TEST_NEO4J_URL`, `PI_TEST_NEO4J_PASSWORD`) |

브라우저 시험은 Playwright가 필요합니다. 전역에 있으면 앞에 `NODE_PATH=$(npm root -g)`를 붙입니다.

## 데모 페이지 갱신

주소는 https://claude.ai/artifact/J7mXZ5fYVKb6rdfpdh6Nvn 입니다(만든 사람만 열 수 있고, 공유는 그 페이지의 공유 메뉴에서 직접 합니다). 같은 주소를 갱신해야 이미 건넨 링크가 살아 있습니다.

1. `node tests/ui_demo.js --light`로 확인합니다. 이 시험은 임시 폴더에 따로 빌드하므로 `demo/dist`는 새로워지지 않습니다.
2. `npm run build-demo`로 `demo/dist`를 새로 만듭니다.
3. 게시된 파일의 sha256과 견줘 달라진 파일만 올립니다. 제목과 권한(Claude에게 묻기, 파일 저장)은 그대로 이어집니다.

브라우저용 그래프DB(27MB)는 사람이 읽어 확인할 수 없는 파일이라 게시한 데모에 넣지 않습니다.
예시 업무를 고치면, 보는 사람이 손대지 않은 예시는 새것으로 바뀌고 손댄 예시는 그대로 남습니다(‘처음 상태로 되돌리기’를 누르면 새것).
