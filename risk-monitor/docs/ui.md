# 화면 만들기 안내

새 화면을 만들거나 고칠 때 지킬 것입니다. 부품이 실제로 어떻게 보이는지는 `npm run dev:web`을 띄우고 `#kit`에서 봅니다.
쓰는 방법은 `src/web/pages/kit/index.tsx`에 모두 있습니다.

## 1. 뼈대

- 화면 하나는 `src/web/pages/<이름>/` 폴더 하나입니다. `index.tsx`가 화면을 `default`로 내보내고, 그 화면만 쓰는 모양은 같은 폴더의 `<이름>.css`에 두고 `index.tsx`에서 불러옵니다. CSS 이름은 그 화면의 머리말(`bd-`, `al-` 등)로 시작해 다른 화면과 겹치지 않게 합니다.
- 제목은 `<PageHead title sub actions back />`, 면은 `<Sheet title sub actions flush>`, 배치는 `stack`(14px 간격), `stack-s`(8px), `row`, `cols-2`, `cols-3`, `split`(본문 + 오른쪽 340px)입니다.
- 자료는 `useScoped<T>('/api/…', {…})`(지금 고른 법인을 붙임)나 `useApi<T>(url)`로 읽고 `<Load q={q}>{(data) => …}</Load>`로 그립니다. Load가 뼈대 그림, 오류와 다시 하기, 새로 받는 동안 흐리게 하기를 맡습니다. 타입은 `core/api/contract.ts`에서 가져옵니다.
- 바꾸는 일은 `const [save, busy] = useAction(async () => { await api.put(…); refreshAll(); toast('…'); })`로 합니다. 도는 동안 두 번 눌리지 않고(누른 `Btn`에는 `disabled`가 아니라 `busy`를 줍니다. 초점을 잃지 않게 하기 위해서입니다), 실패하면 이유를 알림 띠로 보입니다. 누른 단추가 사라지는 화면은 `useRefocus(상태, 제목)`으로 초점을 새 제목에 옮깁니다. 고친 뒤에는 `refreshAll()`로 열려 있는 화면이 모두 새로 읽게 합니다.
- 오래 걸리는 일은 `api.stream(path, body, onEvent, signal)`로 받습니다. `{t:'error', message}`가 올 수 있으니 꼭 처리합니다. 멈추면 오류 없이 끝납니다.
- 조건(검색, 거르기, 탭, 쪽)은 `useState`가 아니라 주소에 둡니다: `const { q, id } = useRoute()`로 읽고 `patchQuery({…})`로 바꿉니다. 뒤로 가기와 링크 공유가 되게 하기 위해서입니다. 다른 화면으로는 `href('alerts', { status: '신규' })`나 `go('alert', {}, id)`로 갑니다.
- 서버가 쪽을 나눠 주는 목록은 `usePage()`로 쪽을 읽고 `useInPage(q)`로 감싸고 `toPage`로 넘깁니다(`lib/pages.ts`). 여러 건을 처리해 보던 쪽이 없어지면 남은 것의 마지막 쪽으로 옮기고, 법인을 바꾸면 첫 쪽부터 봅니다. 비었다는 말은 `total`이 0일 때만 합니다.
- 할 수 없는 일의 버튼은 `can('alert.act')`로 감춥니다(서버가 한 번 더 막습니다). 법인 이름은 `nameOf(code)`, 법인 정보는 `entity(code)`입니다.
- 파일은 `saveFile(이름, blob)`으로 저장하고 `api.blob(path)`로 받습니다. 복사는 `copyText()`입니다. `alert`, `confirm`, `prompt`, `window.open`, `window.print`, `<a download>`는 데모 링크에서 막히므로 쓰지 않습니다. 되묻기는 `await ask({ title, text, ok, danger })`입니다.
- 저장 단추는 바꾼 것이 없을 때만 꺼 둡니다. 고쳐야 할 칸이 있으면 눌리게 두고, 누르면 `toFirstError()`로 첫 칸에 데려가며 바닥에 `<ToFix n to />`로 몇 곳인지 적습니다. 칸이 단추 바로 위에 하나뿐인 작은 창은 비었을 때 단추를 꺼 두어도 됩니다.
- 여러 줄을 고르는 목록은 `useKept()`(`lib/draft.ts`)로 고른 것을 남깁니다. 거르기를 바꿔도 앞서 고른 것이 사라지지 않습니다.
- 화면 밖에 두는 값은 `store()`로 만듭니다. 자료를 처음 상태로 되돌리거나 로그아웃하거나 다른 사람으로 바꾸면(`ownedBy`) `startOver()`가 함께 비웁니다.
- 적은 것을 버릴지는 `await askDiscard(제목, 덧붙일 말)`로 묻습니다. '계속 고치기'에 초점이 있어 Enter로 버려지지 않습니다. 양식을 닫는 버튼의 이름은 어디서나 '그만두기'입니다. 글을 적는 `Dialog`는 `const leave = useLeave(적은 값, onClose)`를 `onClose`와 '그만두기'에 똑같이 넘깁니다. 바꾼 것이 있을 때만 묻고, 저장한 뒤에는 `onClose`를 바로 부릅니다.
- 창(`Dialog`, `ask`)이 열려 있을 때 뒤로 가면 `onClose`를 부릅니다. 닫는 단추와 같은 길이라 적은 것이 있으면 묻습니다. 창 때문에 `history`를 직접 만지지 않습니다. 주소로 여는 창은 `patchQuery`로 열고 닫으면 됩니다(`lib/router.ts`의 `onBack`). 상세를 번호로 옆 창에 여는 화면은 `data-here`로 감싸, 그 안에서 같은 화면을 가리키는 링크가 기록을 늘리지 않게 합니다(`entities`가 본보기).
- 창이 아니라 화면 안에서 펼치는 양식은 `useInline(닫기, [돌아갈 버튼])`을 붙입니다. 열면 첫 칸(휴대폰은 제목)으로, Esc로 닫히고, 닫으면 열었던 버튼으로 초점이 갑니다.
- 적다가 다른 화면에 다녀올 만한 양식은 `useDraft(이름, 처음 값, 떠날 때 알릴 말)`(`lib/draft.ts`)에 적던 것을 둡니다. 돌아와 이어서 보일 때는 아직 저장하지 않았다고 적습니다.

## 2. 모양

디자인 방향은 '적청 색연필'입니다. 장부에 긋는 빨간 표시(예외)와 파란 표시(누를 것, 확인된 것)가 화면의 말이고, 나머지는 흑연처럼 조용합니다.

- **빨강은 예외와 위험, 파랑은 누를 수 있는 것과 확인된 것에만** 씁니다. 장식으로 쓰지 않습니다.
- 색은 `tokens.css`의 변수만 씁니다. 새 색, 그라데이션, 유리 효과, 카드마다 같은 그림자, 색 띠를 단 카드를 만들지 않습니다.
- `<Circle>`(손으로 그린 동그라미)은 한 화면에 하나, 그 화면에서 가장 중요한 숫자에만 칩니다.
- 화면 맨 위에는 지표 이름이나 인사말이 아니라 **발견한 사실**을 문장으로 적습니다("베트남 법인의 매입 단가가 두 달째 기준을 넘었습니다"). 뒷받침하는 숫자와 바로 할 일을 그 옆에 둡니다.
- 주요 버튼(`kind="primary"`)은 한 화면에 하나입니다. 되돌릴 수 없는 일만 `danger`입니다.
- 같은 크기의 숫자 카드를 줄지어 놓지 않습니다. 수치가 여러 개면 표나 한 줄 요약, 막대로 견주게 합니다.
- 상태는 색만으로 전하지 않습니다. `Sev`(심각도), `LevelTag`(단계), `StatusTag`(처리 상태), `Health`(연결 상태), `Tag`를 쓰면 글자나 모양이 함께 나옵니다.
- 글자 크기는 13px(표), 14px(본문), 16px(면 제목), 22px(화면 제목)이고, CSS에는 `rem`으로 적습니다(14px은 `0.875rem`). 글자를 크게 해 둔 사람의 설정을 따르기 위해서입니다. 차트 안의 글자만 px입니다. 글자를 담는 높이는 `min-height`로 둡니다. 12px보다 작게 쓰지 않습니다. 숫자는 `num` 클래스로 자릿수를 맞춥니다. 고정폭 글꼴은 SQL에만 씁니다.
- 스스로 움직이는 것은 `Circle` 하나뿐입니다. 나타날 때마다 미끄러지거나 커지는 효과를 넣지 않습니다.

## 3. 표와 차트

- 목록은 `<Table cols rows rowKey onRow … />`입니다. 휴대폰에서는 저절로 카드가 됩니다. 여러 줄을 고르게 하려면 `picked`와 `onPick`을 주고, 고르는 칸의 이름은 `pickLabel`로 정합니다. 서버가 순서를 정하는 목록은 `sort`와 `onSort`로 주소와 잇습니다. `cols`마다 휴대폰에서 제목이 될 칸, 감출 칸을 정할 수 있습니다(`table.tsx`의 `Col`). 쪽 넘김은 `<Pager>`, 질의 결과처럼 열이 정해지지 않은 표는 `<DataGrid>`입니다. DataGrid는 받은 모든 줄을 정렬한 뒤 보이는 만큼만 그리고, 결과가 잘렸으면 가져온 줄 안에서 매긴 순서라고 알립니다.
- 줄을 여는 표(`onRow`)에는 첫 칸에 보이지 않는 버튼이 놓여 자판과 화면 읽기가 그 버튼을 씁니다. 버튼의 이름은 `name`으로 정합니다. 첫 열이 상태나 등급이면 꼭 적습니다. 줄에 `tabIndex`를 주지 않습니다. 열었다가 돌아오면 그 줄에 초점이 갑니다.
- 옆으로 밀리는 상자에는 `useEdges(ref)`를 붙입니다. 더 있는 쪽 끝이 흐려져 잘린 것을 알 수 있습니다. 표와 탭, 고르는 조각에는 이미 들어 있습니다.
- 표는 768px에서도 잘리거나 이름이 꺾이지 않아야 합니다. 상세에서도 볼 수 있는 열에는 `wide: true`를 붙여 좁은 폭에서 뺍니다. 1081px부터는 옆 메뉴가 생겨 표가 다시 좁아지므로 1081~1160px도 함께 봅니다.
- 차트는 `Columns`(기간별 막대), `Lines`(추이), `HBars`(순위), `Spark`(표 안의 작은 추이), `HeatGrid`(두 축의 양), `Scatter`(관계), `ChartView`(`ChartSpec`대로)입니다. 직접 SVG로 새 차트를 그리지 않습니다. 날짜와 시각 축은 이름을 걸러 적어도 되지만 법인이나 업무처럼 종류를 적는 축은 하나도 빼지 않습니다. `ChartView`는 이름이 다 들어가지 않으면 막대를 눕히고, `HeatGrid`는 짧은 업무 이름이나 줄바꿈으로 다 적습니다. `HeatGrid`와 `Scatter`에는 탭으로 한 번 들어와 화살표로 칸을 옮깁니다. `HeatGrid`에 위험도 점수를 그릴 때는 `score`를 주어 단계의 색과 말이 다른 화면과 같게 합니다. `HBars`의 줄에 `mark`를 주면 견줄 값(동료 평균 같은)을 세로 눈금으로 보여 주고, `on`을 주면 고른 줄로 표시합니다. `HeatGrid`는 `unit`으로 단위를 붙이고, `numbers`를 주면 칸에 숫자를 적고, `picked`로 고른 칸을 표시합니다.
- 계열이 하나면 색을 주지 않습니다(흑연색). 예외인 몫만 빨강입니다. 여러 계열은 `SERIES` 순서대로 씁니다. 세로축은 하나만 씁니다. 기준선은 `refs`로 이름과 숫자를 함께 적습니다.
- 차트 제목은 무엇을 봐야 하는지 말합니다. 빈 자료에는 `Empty`로 까닭과 할 일을 적습니다.
- 차트의 값은 마우스를 올리거나 손가락으로 톡 눌러 봅니다. 톡 누른 값은 다른 곳을 누르거나 화면을 넘길 때까지 남습니다. 자료보다 훨씬 높은 기준선은 그리지 않으니, 점선이 있다고 적기 전에 `refInView(기준, 최댓값)`으로 봅니다.

## 4. 문장

- 쉬운 존댓말 문장으로 씁니다. 버튼은 하는 일을 그대로 적고("기준 저장"), 끝나면 같은 말로 알립니다("기준을 저장했습니다").
- 금액은 `won()`(3억 8,200만 원), 짧게는 `wonShort()`, 날짜는 `dateKo()`, 원장의 일시는 `dateTimeKo()`(시각을 모르면 날짜만), 예약이나 처리한 때처럼 시각을 늘 아는 것은 `whenKo()`, 조사는 `josa()`입니다(`core/format.ts`).
- 부르는 말은 하나만 씁니다. 역할 이름은 `ROLE_LABEL`(리스크 관리자), 닫을 때의 판단은 정탐(문제가 맞음)과 오탐(문제가 아님), 증빙에서는 '알림 만들기'와 '확인 마치기', 견주는 앞 달은 '지난달', 회사를 셀 때는 '곳'입니다. '위험 알림'은 등급이 위험인 것만 뜻하고, 표와 열을 잇는 일은 '표 맞추기', '열 맞추기'라고 합니다('매핑'이라 쓰지 않습니다).
- 화살표, 가운뎃점으로 이은 토막말, 긴 줄표, 영어 대문자 라벨, 느낌표, 그림 글자(이모지)를 쓰지 않습니다.
- 알림은 '확인이 필요한 건'이지 부정의 확정이 아닙니다. 사람을 비난하는 말을 쓰지 않습니다.
- 오류에는 무엇이 잘못됐고 어떻게 하면 되는지, 빈 화면에는 다음에 할 일을 적습니다.

## 5. 폭과 접근성

- 1080px 이하는 옆 메뉴가 사라지고, 760px 이하는 휴대폰 화면입니다. CSS와 `usePhone()`이 같은 기준을 씁니다. 그리드 칸은 `minmax(0, 1fr)`로 써서 표가 화면을 넘지 않게 합니다. 360px에서도 가로로 넘치면 안 됩니다.
- 폭에 따라 자리를 옮기는 부품 안에는 창이나 적는 칸을 두지 않습니다. 휴대폰을 돌리기만 해도 부품이 새로 만들어져 적던 글이 사라집니다. 창은 자리를 옮기지 않는 부모가 그리고(증빙 대사의 `ActDialog`), 긴 글은 `useDraft()`에 둡니다.
- 휴대폰의 아래 메뉴는 글자를 키우면 높아집니다. 그 위에 붙이는 것은 숫자가 아니라 `var(--nav)`(잰 높이)로 띄웁니다. 브라우저 글자를 두 배로 키워도 이름이 잘리거나 단추가 가려지지 않아야 합니다.
- 글 속과 표 속의 링크에는 밑줄이 있고, 짧은 링크도 누르는 높이가 24px 이상입니다. 펼침 판(`Popover`)은 초점이 밖으로 나가면 닫힙니다.
- 누르는 것은 `button`이나 `a`로 만들고, 그림만 있는 버튼에는 `aria-label`을 답니다. 휴대폰에서 누르는 칸은 40px 이상, 입력 글자는 16px 이상입니다(부품이 이미 맞춥니다).
- 밝은 화면, 어두운 화면, 390px 휴대폰을 모두 찍어 눈으로 확인합니다.

## 6. 여러 화면이 함께 쓰는 조각

- `views/alerts.tsx`: `<AlertLine a>`(심각도, 제목, 법인, 금액, 지난 날)와 `<AlertLines list empty hideEntity status>`. 알림 목록 화면이 아닌 곳에서 알림을 보일 때 씁니다. 누르면 `#alert-번호`로 갑니다.
- `views/run.tsx`: `<RunButton codes why kind size>`와 `<RunDialog>`. 기준이나 Pool을 바꾼 뒤 '지금 점검'을 권할 때 씁니다. `codes`를 비우면 지금 고른 법인 범위입니다.
- `views/result.tsx`: `<ResultView data title chart height actions bare hideSql>`(차트와 표 바꿔 보기, 엑셀로 받기, SQL 보기)와 `<SqlText sql>`. `SqlResult`를 보이는 곳은 모두 이것을 씁니다.
- `lib/sheet.ts`: `saveSheets(파일 이름, [시트…])`로 엑셀을 저장합니다. 화면의 표는 `{ name, columns: [{header}], rows }` 모양으로 넘깁니다.
- 본보기는 상황판(`pages/board/`)입니다. 첫 문장, 면 제목, 줄 간격, 휴대폰 순서를 여기에 맞춥니다.

## 7. 주소

- 첫 '-' 앞이 화면, 뒤가 번호입니다: `#alert-A-10001`, `#kri-P2P-07`, `#doc-번호`, `#report-번호`, `#boards-번호`, `#pool-KR10`, `#library-번호`, `#entities-KR10`, `#connect-번호`.

| 화면 | 조건 |
|---|---|
| `#alerts` | `status`(`open`은 종결을 뺀 전부, `all`은 모두), `severity`, `process`, `source`, `entity`, `indicator`, `assignee`(`me`, `none`, 사용자 번호), `party`, `related`(알림 번호. 그 알림과 함께 볼 알림을 고른 법인과 상관없이 보입니다), `q`, `from`, `to`, `sort`(`priority`, `recent`, `amount`), `page`. 여러 개는 쉼표로 잇습니다 |
| `#kri` | `level`(`over`, `3`, `2`, `1`, `0`), `kind`, `process`, `custom`, `off`, `q`. 상세에는 `entity` |
| `#cards` | `month`(2026-12), `flag`(`any`는 알림 있는 건, `all`은 모든 사용, 또는 지표 번호), `category`, `merchant`, `emp`(`KR40\|E1010`), `weekday`(0은 월요일), `hour`, `q`, `sort`(`risk`, `recent`, `amount`), `page`. `person=KR40\|E1010`은 그 사람의 창을 엽니다 |
| `#docs` | `status`, `kind`, `q`, `page`. `shoot=1`이면 바로 촬영합니다 |
| `#ask` | `q`(바로 물을 말), `t`(이어 볼 대화) |
| `#agent` | `goal`(바로 맡길 목표), `q`, `page` |
| `#boards-번호` | `edit=1`, `edit=add`, `made=1`(방금 만들어 준 대시보드 안내) |
| `#library` | `industry`, `chain`, `process`, `type`, `q`, `only`, `is`, `to`(담을 법인), `sort`, `page`, `risk`(옆 창) |
| `#pool-법인` | `view`, `state`, `at`, `level`, `process`, `way`(`auto`, `waiting`, `manual`), `owner`, `q`, `sort`, `page`, `risk`(옆 창), `add` |
| `#entities` | `fold`(접은 법인), `new=1&parent=법인`. 상세에는 `edit=1` |
| `#connect` | `entity`, `new=1&kind=종류`, `run=수집 번호`. 상세에는 `view=map&table=표`, `sync=1` |
| `#engine` | `tab`(`score`, `runs`), `detector`, `page` |
| `#admin` | `tab`(`users`, `settings`, `audit`), `user`, `add=1`, `q`, `page` |

- 화면을 넘나들 때는 이 이름을 그대로 씁니다. 새 조건을 만들면 여기에 적습니다.

## 8. 점검

화면마다 `tests/ui/<이름>.mjs`에 점검을 둡니다. `tests/ui/board.mjs`가 본보기입니다. 넓은 화면, 휴대폰, 어두운 화면에서 같은 점검을 돌리며, 가로 넘침, 이름 없는 버튼, `undefined` 같은 글자, 콘솔 오류는 단계마다 저절로 확인합니다.

```bash
NODE_PATH=$(npm root -g) node tests/ui/run.mjs board --shots shots   # 이름을 비우면 모두
NODE_PATH=$(npm root -g) node tests/ui/run.mjs --base file://$PWD/dist/demo/index.html --view phone
```
