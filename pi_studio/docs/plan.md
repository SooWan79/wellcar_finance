# PI 프로세스 스튜디오 구현 계획

**목표:** 인터뷰 한 건으로 업무를 L1~L7로 분해하고 As-Is 흐름도·데이터 정의·연결 업무를 만들어 컨설턴트와 현업이 함께 확정하는 웹 도구.

**구조:** `core/`(브라우저·서버 공용 순수 코드) 위에 서버(`server/`)와 화면(`web/`)이 얹힌다. 화면도 같은 그래프 사본을 들고 있어
계산은 화면에서, 저장·권한 판단은 서버에서 한다. 데모(`demo/`)는 서버 대신 같은 `core/`를 브라우저에서 돌린다.

**기술:** Node 22 이상, 외부 웹 프레임워크 없음, `@ladybugdb/core`(내장 그래프DB), `neo4j-driver`(선택), `@anthropic-ai/sdk`.

**설계 문서:** `docs/design.md`

## 공통 규칙

- 화면 문구·주석은 한국어. 화면에 외부 라이브러리·CDN을 쓰지 않는다(폐쇄망에서도 동작).
- 웰카오디오 앱(`app.py`, `static/`, `demo/` 등 이 폴더 밖)은 고치지 않는다.
- 데이터 값을 HTML에 넣을 때는 반드시 `esc()`를 거친다. 확인 창은 화면 안 대화상자만 쓴다.
- 모든 변경은 변경 묶음(ops) 하나로 만들어 이력에 남기고 되돌릴 수 있어야 한다.
- AI가 만든 항목은 항상 '초안'이고, 답변 근거가 없으면 '추정'. 확인·승인된 항목은 AI가 고치지 않는다.

## 특히 확인할 것 (사용 중 실제로 생길 일)

1. 두 사람이 같은 항목을 동시에 고친다 → 나중 사람에게 바뀐 값을 보여 주고 덮어쓰지 않는다.
2. AI 응답이 중간에 끊기거나 형식이 깨진다 → 읽을 수 있는 줄까지만 반영하고 무엇이 빠졌는지 알린다.
3. 현업이 '모르겠다'·한두 단어로 답한다 → 같은 질문을 되풀이하지 않고 '확인 필요'로 남기고 넘어간다.
4. 흐름에 되돌이(반려)·끊긴 업무·부서 없는 업무가 있다 → 그림이 깨지지 않고 검증 목록에 나온다.
5. 업무 이름·답변에 `<`, 따옴표, 줄바꿈, 수식 기호(`=`)가 들어온다 → 화면·엑셀·Cypher 모두 글자 그대로 보인다.

## 작업

| # | 산출 | 내놓는 것(다른 작업이 쓰는 이름) | 시험 |
|---|---|---|---|
| 1 | `core/schema.js` `core/graph.js` | `NODES` `EDGES` `Graph` `Tx` `invert(ops)` `canUndo(g, ops)` | `tests/graph.test.js` |
| 2 | `server/store/{memory,ladybug,neo4j}.js` | `open(pid) → {load, apply(ops, change), changes, cypher, drop, close}` | `tests/store.test.js` (세 저장소에 같은 시험) |
| 3 | `core/views.js` `core/edit.js` `core/validate.js` | `children codeOf ioOf linksOf orgOf progressOf` / `run(g, who, cmd, args) → {ops, result}` / `check(g, scope) → 발견 목록` | `tests/views·edit·validate.test.js` |
| 4 | `core/flow.js` `core/layout.js` | `flowOf(g, unitId, level) → {nodes, edges}` / `layout(flow, opt) → 좌표` | `tests/layout.test.js` (겹침·관통 0) |
| 5 | `core/interview.js` `core/prompts.js` `core/decompose.js` | `STAGES nextQuestion askPrompt parseAsk` / `skeletonPrompt detailPrompt patchPrompt` / `applyLines(tx, lines, ctx)` | `tests/interview·decompose.test.js` |
| 6 | `demo/seed/*.js` | `buildSeed(graph)` | `tests/seed.test.js` |
| 7 | `core/analyze.js` | `QUESTIONS[{id, title, cypher, run(g, args)}]` | `tests/analyze.test.js` (JS 결과 = Cypher 결과) |
| 8 | `core/api.js` `server/{index,auth,ai}.js` | `handle(ctx, method, path, body)` | `tests/server.test.js` (가짜 Claude 서버 포함) |
| 9 | `web/` | 화면 7개 | `tests/ui_smoke.js` (PC·휴대폰, 라이트·다크, 콘솔 오류 0) |
| 10 | `core/export.js` `core/xlsx.js` | `workbook(g) cypherScript(g) toJson(g)` | `tests/export.test.js` + openpyxl로 다시 읽기 |
| 11 | `demo/` 빌드·게시, `README.md` | 데모 링크 | `tests/ui_demo.js` |
