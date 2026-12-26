// 사람이 쓰는 것을 살피는 절차 둘: 법인카드, 계정과 권한
import type { Row } from '../../db/types.ts';
import { dateTimeKo, int, josa, pct, won } from '../../format.ts';
import type { AgentFinding } from '../../api/contract.ts';
import { addDays, diffDays, hasTime } from '../../time.ts';
import { LINKABLE, finding, inList, lit } from '../inquiry.ts';
import type { Draft, Look } from '../inquiry.ts';
import { emp, maxBy, names, sum } from '../say.ts';
import type { Book } from './book.ts';

/** 한 사람을 부르는 말. '함정담 부장' */
const call = (name: string, position: string | null): string => (position ? `${name} ${position}` : name);

// ───────────── 법인카드 ─────────────
/** 알림이 가리키는 사용 건. 담당자가 문제없다고 닫은 건은 뺀다 */
const FLAGGED = `f AS MATERIALIZED (SELECT a.entity_code, a.ref_id, count(*) AS n, group_concat(DISTINCT a.indicator_name) AS kinds FROM risk_alerts a WHERE a.ref_type = 'card_transactions' AND coalesce(a.verdict, '') NOT IN ('오탐', '예외승인') GROUP BY a.entity_code, a.ref_id)`;
interface Use extends Row { entity_code: string; 법인: string; 사용건수: number; 사용금액: number; 걸린건수: number; 걸린금액: number; 비중: number }
/** 쓴 사람을 받지 않았으면 인원은 0 */
interface Kind extends Row { indicator_id: string; 유형: string; 건수: number; 인원: number; 금액: number }
interface Person extends Row { entity_code: string; emp_id: string; 법인: string; 이름: string; 직위: string | null; 부서: string | null; 걸린건수: number; 걸린금액: number; 유형수: number; 유형들: string }
interface Txn extends Row { txn_id: string; 사용일시: string; 가맹점: string | null; 업종: string; 금액: number; 목적: string | null; 메모: string | null; 유형: string }
interface Mix extends Row { 업종: string; 본인금액: number; 동료평균: number }
interface Leave extends Row { 휴가종류: string | null; 시작일: string; 종료일: string; 사용건수: number; 사용금액: number }
interface Shared extends Row { 이름: string; 직위: string | null; 사용건수: number; 사용금액: number }
interface Unpaid extends Row { entity_code: string; 법인: string; 미정산건수: number; 미정산금액: number; 영수증없음: number; 가장오래된날: string }
interface Sort extends Row { 업종: string; 사용건수: number; 사용금액: number }
interface Grown extends Row { entity_code: string; emp_id: string; 법인: string; 이름: string; 직위: string | null; 이번금액: number; 앞금액: number; 늘어난금액: number }

/** 밀린 정산과 빠진 영수증. 있는 것만 말한다 */
const owed = (r: Unpaid[]): string => {
  const [late, bare] = [sum(r, (x) => x.미정산건수), sum(r, (x) => x.영수증없음)];
  return `${[...(late ? [`정산이 밀린 건은 ${int(late)}건, ${won(sum(r, (x) => x.미정산금액))}`] : []), ...(bare ? [`영수증이 없는 건은 ${int(bare)}건`] : [])].join('이고 ')}입니다.`;
};
/** 누가 썼는지 알려면 있어야 하는 자료 */
const PERSON = ['card_transactions.emp_id', 'employees.emp_name'];
/** 가장 자주 쓴 가맹점. 이름을 받지 않았으면 없다 */
const busiest = (r: Txn[]): string | undefined => maxBy([...new Set(r.flatMap((x) => (x.가맹점 ? [x.가맹점] : [])))], (m) => r.filter((x) => x.가맹점 === m).length);
const limited = (x: Sort): boolean => ['유흥주점', '노래연습장', '골프장', '사우나와 마사지', '상품권', '귀금속'].includes(x.업종);

export const card: Book = {
  id: 'card', needs: 'card_transactions', title: '법인카드 이상 사용 점검', minutes: 3, days: 90,
  desc: '확인이 필요한 카드 사용이 어느 법인, 어느 분에게 몰려 있는지 찾고 휴가 기록과 동료의 사용까지 견줍니다.',
  goal: '법인카드 사용 가운데 확인이 필요한 건이 어디에 몰려 있는지 찾고, 업무용이 맞는지 살펴 주세요.',
  plan: ['법인마다 카드 사용과 기준에 걸린 건 견주기', '어떤 유형이 많은지 나누기', '걸린 건이 몰린 분 찾기', '그분의 사용 내역 읽기', '동료의 사용과 견주기', '휴가 기록이나 같은 가맹점 맞춰 보기', '정산이 밀린 건 확인'],
  async run(q): Promise<Draft> {
    const word = q.period.label;
    // 카드 지표가 돈 적이 없는 법인에 알림이 없는 것은 '걸린 건이 없다'가 아니라 '아직 모른다'이다
    const judged = new Set(q.env.mart.all<{ code: string }>("SELECT DISTINCT entity_code AS code FROM kri_values WHERE indicator_id LIKE 'CRD-%' OR indicator_id = 'AI-CRD'").map((x) => x.code));
    const sure = (r: Use[]): boolean => r.some((x) => judged.has(x.entity_code));
    const use = await q.look<Use>({
      tool: 'compare_entities', title: `${word} 동안 쓴 법인카드에서 기준에 걸린 건을 ${q.single ? '셉니다' : '법인별로 셉니다'}`, as: '법인카드 사용과 기준에 걸린 건', needs: ['card_transactions.amount_krw'], keys: ['entity_code'], chart: { type: 'bar', x: '법인', y: ['걸린금액'], format: 'krw' },
      hints: { 사용건수: { label: '사용 건수', format: 'int' }, 사용금액: { label: '사용금액' }, 걸린건수: { label: '기준에 걸린 건수', format: 'int' }, 걸린금액: { label: '기준에 걸린 금액', format: 'krw' }, 비중: { label: '금액 비중', format: 'pct' } },
      sql: `WITH ${FLAGGED},
g AS (SELECT t.entity_code, count(*) AS n, sum(t.amount_krw) AS s FROM f JOIN card_transactions t ON t.entity_code = f.entity_code AND t.txn_id = f.ref_id WHERE ${q.within('t.used_at')} GROUP BY t.entity_code),
u AS (SELECT entity_code, count(*) AS n, sum(amount_krw) AS s FROM card_transactions WHERE ${q.within('used_at')} AND approval_status IS NOT '취소' GROUP BY entity_code)
SELECT e.entity_code, e.short_name AS 법인, u.n AS 사용건수, u.s AS 사용금액, coalesce((SELECT n FROM g WHERE g.entity_code = u.entity_code), 0) AS 걸린건수, coalesce((SELECT s FROM g WHERE g.entity_code = u.entity_code), 0) AS 걸린금액, round(100.0 * coalesce((SELECT s FROM g WHERE g.entity_code = u.entity_code), 0) / u.s, 1) AS 비중
FROM u JOIN entities e ON e.entity_code = u.entity_code WHERE u.s > 0 ORDER BY 걸린금액 DESC, 법인`,
      tell: (r) => {
        const n = sum(r, (x) => x.걸린건수);
        if (!r.length) return '이 기간에 쓴 법인카드가 없습니다.';
        if (!n && !sure(r)) return `${int(sum(r, (x) => x.사용건수))}건, ${josa(won(sum(r, (x) => x.사용금액)), '을', '를')} 썼습니다. 법인카드 지표로 점검한 적이 없어 기준에 걸린 건이 있는지는 아직 모릅니다.`;
        return `${int(sum(r, (x) => x.사용건수))}건, ${won(sum(r, (x) => x.사용금액))} 가운데 ${n ? `기준에 걸린 건은 ${int(n)}건, ${won(sum(r, (x) => x.걸린금액))}입니다.${r.length > 1 ? ` 걸린 금액은 ${josa(r[0].법인, '이', '가')} 가장 큽니다.` : ''}` : '기준에 걸린 건은 없습니다.'}`;
      },
    });
    const flagged = sum(use.rows, (x) => x.걸린건수);
    const known = flagged > 0 || sure(use.rows);
    const untold = use.rows.filter((x) => !x.걸린건수 && !judged.has(x.entity_code)).map((x) => x.법인);
    const limits = [...(untold.length ? [`${josa(names(untold), '은', '는')} 법인카드 지표로 점검한 기록이 없습니다. 기준에 걸린 건이 없다는 뜻은 아닙니다.`] : []), '영수증에 적힌 품목은 자료에 없어 무엇을 샀는지는 알 수 없습니다.', '기준에 걸렸다고 잘못 쓴 것은 아닙니다. 사용한 분의 설명을 듣기 전에는 업무용인지 아닌지 알 수 없습니다.', '담당자가 문제없다고 닫은 건은 빼고 셌습니다.'];

    let kind: Look<Kind> | null = null;
    let people: Look<Person> | null = null;
    if (flagged) {
      kind = await q.look<Kind>({
        tool: 'get_alerts', title: '어떤 유형이 많은지 나눕니다', as: '기준에 걸린 카드 사용의 유형', keys: ['indicator_id'], chart: { type: 'hbar', x: '유형', y: ['건수'], format: 'int' }, hints: { 건수: { format: 'int' }, 인원: { label: '쓴 사람 수', format: 'int' } },
        sql: `SELECT a.indicator_id, a.indicator_name AS 유형, count(*) AS 건수, count(DISTINCT t.entity_code || t.emp_id) AS 인원, sum(t.amount_krw) AS 금액 FROM risk_alerts a JOIN card_transactions t ON t.entity_code = a.entity_code AND t.txn_id = a.ref_id
WHERE a.ref_type = 'card_transactions' AND coalesce(a.verdict, '') NOT IN ('오탐', '예외승인') AND ${q.within('t.used_at')} GROUP BY a.indicator_id, a.indicator_name ORDER BY 건수 DESC, 금액 DESC`,
        tell: (r) => (r.length ? `${josa(r[0].유형, '이', '가')} ${r[0].건수}건으로 가장 많습니다.${r[1] ? ` 다음은 ${r[1].유형} ${r[1].건수}건입니다.` : ''}` : '유형을 나눌 건이 없습니다.'),
      });
      people = await q.look<Person>({
        title: '기준에 걸린 건이 누구에게 몰려 있는지 봅니다', why: '여러 사람이 한 건씩이면 규정 안내로 풀 일이고, 한 사람에게 여러 유형이 겹치면 그분의 설명을 들어야 합니다.', as: '기준에 걸린 건이 있는 분', needs: PERSON, keys: ['entity_code', 'emp_id'], chart: { type: 'hbar', x: '이름', y: ['걸린금액'], format: 'krw' },
        hints: { 걸린건수: { label: '기준에 걸린 건수', format: 'int' }, 걸린금액: { label: '기준에 걸린 금액', format: 'krw' }, 유형수: { label: '유형 수', format: 'int' }, 유형들: { label: '유형' } },
        sql: `WITH x AS MATERIALIZED (SELECT t.entity_code, t.emp_id, t.txn_id, t.amount_krw, a.indicator_name FROM risk_alerts a JOIN card_transactions t ON t.entity_code = a.entity_code AND t.txn_id = a.ref_id WHERE a.ref_type = 'card_transactions' AND coalesce(a.verdict, '') NOT IN ('오탐', '예외승인') AND ${q.within('t.used_at')}),
o AS (SELECT DISTINCT entity_code, emp_id, txn_id, amount_krw FROM x), p AS (SELECT entity_code, emp_id, count(*) AS n, sum(amount_krw) AS s FROM o GROUP BY entity_code, emp_id), k AS (SELECT entity_code, emp_id, count(DISTINCT indicator_name) AS c, group_concat(DISTINCT indicator_name) AS w FROM x GROUP BY entity_code, emp_id)
SELECT p.entity_code, p.emp_id, e.short_name AS 법인, w.emp_name AS 이름, w.position AS 직위, (SELECT d.dept_name FROM departments d WHERE d.entity_code = w.entity_code AND d.dept_code = w.dept_code) AS 부서, p.n AS 걸린건수, p.s AS 걸린금액, k.c AS 유형수, replace(k.w, ',', ', ') AS 유형들
FROM p JOIN k ON k.entity_code = p.entity_code AND k.emp_id = p.emp_id JOIN employees w ON w.entity_code = p.entity_code AND w.emp_id = p.emp_id JOIN entities e ON e.entity_code = p.entity_code ORDER BY 유형수 DESC, 걸린건수 DESC, 걸린금액 DESC LIMIT 30`,
        tell: (r) => (r.length ? `${r[0].법인}의 ${call(r[0].이름, r[0].직위)}${r[0].유형수 > 1 ? `에게 유형 ${r[0].유형수}가지, ${r[0].걸린건수}건이 겹쳐` : `에게 ${r[0].걸린건수}건이`} 있습니다.` : '사용한 분을 알 수 있는 건이 없습니다.'),
      });
    }

    const top = people?.rows[0];
    let txns: Look<Txn> | null = null;
    let mix: Look<Mix> | null = null;
    let leave: Look<Leave> | null = null;
    let shared: Look<Shared> | null = null;
    let grown: Look<Grown> | null = null;
    let sorts: Look<Sort> | null = null;
    let place = '';
    if (top) {
      const who = `t.entity_code = ${lit(top.entity_code)} AND t.emp_id = ${lit(top.emp_id)}`;
      const name = call(top.이름, top.직위);
      txns = await q.look<Txn>({
        title: `${josa(name, '이', '가')} 쓴 건을 하나씩 읽습니다`, why: `${top.유형수 > 1 ? '유형이 가장 여러 가지로 겹친' : '기준에 걸린 건이 많은'} 분입니다. 같은 때, 같은 곳에 몰려 있는지 봅니다.`, as: `${name}의 기준에 걸린 사용 건`, hints: { txn_id: { label: '사용번호' } }, chart: { type: 'table' },
        sql: `WITH ${FLAGGED} SELECT t.txn_id, t.used_at AS 사용일시, t.merchant_name AS 가맹점, t.merchant_category AS 업종, t.amount_krw AS 금액, t.purpose AS 목적, t.memo AS 메모, replace(f.kinds, ',', ', ') AS 유형 FROM f JOIN card_transactions t ON t.entity_code = f.entity_code AND t.txn_id = f.ref_id WHERE ${who} AND ${q.within('t.used_at')} ORDER BY t.used_at`,
        tell: (r) => { const by = busiest(r); const n = r.filter((x) => x.가맹점 === by).length; return r.length ? `${q.day(r[0].사용일시)}부터 ${q.day(r.at(-1)?.사용일시)}까지 ${r.length}건, ${won(sum(r, (x) => x.금액))}입니다.${!by ? '' : n > 1 ? ` ${by}에서 쓴 것이 ${n}건으로 가장 많습니다.` : ' 가맹점은 모두 다릅니다.'}` : '읽을 사용 건이 없습니다.'; },
      });
      // 팀장처럼 그 직무가 한 사람뿐이면 같은 직위와 견준다
      const peer = (q.env.mart.get<{ n: number }>("SELECT count(*) AS n FROM employees w JOIN employees x ON x.entity_code = w.entity_code AND x.job = w.job AND x.emp_id <> w.emp_id AND x.status = '재직' WHERE w.entity_code = :code AND w.emp_id = :emp", { code: top.entity_code, emp: top.emp_id })?.n ?? 0) > 0 ? { col: 'job', word: '직무' } : { col: 'position', word: '직위' };
      mix = await q.look<Mix>({
        title: `같은 ${peer.word}의 동료들은 어디에 썼는지 견줍니다`, why: '비슷한 자리에 있는 분이면 누구나 그렇게 쓰는지, 이분만 다른지 가려야 합니다.', as: `${josa(name, '과', '와')} 같은 ${peer.word} 동료의 업종별 사용금액`, of: [top.entity_code], needs: ['card_transactions.merchant_category', `employees.${peer.col}`, 'cards.emp_id'], chart: { type: 'bar', x: '업종', y: ['본인금액', '동료평균'], format: 'krw' },
        hints: { 본인금액: { label: '본인' }, 동료평균: { label: '동료 한 명 평균', format: 'krw' } },
        sql: `WITH m AS MATERIALIZED (SELECT w.entity_code, w.emp_id FROM employees w WHERE w.entity_code = ${lit(top.entity_code)} AND w.emp_id <> ${lit(top.emp_id)} AND w.status = '재직' AND w.${peer.col} = (SELECT ${peer.col} FROM employees WHERE entity_code = ${lit(top.entity_code)} AND emp_id = ${lit(top.emp_id)}) AND EXISTS (SELECT 1 FROM cards k WHERE k.entity_code = w.entity_code AND k.emp_id = w.emp_id)),
z AS (SELECT t.merchant_category AS c, t.amount_krw AS mine, 0 AS theirs FROM card_transactions t WHERE ${who} AND ${q.within('t.used_at')} AND t.approval_status IS NOT '취소' UNION ALL SELECT t.merchant_category, 0, t.amount_krw FROM m JOIN card_transactions t ON t.entity_code = m.entity_code AND t.emp_id = m.emp_id WHERE ${q.within('t.used_at')} AND t.approval_status IS NOT '취소')
SELECT c AS 업종, sum(mine) AS 본인금액, round(sum(theirs) * 1.0 / max(1, (SELECT count(*) FROM m)), 0) AS 동료평균 FROM z GROUP BY c ORDER BY 본인금액 DESC, 동료평균 DESC`,
        tell: (r) => {
          const [a, b] = [sum(r, (x) => x.본인금액), sum(r, (x) => x.동료평균)];
          const odd = maxBy(r.filter((x) => x.본인금액 > 0), (x) => x.본인금액 - x.동료평균);
          if (!b) return `같은 ${josa(peer.word, '으로', '로')} 볼 수 있는 동료의 사용을 찾지 못해 견주지 못했습니다.`;
          return `본인은 ${won(a)}, 동료는 한 명에 평균 ${josa(won(b), '을', '를')} 썼습니다.${odd && odd.본인금액 > odd.동료평균 ? ` ${odd.업종}에서 차이가 가장 큽니다.` : ''}`;
        },
      });
      if (txns.rows.some((x) => x.유형.includes('휴가'))) leave = await q.look<Leave>({
        title: '휴가 기록과 사용한 날짜를 맞춰 봅니다', why: '휴가 중 사용으로 잡힌 건이 있어, 휴가가 도중에 취소되지 않았는지 기록을 봅니다.', as: `${name}의 휴가와 그 기간의 카드 사용`, of: [top.entity_code], needs: ['leaves.emp_id', 'leaves.start_date', 'leaves.end_date'], chart: { type: 'table' }, hints: { 휴가종류: { label: '휴가' }, 사용건수: { label: '그 기간 사용 건수', format: 'int' }, 사용금액: { label: '그 기간 사용금액' } },
        sql: `SELECT l.leave_type AS 휴가종류, l.start_date AS 시작일, l.end_date AS 종료일, (SELECT count(*) FROM card_transactions t WHERE ${who} AND t.used_at >= l.start_date AND t.used_at < date(l.end_date, '+1 day') AND t.approval_status IS NOT '취소') AS 사용건수, (SELECT coalesce(sum(t.amount_krw), 0) FROM card_transactions t WHERE ${who} AND t.used_at >= l.start_date AND t.used_at < date(l.end_date, '+1 day') AND t.approval_status IS NOT '취소') AS 사용금액
FROM leaves l WHERE l.entity_code = ${lit(top.entity_code)} AND l.emp_id = ${lit(top.emp_id)} AND l.end_date >= ${lit(q.period.from)} AND l.start_date <= ${lit(q.period.to)} ORDER BY l.start_date`,
        tell: (r) => { const x = maxBy(r.filter((y) => y.사용건수 > 0), (y) => y.사용건수); return x ? `${q.day(x.시작일)}부터 ${q.day(x.종료일)}까지 ${x.휴가종류 ?? '휴가'}였고 그동안 ${x.사용건수}건, ${josa(won(x.사용금액), '을', '를')} 썼습니다.` : '이 기간에 등록된 휴가와 겹치는 사용은 없습니다.'; },
      });
      place = busiest(txns.rows) ?? '';
      if (place) shared = await q.look<Shared>({
        title: `${place}에서 다른 직원도 썼는지 봅니다`, why: '여럿이 쓰는 단골 가게라면 회식일 가능성이 크고, 한 사람만 쓰는 곳이면 까닭을 물어야 합니다.', as: `${place}에서 카드를 쓴 직원`, chart: { type: 'hbar', x: '이름', y: ['사용금액'], format: 'krw' }, hints: { 사용건수: { label: '사용 건수', format: 'int' } },
        sql: `SELECT w.emp_name AS 이름, w.position AS 직위, count(*) AS 사용건수, sum(t.amount_krw) AS 사용금액 FROM card_transactions t JOIN employees w ON w.entity_code = t.entity_code AND w.emp_id = t.emp_id WHERE t.entity_code = ${lit(top.entity_code)} AND t.merchant_name = ${lit(place)} AND ${q.within('t.used_at')} AND t.approval_status IS NOT '취소' GROUP BY t.emp_id ORDER BY 사용금액 DESC`,
        tell: (r) => (r.length > 1 ? `${r.length}명이 썼습니다. ${josa(call(r[0].이름, r[0].직위), '이', '가')} ${won(r[0].사용금액)}으로 가장 많습니다.` : r.length ? `이 법인에서는 ${josa(call(r[0].이름, r[0].직위), '이', '가')} 혼자 ${r[0].사용건수}번 썼습니다.` : '이 가맹점의 다른 사용은 없습니다.'),
      });
    } else if (use.rows.length) {
      const span = diffDays(q.period.from, q.period.to) + 1;
      const before = { from: addDays(q.period.from, -span), to: addDays(q.period.from, -1), label: '바로 앞 같은 기간' };
      grown = await q.look<Grown>({
        title: `${flagged || !known ? '' : '기준에 걸린 건이 없어, '}사용금액이 갑자기 늘어난 분이 있는지 봅니다`, as: '사용금액이 늘어난 분', needs: PERSON, keys: ['entity_code', 'emp_id'], chart: { type: 'bar', x: '이름', y: ['이번금액', '앞금액'], format: 'krw' }, hints: { 이번금액: { label: '이 기간' }, 앞금액: { label: '바로 앞 같은 기간' }, 늘어난금액: { label: '늘어난 금액' } },
        sql: `SELECT t.entity_code, t.emp_id, e.short_name AS 법인, w.emp_name AS 이름, w.position AS 직위, sum(CASE WHEN ${q.within('t.used_at')} THEN t.amount_krw ELSE 0 END) AS 이번금액, sum(CASE WHEN ${q.within('t.used_at', before)} THEN t.amount_krw ELSE 0 END) AS 앞금액, sum(CASE WHEN ${q.within('t.used_at')} THEN t.amount_krw ELSE -t.amount_krw END) AS 늘어난금액
FROM card_transactions t JOIN employees w ON w.entity_code = t.entity_code AND w.emp_id = t.emp_id JOIN entities e ON e.entity_code = t.entity_code WHERE t.used_at >= ${lit(before.from)} AND t.used_at < ${lit(addDays(q.period.to, 1))} AND t.approval_status IS NOT '취소' GROUP BY t.entity_code, t.emp_id HAVING 늘어난금액 > 0 ORDER BY 늘어난금액 DESC LIMIT 12`,
        tell: (r) => (r.length ? `${r[0].법인}의 ${josa(call(r[0].이름, r[0].직위), '이', '가')} 앞 기간보다 ${won(r[0].늘어난금액)} 더 썼습니다.` : '앞 기간보다 사용금액이 늘어난 분은 없습니다.'),
      });
      sorts = await q.look<Sort>({
        title: '어느 업종에 썼는지 나눕니다', why: '유흥주점이나 상품권처럼 규정에서 막아 둔 업종이 있는지 봅니다.', as: '업종별 사용금액', needs: ['card_transactions.merchant_category'], chart: { type: 'hbar', x: '업종', y: ['사용금액'], format: 'krw' }, hints: { 사용건수: { label: '사용 건수', format: 'int' } },
        sql: `SELECT merchant_category AS 업종, count(*) AS 사용건수, sum(amount_krw) AS 사용금액 FROM card_transactions WHERE ${q.within('used_at')} AND approval_status IS NOT '취소' GROUP BY merchant_category ORDER BY 사용금액 DESC`,
        tell: (r) => { const bad = r.filter(limited); return `${josa(r[0]?.업종 ?? '기타', '이', '가')} ${won(r[0]?.사용금액 ?? 0)}으로 가장 큽니다. ${bad.length ? `눈여겨볼 업종은 ${names(bad.map((x) => x.업종), '가지')}입니다.` : '유흥주점이나 상품권처럼 막아 둔 업종은 없습니다.'}`; },
      });
      await q.look<Row & { 때: string; 사용건수: number; 사용금액: number }>({
        title: '주말이나 늦은 밤에 쓴 건이 있는지 봅니다', as: '사용한 때', chart: { type: 'bar', x: '때', y: ['사용건수'], format: 'int' }, hints: { 때: { label: '사용한 때' }, 사용건수: { label: '사용 건수', format: 'int' } },
        sql: `SELECT CASE WHEN substr(used_at, 12) <= '00:00:00' THEN '시각을 모르는 사용' WHEN CAST(substr(used_at, 12, 2) AS INTEGER) >= 23 OR CAST(substr(used_at, 12, 2) AS INTEGER) < 5 THEN '밤 11시부터 새벽 5시' WHEN strftime('%w', used_at) IN ('0', '6') THEN '주말 낮과 저녁' ELSE '평일 낮과 저녁' END AS 때, count(*) AS 사용건수, sum(amount_krw) AS 사용금액 FROM card_transactions WHERE ${q.within('used_at')} AND approval_status IS NOT '취소' GROUP BY 때 ORDER BY 사용건수 DESC`,
        tell: (r) => { const known = r.filter((x) => x.때 !== '시각을 모르는 사용'); const odd = known.filter((x) => !x.때.startsWith('평일')); return !r.length ? '이 기간에 쓴 건이 없습니다.' : !known.length ? '받은 자료에 쓴 시각이 없어 나누지 못했습니다.' : odd.length ? `${odd.map((x) => `${josa(x.때, '이', '가')} ${x.사용건수}건`).join(', ')}입니다.${known && !flagged ? ' 알림이 된 건은 없습니다.' : ''}` : '모두 평일 낮과 저녁에 썼습니다.'; },
      });
    }

    /** 정산 상태와 영수증 가운데 받은 것. 받지 않은 쪽은 빠졌는지 알 수 없다 */
    const papers = [q.having('card_transactions.settlement_status').length ? '정산' : '', q.having('card_transactions.receipt_attached').length ? '영수증' : ''].filter(Boolean).join('이나 ');
    const unpaid = await q.look<Unpaid>({
      tool: 'compare_entities', title: `쓴 지 한 달이 넘은 5만 원 이상 사용에서 ${josa(papers || '정산이나 영수증', '이', '가')} 빠진 건을 셉니다`, as: '정산이 밀렸거나 영수증이 없는 5만 원 이상 사용', parts: { '정산이 밀린 건': ['card_transactions.settlement_status'], '영수증이 없는 건': ['card_transactions.receipt_attached'] }, keys: ['entity_code'], chart: { type: 'bar', x: '법인', y: ['미정산건수', '영수증없음'], format: 'int' },
      hints: { 미정산건수: { label: '정산이 밀린 건', format: 'int' }, 미정산금액: { label: '정산이 밀린 금액' }, 영수증없음: { label: '영수증 없는 건', format: 'int' }, 가장오래된날: { label: '가장 오래된 사용일', format: 'date' } },
      sql: `SELECT t.entity_code, e.short_name AS 법인, sum(t.settlement_status = '미정산') AS 미정산건수, sum(CASE WHEN t.settlement_status = '미정산' THEN t.amount_krw ELSE 0 END) AS 미정산금액, sum(t.receipt_attached = 0) AS 영수증없음, substr(min(t.used_at), 1, 10) AS 가장오래된날
FROM card_transactions t JOIN entities e ON e.entity_code = t.entity_code WHERE t.used_at >= ${lit(q.period.from)} AND t.used_at < ${lit(addDays(q.today, -30) < q.period.to ? addDays(q.today, -30) : addDays(q.period.to, 1))} AND t.approval_status IS NOT '취소' AND t.amount_krw >= 50000 AND (t.settlement_status = '미정산' OR t.receipt_attached = 0) GROUP BY t.entity_code ORDER BY 미정산건수 DESC, 영수증없음 DESC, 법인`,
      tell: (r) => (r.length ? `${owed(r)}${r.length > 1 ? ` ${names(r.map((x) => x.법인))}에서 나왔습니다.` : ''}` : `${josa(papers, '이', '가')} 빠진 건은 없습니다.`),
    });

    const refs = (code: string, ids: string[]) => ids.map((id) => ({ table: 'card_transactions', entity: code, id }));
    const mine = async (p: Person): Promise<string[]> => q.env.mart.all<{ id: string }>(`SELECT t.txn_id AS id FROM risk_alerts a JOIN card_transactions t ON t.entity_code = a.entity_code AND t.txn_id = a.ref_id WHERE a.ref_type = 'card_transactions' AND t.entity_code = :code AND t.emp_id = :emp AND t.used_at >= :from ORDER BY t.used_at DESC LIMIT 60`, { code: p.entity_code, emp: p.emp_id, from: q.period.from }).map((x) => x.id);
    const findings: AgentFinding[] = [];
    if (top && txns) {
      const l = leave?.rows.filter((x) => x.사용건수 > 0).sort((a, b) => b.사용건수 - a.사용건수)[0];
      const own = sum(mix?.rows ?? [], (x) => x.본인금액);
      const peers = sum(mix?.rows ?? [], (x) => x.동료평균);
      const alone = shared?.rows.length === 1;
      findings.push(finding(`${top.법인} ${top.부서 ?? ''} ${call(top.이름, top.직위)}${top.걸린건수 >= 5 ? `에게 기준에 걸린 사용 ${top.걸린건수}건이 몰려 있습니다` : `의 카드 사용 ${top.걸린건수}건을 확인해야 합니다`}`.replace(/ {2,}/g, ' '),
        `${top.유형수 > 1 ? `${top.유형들}까지 ${top.유형수}가지 유형` : `모두 ${top.유형들} 유형`}이고 합치면 ${won(top.걸린금액)}입니다. ${l ? `${q.day(l.시작일)}부터 ${q.day(l.종료일)}까지 ${l.휴가종류 ?? '휴가'} 기간에도 ${l.사용건수}건, ${josa(won(l.사용금액), '을', '를')} 썼습니다. ` : ''}${peers && own > peers * 1.3 ? `비슷한 자리의 동료는 한 명에 평균 ${josa(won(peers), '을', '를')} 썼는데 이분은 ${won(own)}입니다. ` : ''}${alone && shared && shared.rows[0].사용건수 > 1 ? `${josa(place, '은', '는')} 이 법인에서 이분만 쓴 곳입니다. ` : ''}거래처 접대나 급한 업무였을 수 있으므로 사용한 분의 설명과 영수증을 먼저 봅니다.`,
        top.유형수 > 1 || top.걸린건수 >= 5 ? 3 : 2, top.걸린금액, [...(people?.ids ?? []), ...txns.ids, ...(mix?.ids ?? []), ...(leave?.ids ?? []), ...(shared?.ids ?? [])], q.alertIds({ refs: refs(top.entity_code, txns.rows.map((x) => x.txn_id)), limit: 12 })));
      q.act(top.entity_code, 'CRD', 3, `${call(top.이름, top.직위)}에게 ${top.걸린건수}건의 영수증과 만난 상대, 사용 목적을 받아 확인하고, 개인 사용이 섞여 있으면 정산에서 뺍니다.`);
    }
    const next = people?.rows.slice(1).find((p) => p.걸린건수 >= 3);
    if (next) {
      findings.push(finding(`${next.법인} ${call(next.이름, next.직위)}에게도 ${next.걸린건수}건이 있습니다`, `${next.유형들} 유형이고 합치면 ${won(next.걸린금액)}입니다. ${next.유형수 > 1 ? '유형이 겹치므로 함께 확인합니다.' : '같은 유형이 되풀이되는 것이라 업무상 늘 있는 일인지부터 묻습니다.'}`, next.걸린건수 >= 5 ? 3 : 2, next.걸린금액, people?.ids ?? [], q.alertIds({ refs: refs(next.entity_code, await mine(next)), limit: 8 })));
      q.act(next.entity_code, 'CRD', 5, `${call(next.이름, next.직위)}의 카드 사용 ${next.걸린건수}건이 규정에 맞는지 확인합니다.`);
    }
    const common = kind?.rows[0];
    if (common) findings.push(finding(`가장 많은 유형은 ${common.유형}입니다`, `${common.인원 ? `${common.인원}명이 ${common.건수}건, ${josa(won(common.금액), '을', '를')} 썼습니다` : `모두 ${common.건수}건, ${won(common.금액)}입니다`}. ${!common.인원 ? '누가 썼는지는 받지 않아, 쓴 분부터 확인해야 합니다.' : common.인원 >= 4 ? '여러 사람에게서 나오므로 한 분씩 따지기보다 규정을 다시 안내하는 편이 낫습니다.' : common.인원 === 1 ? '모두 한 분이 쓴 것이라 그분의 업무 상황을 먼저 확인합니다.' : '쓴 분이 많지 않아 그분들의 업무 상황을 먼저 확인합니다.'}`, 2, common.금액, kind?.ids ?? [], q.alertIds({ indicators: [String(common.indicator_id)], since: q.period.from, limit: 8 })));
    if (grown?.rows.length) {
      const g = grown.rows[0];
      findings.push(finding(`${g.법인} ${call(g.이름, g.직위)}의 사용금액이 가장 많이 늘었습니다`, `이 기간에 ${josa(won(g.이번금액), '을', '를')} ${g.앞금액 ? `써서 바로 앞 같은 기간의 ${won(g.앞금액)}보다 ${won(g.늘어난금액)} 많습니다` : '썼고, 바로 앞 같은 기간에는 쓰지 않았습니다'}. ${known && !flagged ? '기준에 걸린 건은 없으므로 맡은 일이 바뀌었는지 정도만 확인하면 됩니다.' : '맡은 일이 바뀌었는지 확인하면 됩니다.'}`, 1, g.늘어난금액, grown.ids));
    }
    if (sorts?.rows.length && !flagged) findings.push(finding(`가장 많이 쓴 업종은 ${sorts.rows[0].업종}입니다`, `${int(sorts.rows[0].사용건수)}건, ${won(sorts.rows[0].사용금액)}입니다. ${sorts.rows[1] ? `다음은 ${sorts.rows[1].업종} ${won(sorts.rows[1].사용금액)}입니다. ` : ''}${sorts.rows.some(limited) ? '유흥주점이나 상품권처럼 눈여겨볼 업종도 조금 섞여 있어 근거 표를 함께 보면 좋습니다.' : `${q.among(sorts)}유흥주점이나 상품권처럼 눈여겨볼 업종에 쓴 건은 없습니다.`}`, 1, null, sorts.ids));
    if (unpaid.rows.length) {
      const u = unpaid.rows[0];
      findings.push(finding(`쓴 지 한 달이 넘었는데 ${josa(papers, '이', '가')} 빠진 건이 있습니다`, `5만 원 이상 쓴 것만 셌습니다. ${owed(unpaid.rows)} ${unpaid.rows.length > 1 ? `${names(unpaid.rows.map((x) => x.법인))}에서 나왔습니다. ` : ''}시간이 지나면 무엇에 썼는지 확인하기 어렵고 비용으로 인정받지 못할 수 있습니다.`, 2, sum(unpaid.rows, (x) => x.미정산금액) || null, unpaid.ids, q.alertIds({ indicators: ['CRD-08'], limit: 8 })));
      q.act(u.entity_code, 'CRD', 5, `${u.법인}에서 ${u.미정산건수 ? `정산이 밀린 ${u.미정산건수}` : `영수증이 없는 ${u.영수증없음}`}건의 영수증을 받고, 낼 수 없는 건은 까닭을 적어 둡니다.`);
    }
    if (!findings.length || (use.rows.length && !known)) findings.push(finding(!use.rows.length ? '이 기간에 쓴 법인카드가 없습니다' : known ? '기준에 걸린 카드 사용을 찾지 못했습니다' : '법인카드 지표로 아직 점검하지 않았습니다',
      !use.rows.length ? '카드 자료가 아직 들어오지 않았을 수도 있습니다. 마지막으로 받은 때는 데이터 연결 화면에서 볼 수 있습니다.'
        : known ? `${word} 동안 쓴 ${int(sum(use.rows, (x) => x.사용건수))}건 가운데 기준에 걸린 건은 없었습니다.${unpaid.ok ? ` ${josa(papers, '이', '가')} 빠진 건도 없었습니다.` : ''}`
          : `${word} 동안 쓴 ${int(sum(use.rows, (x) => x.사용건수))}건은 아직 기준과 맞춰 보지 않았습니다. 리스크 Pool에 법인카드 리스크를 담고 점검하면 기준에 걸린 건이 나옵니다.`,
      1, null, use.ids.length ? use.ids : (await q.count('card_transactions', '이 기간의 카드 사용을 셉니다', '이 기간의 카드 사용', q.within('t.used_at'))).ids));

    const biggest = use.rows[0];
    return {
      title: '법인카드 이상 사용 점검',
      headline: top ? `${top.법인} ${call(top.이름, top.직위)}의 법인카드 사용 ${top.걸린건수}건, ${josa(won(top.걸린금액), '이', '가')} ${top.유형수 > 1 ? `${top.유형수}가지 기준에 나뉘어 걸려` : '기준에 걸려'} 사용한 까닭을 확인해야 합니다.` : use.rows.length ? `${word} 동안 쓴 법인카드 ${int(sum(use.rows, (x) => x.사용건수))}건 ${flagged ? `가운데 ${int(flagged)}건이 기준에 걸렸습니다` : known ? '가운데 기준에 걸린 건은 없습니다' : '가운데 기준에 걸린 것이 있는지는 아직 점검하지 않았습니다'}.` : `${word} 동안 쓴 법인카드가 없습니다.`,
      summary: [
        use.rows.length ? `${word} 동안 법인카드로 ${int(sum(use.rows, (x) => x.사용건수))}건, ${josa(won(sum(use.rows, (x) => x.사용금액)), '을', '를')} 썼고 그 가운데 ${known && !flagged && untold.length ? '점검한 법인에서 ' : ''}기준에 걸린 건${known ? `은 ${flagged ? `${int(flagged)}건입니다` : '없습니다'}` : '이 있는지는 아직 점검하지 않았습니다'}.` : `${word} 동안 쓴 법인카드가 없습니다.`,
        ...(top ? [top.유형수 > 1 ? `${top.법인}의 ${call(top.이름, top.직위)}에게 가장 많은 유형이 겹쳐 있어 먼저 살폈습니다.` : `${top.법인}의 ${josa(call(top.이름, top.직위), '이', '가')} 쓴 ${top.걸린건수}건부터 살폈습니다.`] : []),
        ...(flagged && biggest && !q.single ? [`기준에 걸린 금액은 ${josa(biggest.법인, '이', '가')} ${won(biggest.걸린금액)}으로 가장 크고, 이 법인 사용금액의 ${pct(biggest.비중)}입니다.`] : []),
        ...(common ? [`유형으로는 ${josa(common.유형, '이', '가')} ${common.건수}건으로 가장 많습니다.`] : []),
        ...(sorts?.rows.length && !flagged ? [`가장 많이 쓴 업종은 ${sorts.rows[0].업종}입니다.`] : []),
        ...(unpaid.rows.length ? [`쓴 지 한 달이 넘은 5만 원 이상 사용 가운데 ${owed(unpaid.rows)}`] : unpaid.ok ? [`${q.among(unpaid)}소액을 빼면 쓴 지 한 달이 넘도록 ${josa(papers, '이', '가')} 빠진 건은 없습니다.`] : []),
      ],
      findings: findings.slice(0, 5), limits,
    };
  },
};

// ───────────── 계정과 권한 ─────────────
interface Alive extends Row { entity_code: string; account_id: string; emp_id: string; 법인: string; 이름: string; 직위: string | null; 시스템: string | null; 권한등급: string; 퇴사일: string; 지난날수: number; /** 접속 기록을 받지 않았으면 null */ 퇴사뒤접속: number | null; 퇴사뒤실패: number | null; 마지막접속: string | null }
interface Down extends Row { entity_code: string; log_id: string; emp_id: string | null; 법인: string; 이름: string | null; 시스템: string | null; 접속일시: string; 건수: number; 평소건수: number | null; 퇴사일: string | null }
/** 시스템 이름을 받지 않았으면 이름 없이 적는다 */
const from = (system: string | null, what: string): string => [system, what].filter(Boolean).join(' ');
interface Trace extends Row { 일시: string; 일: string; 대상: string | null; 건수: number | null }
interface Sod extends Row { entity_code: string; account_id: string; emp_id: string; 법인: string; 이름: string; 직위: string | null; 충돌권한: string; 까닭: string; 받은날: string; /** 작성자나 승인자를 받지 않았으면 null */ 혼자처리한지급: number | null }
interface Fail extends Row { entity_code: string; log_id: string; 법인: string; 이름: string | null; 시스템: string | null; 날짜: string; 실패횟수: number; 첫시각: string; 뒤이은로그인: string; 퇴사일: string | null }
/** 등급이나 마지막 로그인을 받지 않은 법인의 수는 null */
interface Priv extends Row { entity_code: string; 법인: string; 활성계정: number; 특권계정: number | null; 특권비중: number | null; 오래안쓴계정: number | null }

/** logged는 접속 기록을 받은 법인. 받지 않았으면 쓴 기록이 없는 것이 아니라 모르는 것이다 */
const usedAfter = (r: Alive[], logged: string[]): string => {
  const n = r.filter((x) => (x.퇴사뒤접속 ?? 0) > 0).length;
  const known = r.filter((x) => logged.includes(x.entity_code)).length;
  if (!n && !known) return '퇴사한 뒤에 썼는지는 접속 기록을 받지 않아 알 수 없습니다.';
  return n ? `${n < r.length ? `그 가운데 ${n}개는 ` : n > 1 ? '모두 ' : ''}퇴사한 뒤에 쓴 기록이 있습니다.` : `${known < r.length ? '접속 기록을 받은 법인에서는 ' : ''}퇴사한 뒤에 쓴 기록은 없습니다.`;
};

export const access: Book = {
  id: 'access', needs: 'user_accounts', title: '퇴직자 계정과 권한 점검', minutes: 3, days: 90,
  desc: '퇴사한 뒤에도 살아 있는 계정, 대량 다운로드, 함께 가지면 안 되는 권한, 로그인 실패를 차례로 봅니다.',
  goal: '퇴직한 분의 계정이 남아 있는지, 자료를 한꺼번에 내려받은 기록과 함께 가지면 안 되는 권한이 있는지 확인해 주세요.',
  plan: ['퇴사한 뒤에도 쓸 수 있는 계정 찾기', '한꺼번에 많이 내려받은 기록 보기', '가장 급한 건의 앞뒤 기록 맞추기', '함께 가지면 안 되는 권한 찾기', '로그인 실패가 몰린 계정 찾기', '특권 계정과 쓰지 않는 계정 세기'],
  async run(q): Promise<Draft> {
    const LOGS = ['access_logs.emp_id', 'access_logs.account_id', 'access_logs.accessed_at', 'access_logs.action'];
    const logged = q.having(...LOGS);
    const logs = (action: string): string => `CASE WHEN u.entity_code IN ${inList(logged)} THEN (SELECT count(*) FROM access_logs g WHERE g.entity_code = u.entity_code AND g.emp_id = u.emp_id AND g.account_id = u.account_id AND g.accessed_at >= date(w.resign_date, '+1 day') AND g.action ${action}) END`;
    const alive = await q.look<Alive>({
      title: '퇴사했는데 아직 쓸 수 있는 계정을 찾습니다', as: '퇴사한 분의 쓸 수 있는 계정', needs: ['user_accounts.status', 'user_accounts.emp_id', 'employees.resign_date'], parts: { '퇴사한 뒤에 쓴 기록': LOGS }, keys: ['entity_code', 'emp_id'], chart: { type: 'table' }, hints: { account_id: { label: '계정' }, 지난날수: { label: '퇴사 뒤 지난 날', format: 'days' }, 퇴사뒤접속: { label: '퇴사 뒤 쓴 기록', format: 'int' }, 퇴사뒤실패: { label: '퇴사 뒤 로그인 실패', format: 'int' }, 마지막접속: { label: '마지막 로그인' } },
      sql: `SELECT u.entity_code, u.account_id, u.emp_id, e.short_name AS 법인, w.emp_name AS 이름, w.position AS 직위, u.system_name AS 시스템, u.privilege AS 권한등급, w.resign_date AS 퇴사일, days_between(w.resign_date, ${lit(q.today)}) AS 지난날수, ${logs("<> '로그인실패'")} AS 퇴사뒤접속, ${logs("= '로그인실패'")} AS 퇴사뒤실패, u.last_login_date AS 마지막접속
FROM user_accounts u JOIN employees w ON w.entity_code = u.entity_code AND w.emp_id = u.emp_id JOIN entities e ON e.entity_code = u.entity_code WHERE u.status = '활성' AND w.resign_date < ${lit(q.today)} ORDER BY 퇴사뒤접속 DESC, 퇴사뒤실패 DESC, 지난날수 DESC`,
      tell: (r) => (r.length ? `계정 ${r.length}개가 남아 있습니다. ${usedAfter(r, logged)}` : '퇴사한 분의 계정은 모두 잠기거나 지워졌습니다.'),
    });
    const down = await q.look<Down>({
      title: `${q.period.label} 동안 자료를 한꺼번에 많이 내려받은 기록을 봅니다`, why: !alive.ok ? '퇴사한 분의 계정은 가려낼 수 없어, 자료를 내려받은 기록부터 봅니다.' : alive.rows.length ? '남아 있는 계정이 실제로 쓰였다면 자료를 내려받은 기록으로 드러납니다.' : '계정 관리는 괜찮아 보이므로, 재직 중인 분의 내려받기로 눈을 돌립니다.', as: '많이 내려받은 기록', needs: ['access_logs.accessed_at', 'access_logs.action', 'access_logs.record_count'], keys: ['entity_code', 'log_id', 'emp_id'], chart: { type: 'table' },
      hints: { 건수: { label: '내려받은 건수', format: 'int' }, 평소건수: { label: '이 법인의 평소 건수', format: 'int' } },
      sql: `WITH k AS (SELECT entity_code, record_count, row_number() OVER (PARTITION BY entity_code ORDER BY record_count) AS i, count(*) OVER (PARTITION BY entity_code) AS c FROM access_logs WHERE action = '다운로드'), m AS MATERIALIZED (SELECT entity_code, record_count AS n FROM k WHERE i = (c + 1) / 2)
SELECT g.entity_code, g.log_id, g.emp_id, e.short_name AS 법인, ${emp('g.emp_id')} AS 이름, g.system_name AS 시스템, g.accessed_at AS 접속일시, g.record_count AS 건수, (SELECT m.n FROM m WHERE m.entity_code = g.entity_code) AS 평소건수, (SELECT w.resign_date FROM employees w WHERE w.entity_code = g.entity_code AND w.emp_id = g.emp_id) AS 퇴사일
FROM access_logs g JOIN entities e ON e.entity_code = g.entity_code WHERE g.action = '다운로드' AND ${q.within('g.accessed_at')} ORDER BY g.record_count DESC LIMIT 15`,
      tell: (r) => { const x = r[0]; return x ? `가장 많은 것은 ${x.법인} ${josa(x.이름 ?? '이름을 알 수 없는 분', '이', '가')} ${dateTimeKo(x.접속일시, q.today)}에 내려받은 ${int(x.건수)}건입니다.${x.평소건수 ? ` 이 법인에서는 보통 ${int(x.평소건수)}건쯤 받습니다.` : ''}` : '내려받은 기록이 없습니다.'; },
    });
    const big = down.rows.find((x) => x.건수 >= 5000);
    const after = !!big?.퇴사일 && big.접속일시.slice(0, 10) > big.퇴사일;
    const used = alive.rows.find((x) => (x.퇴사뒤접속 ?? 0) > 0) ?? alive.rows[0];
    // 누구의 계정인지 받지 않은 기록은 앞뒤를 맞춰 볼 수 없다
    const focus = big?.emp_id ? { code: big.entity_code, emp: big.emp_id, name: big.이름 ?? '이 계정', why: '평소보다 훨씬 많은 자료를 받은 건이라, 그 앞뒤에 무슨 일이 있었는지 맞춰 봅니다.' } : used ? { code: used.entity_code, emp: used.emp_id, name: used.이름, why: '가장 먼저 닫아야 할 계정이라, 퇴사 앞뒤의 기록을 봅니다.' } : null;
    let trace: Look<Trace> | null = null;
    if (focus) {
      const at = `entity_code = ${lit(focus.code)} AND emp_id = ${lit(focus.emp)}`;
      const open = q.env.mart.all<{ s: string }>("SELECT system_name AS s FROM user_accounts WHERE entity_code = :code AND emp_id = :emp AND status = '활성' AND system_name IS NOT NULL ORDER BY system_name", { code: focus.code, emp: focus.emp }).map((x) => x.s);
      trace = await q.look<Trace>({
        title: `${focus.name} 계정의 기록을 시간순으로 맞춰 봅니다`, why: focus.why, as: `${focus.name} 계정에 얽힌 기록`, chart: { type: 'table' }, hints: { 일: { label: '있었던 일' }, 건수: { format: 'int' } },
        sql: `SELECT 일시, 일, 대상, 건수 FROM (SELECT resign_date AS 일시, '퇴사' AS 일, NULL AS 대상, NULL AS 건수 FROM employees WHERE ${at} AND resign_date IS NOT NULL
  UNION ALL SELECT accessed_at, action, system_name, record_count FROM access_logs WHERE ${at}
  UNION ALL SELECT max(used_at), '법인카드 마지막 사용', max(merchant_name), count(*) FROM card_transactions WHERE ${at} HAVING count(*) > 0
  UNION ALL SELECT last_login_date, '마지막 로그인', system_name || ' (' || status || ')', NULL FROM user_accounts WHERE ${at} AND last_login_date IS NOT NULL) ORDER BY 일시 DESC`,
        tell: (r) => `${r.length}개의 기록을 찾았습니다. ${open.length ? `지금도 쓸 수 있는 시스템은 ${names(open)}입니다.` : q.having('user_accounts.status', 'user_accounts.emp_id', 'user_accounts.system_name').includes(focus.code) ? '지금 쓸 수 있는 계정은 없습니다.' : ''}`.trim(),
      });
    }

    const SIGNED = ['payments.created_by', 'payments.approved_by'];
    const signed = q.having(...SIGNED);
    const sod = await q.look<Sod>({
      title: '한 계정에 함께 주면 안 되는 권한이 있는지 봅니다', why: '거래처를 만들고 돈까지 보낼 수 있으면 중간에서 확인할 사람이 없습니다.', as: '함께 가지면 안 되는 권한을 가진 계정', needs: ['sod_rules.role_a', 'sod_rules.role_b', 'user_roles.role_name', 'user_accounts.status'], parts: { '그 계정이 혼자 처리한 지급': SIGNED }, keys: ['entity_code', 'emp_id'], chart: { type: 'table' }, hints: { account_id: { label: '계정' }, 충돌권한: { label: '함께 가진 권한' }, 까닭: { label: '왜 나눠야 하는가' }, 받은날: { label: '둘 다 갖게 된 날', format: 'date' }, 혼자처리한지급: { label: '혼자 작성하고 승인한 지급', format: 'int' } },
      sql: `SELECT x.entity_code, x.account_id, u.emp_id, e.short_name AS 법인, coalesce(${emp('u.emp_id')}, x.account_id) AS 이름, (SELECT w.position FROM employees w WHERE w.entity_code = u.entity_code AND w.emp_id = u.emp_id) AS 직위, min(s.role_a || ', ' || s.role_b) AS 충돌권한, min(s.risk_desc) AS 까닭, max(max(x.granted_date, y.granted_date)) AS 받은날, CASE WHEN u.entity_code IN ${inList(signed)} THEN (SELECT count(*) FROM payments p WHERE p.entity_code = u.entity_code AND ${q.within('p.paid_at')} AND p.created_by = u.emp_id AND p.approved_by = u.emp_id) END AS 혼자처리한지급
FROM sod_rules s JOIN user_roles x ON x.role_name = s.role_a JOIN user_roles y ON y.entity_code = x.entity_code AND y.account_id = x.account_id AND y.role_name = s.role_b JOIN user_accounts u ON u.entity_code = x.entity_code AND u.account_id = x.account_id AND u.status = '활성' JOIN entities e ON e.entity_code = x.entity_code
GROUP BY x.entity_code, x.account_id ORDER BY 혼자처리한지급 DESC, 받은날 DESC`,
      tell: (r) => (r.length ? `${names(r.map((x) => x.법인))}에서 계정 ${r.length}개를 찾았습니다. ${r[0].혼자처리한지급 ? `${josa(r[0].이름, '은', '는')} 실제로 지급 ${r[0].혼자처리한지급}건을 혼자 처리했습니다.` : r.some((x) => signed.includes(x.entity_code)) ? '이 권한으로 지급을 혼자 처리한 기록은 없습니다.' : ''}`.trim() : '함께 가지면 안 되는 권한을 가진 계정은 없습니다.'),
    });
    const fail = await q.look<Fail>({
      title: '하루에 로그인 실패가 몰린 계정을 찾습니다', as: '로그인 실패가 몰린 날', needs: ['access_logs.action', 'access_logs.account_id', 'access_logs.accessed_at'], keys: ['entity_code', 'log_id'], chart: { type: 'hbar', x: '이름', y: ['실패횟수'], format: 'int' }, hints: { 실패횟수: { label: '실패 횟수', format: 'int' }, 뒤이은로그인: { label: '한 시간 안에 로그인 성공' } },
      sql: `WITH d AS MATERIALIZED (SELECT entity_code, account_id, max(emp_id) AS emp_id, max(system_name) AS system_name, substr(accessed_at, 1, 10) AS day, count(*) AS n, min(accessed_at) AS a, max(accessed_at) AS b, min(log_id) AS log_id FROM access_logs WHERE action = '로그인실패' AND ${q.within('accessed_at')} GROUP BY entity_code, account_id, day HAVING n >= 10)
SELECT d.entity_code, d.log_id, e.short_name AS 법인, (SELECT w.emp_name FROM employees w WHERE w.entity_code = d.entity_code AND w.emp_id = d.emp_id) AS 이름, d.system_name AS 시스템, d.day AS 날짜, d.n AS 실패횟수, d.a AS 첫시각, CASE WHEN EXISTS (SELECT 1 FROM access_logs g WHERE g.entity_code = d.entity_code AND g.account_id = d.account_id AND g.action = '로그인' AND g.accessed_at > d.b AND g.accessed_at <= datetime(d.b, '+1 hour')) THEN '있음' ELSE '없음' END AS 뒤이은로그인, (SELECT w.resign_date FROM employees w WHERE w.entity_code = d.entity_code AND w.emp_id = d.emp_id AND w.resign_date < d.day) AS 퇴사일
FROM d JOIN entities e ON e.entity_code = d.entity_code ORDER BY d.n DESC`,
      tell: (r) => { const hit = r.filter((x) => x.뒤이은로그인 === '있음'); return r.length ? `하루 열 번 이상 실패한 경우가 ${r.length}번 있습니다. ${hit.length ? `그 가운데 ${hit.length}번은 곧이어 로그인에 성공했습니다.` : '곧이어 로그인에 성공한 기록은 없습니다.'}` : '하루 열 번 이상 실패한 계정은 없습니다.'; },
    });
    const priv = await q.look<Priv>({
      tool: 'compare_entities', title: '특권 계정과 90일 넘게 쓰지 않은 계정을 셉니다', as: '계정 관리 상태', needs: ['user_accounts.status'], parts: { '특권 계정': ['user_accounts.privilege'], '오래 쓰지 않은 계정': ['user_accounts.last_login_date'] }, keys: ['entity_code'], chart: { type: 'hbar', x: '법인', y: ['특권비중'], format: 'pct' }, hints: { 활성계정: { label: '쓸 수 있는 계정', format: 'int' }, 특권계정: { label: '특권 계정', format: 'int' }, 특권비중: { label: '특권 계정 비중', format: 'pct' }, 오래안쓴계정: { label: '오래 쓰지 않은 계정', format: 'int' } },
      sql: `SELECT u.entity_code, e.short_name AS 법인, count(*) AS 활성계정, sum(u.privilege = '특권') AS 특권계정, round(100.0 * sum(u.privilege = '특권') / count(*), 1) AS 특권비중, CASE WHEN u.entity_code IN ${inList(q.having('user_accounts.last_login_date'))} THEN sum(coalesce(u.last_login_date, u.created_date) < ${lit(addDays(q.today, -90))}) END AS 오래안쓴계정 FROM user_accounts u JOIN entities e ON e.entity_code = u.entity_code WHERE u.status = '활성' GROUP BY u.entity_code ORDER BY 특권비중 DESC, 법인`,
      tell: (r) => (r.length ? [
        r[0].특권비중 == null ? '' : r.length > 1 ? `특권 계정 비중은 ${josa(r[0].법인, '이', '가')} ${pct(r[0].특권비중)}로 가장 높습니다.` : `특권 계정 비중은 ${pct(r[0].특권비중)}입니다.`,
        r.every((x) => x.오래안쓴계정 == null) ? '' : `오래 쓰지 않은 계정은 ${sum(r, (x) => x.오래안쓴계정) ? `${int(sum(r, (x) => x.오래안쓴계정))}개입니다` : '없습니다'}.`,
      ].filter(Boolean).join(' ') || `쓸 수 있는 계정은 ${int(sum(r, (x) => x.활성계정))}개입니다.` : '쓸 수 있는 계정이 없습니다.'),
    });

    const findings: AgentFinding[] = [];
    if (big) {
      const days = after && big.퇴사일 ? diffDays(big.퇴사일, big.접속일시.slice(0, 10)) : 0;
      const hour = Number(big.접속일시.slice(11, 13));
      findings.push(finding(after ? `${big.법인}에서 퇴사한 분의 계정으로 자료 ${int(big.건수)}건이 내려받아졌습니다` : `${big.법인}에서 자료 ${int(big.건수)}건을 한 번에 내려받은 기록이 있습니다`,
        `${after ? `${josa(big.이름 ?? '이 직원', '은', '는')} ${q.day(big.퇴사일)}에 퇴사했는데, ${days}일 뒤인 ` : `${big.이름 ?? '이 직원'}의 계정으로 `}${dateTimeKo(big.접속일시, q.today)}에 ${from(big.시스템, '자료')}를 내려받은 기록이 있습니다. ${hasTime(big.접속일시) && (hour < 6 || hour >= 22) ? '업무 시간이 아닌 밤에 있었던 일입니다. ' : ''}${big.평소건수 ? `이 법인에서 한 번에 받는 자료는 보통 ${int(big.평소건수)}건쯤입니다. ` : ''}본인이 썼는지, 다른 사람이 계정을 썼는지는 접속 기록만으로 알 수 없습니다. 개인정보가 들어 있다면 신고 기한이 있어 가장 먼저 확인합니다.`,
        4, null, [...down.ids, ...(trace?.ids ?? []), ...(after ? alive.ids : [])], q.alertIds({ refs: [{ table: 'access_logs', entity: big.entity_code, id: big.log_id }, ...alive.rows.filter((x) => x.emp_id === big.emp_id && x.entity_code === big.entity_code).map((x) => ({ table: 'user_accounts', entity: x.entity_code, id: x.account_id }))] })));
      q.act(big.entity_code, 'ITG', 1, `${big.이름 ?? '해당'} 계정을 바로 잠그고 접속 기록을 보존한 뒤, 내려받은 ${int(big.건수)}건에 개인정보가 있는지 확인해 신고할 일인지 정합니다.`);
    }
    const rest = alive.rows.filter((x) => !(big && x.entity_code === big.entity_code && x.emp_id === big.emp_id));
    if (rest.length) {
      const old = maxBy(rest, (x) => x.지난날수)!;
      findings.push(finding(`퇴사한 분의 계정 ${rest.length}개가 ${big && after ? '더 ' : ''}살아 있습니다`, `${rest.length > 1 ? `${names(rest.map((x) => x.법인))}입니다. 가장 오래된 것은 ` : ''}${old.법인} ${old.이름}의 ${from(old.시스템, '계정')}으로, 퇴사한 지 ${old.지난날수}일이 지났습니다. ${rest.some((x) => (x.퇴사뒤접속 ?? 0) > 0) ? `퇴사한 뒤에 쓴 기록${rest.length > 1 ? '이 있는 계정도 섞여' : '이'} 있습니다.` : !rest.some((x) => logged.includes(x.entity_code)) ? '퇴사한 뒤에 썼는지는 접속 기록을 받지 않아 알 수 없습니다.' : rest.some((x) => (x.퇴사뒤실패 ?? 0) > 0) ? `퇴사한 뒤에 쓴 기록은 없지만, 누군가 들어오려다 실패한 기록${rest.length > 1 ? '이 있는 계정이 섞여' : '이'} 있습니다.` : '퇴사한 뒤에 쓴 기록은 아직 없지만, 계정이 살아 있어 회사 자료를 볼 수 있을지도 모릅니다.'}`, 3, null, alive.ids, q.alertIds({ refs: rest.map((x) => ({ table: 'user_accounts', entity: x.entity_code, id: x.account_id })) })));
      q.act(old.entity_code, 'ITG', 1, `${names(rest.map((x) => x.이름), '명')}의 계정 ${rest.length}개를 잠그고, 퇴사 처리와 계정 정리가 같은 날 끝나게 절차를 잇습니다.`);
    }
    if (sod.rows.length) {
      const s = sod.rows[0];
      findings.push(finding(`함께 가지면 안 되는 권한을 가진 계정이 ${sod.rows.length}개 있습니다`, `${names(sod.rows.map((x) => `${x.법인} ${x.이름}`), '명')}입니다. ${josa(s.이름, '은', '는')} ${josa(s.충돌권한.split(', ').map((x, i) => (i ? x : josa(x, '과', '와'))).join(' '), '을', '를')} 함께 갖고 있습니다. ${s.까닭 ? `${s.까닭.replace(/[.]$/, '')}. ` : ''}${s.혼자처리한지급 ? `실제로 지급 ${s.혼자처리한지급}건을 혼자 작성하고 승인했습니다.` : signed.includes(s.entity_code) ? `${q.period.label} 동안 지급을 혼자 처리한 기록은 없습니다.` : ''}`.trim(), 3, null, sod.ids, q.alertIds({ refs: sod.rows.map((x) => ({ table: 'user_accounts', entity: x.entity_code, id: x.account_id })), limit: 8 })));
      q.act(s.entity_code, 'ITG', 5, `${call(s.이름, s.직위)}의 권한 가운데 하나를 거두거나, 남겨 둘 까닭과 대신할 점검 방법을 문서로 남깁니다.`);
    }
    if (fail.rows.length) {
      const f = fail.rows[0];
      findings.push(finding(`${f.법인} ${f.이름 ?? '한'} 계정에서 하루에 로그인을 ${f.실패횟수}번 실패했습니다`, `${dateTimeKo(f.첫시각, q.today)}부터 ${f.시스템 ?? '이 시스템'}에 들어오려다 실패한 기록입니다.${fail.rows.length > 1 ? ` 하루 열 번 이상 실패한 경우는 모두 ${fail.rows.length}번입니다.` : ''} ${f.퇴사일 ? `${q.day(f.퇴사일)}에 퇴사한 분의 계정입니다. ` : ''}${f.뒤이은로그인 === '있음' ? '바로 뒤에 로그인에 성공했으므로 본인이 맞는지 꼭 확인해야 합니다.' : `${f.퇴사일 ? '본인이 다시 들어오려 한' : '비밀번호를 잊은'} 것일 수도 있고, 밖에서 비밀번호를 맞혀 보는 시도일 수도 있습니다.`}`, f.뒤이은로그인 === '있음' ? 4 : 3, null, fail.ids, q.alertIds({ refs: fail.rows.map((x) => ({ table: 'access_logs', entity: x.entity_code, id: x.log_id })) })));
      q.act(f.entity_code, 'ITG', 2, `${f.이름 ?? '해당'} ${f.퇴사일 ? '계정으로 누가 들어오려 했는지 접속한 곳을 확인합니다.' : '계정의 비밀번호를 바꾸고, 본인이 시도한 것인지 확인합니다.'}`);
    }
    const idle = sum(priv.rows, (x) => x.오래안쓴계정);
    const high = priv.rows.filter((x) => (x.특권비중 ?? 0) >= 8);
    if ((idle || high.length) && findings.length < 5) findings.push(finding(high.length ? `${names(high.map((x) => x.법인))}의 특권 계정 비중이 높습니다` : `90일 넘게 쓰지 않은 계정이 ${idle}개 있습니다`, `${high.length ? `${josa(high[0].법인, '은', '는')} 쓸 수 있는 계정 ${int(high[0].활성계정)}개 가운데 ${high[0].특권계정}개, ${pct(high[0].특권비중)}가 특권 계정입니다. ` : ''}${idle ? `90일 넘게 로그인하지 않은 계정은 모두 ${idle}개입니다. 휴직처럼 까닭이 있는 계정만 남기고 잠그면 됩니다.` : '꼭 필요한 사람에게만 남아 있는지 확인하면 됩니다.'}`, 2, null, priv.ids, q.alertIds({ indicators: ['ITG-06', 'ITG-03'], limit: 6 })));
    const clear = [alive.ok ? '퇴사한 분의 계정' : '', down.ok ? '대량 다운로드' : '', sod.ok ? '함께 가지면 안 되는 권한' : '', fail.ok ? '몰린 로그인 실패' : ''].filter(Boolean);
    if (!findings.length) {
      const seen = priv.ids.length ? priv.ids : (await q.count('user_accounts', '받은 계정을 셉니다', '받은 계정', '1 = 1')).ids;
      findings.push(clear.length ? finding('바로 손봐야 할 계정을 찾지 못했습니다', `${josa(clear.join(', '), '을', '를')} ${clear.length > 1 ? '모두 ' : ''}봤지만 ${q.among({ partial: [alive, down, sod, fail].some((x) => x.partial) })}해당하는 건이 없었습니다.`, 1, null, seen)
        : finding('계정에 문제가 있는지 볼 수 없었습니다', `계정의 상태, 권한, 접속 기록을 받지 않았습니다. ${LINKABLE}`, 1, null, seen));
    }

    return {
      title: '퇴직자 계정과 권한 점검',
      headline: big ? (after && big.퇴사일 ? `${big.법인}에서 퇴사한 지 ${diffDays(big.퇴사일, big.접속일시.slice(0, 10))}일 지난 ${big.이름 ?? '직원'}의 계정으로 ${from(big.시스템, '자료')} ${int(big.건수)}건이 내려받아졌습니다.` : `${big.법인}에서 ${big.이름 ?? '한 직원'}의 계정으로 ${from(big.시스템, '자료')} ${int(big.건수)}건을 한 번에 내려받았습니다.`) : alive.rows.length ? `퇴사한 분의 계정 ${alive.rows.length}개가 아직 살아 있어 바로 잠가야 합니다.` : sod.rows.length ? `함께 가지면 안 되는 권한을 가진 계정이 ${sod.rows.length}개 있습니다.` : fail.rows.length ? `하루에 로그인을 ${fail.rows[0].실패횟수}번 실패한 계정이 있어 확인해야 합니다.` : !clear.length ? '계정의 상태와 권한, 접속 기록을 받지 않아 살펴보지 못했습니다.' : alive.ok ? '퇴직자 계정과 권한에서 바로 손봐야 할 것은 찾지 못했습니다.' : '받은 계정 자료에서 바로 손봐야 할 것은 찾지 못했습니다.',
      summary: [
        ...(alive.rows.length ? [`퇴사했지만 아직 쓸 수 있는 계정은 ${alive.rows.length}개이고, ${usedAfter(alive.rows, logged)}`] : alive.ok ? [`${q.among(alive)}퇴사한 분의 계정은 모두 정리돼 있습니다.`] : []),
        ...(big ? [`가장 급한 것은 ${josa(int(big.건수), '건', '건')}을 한 번에 내려받은 기록입니다.`] : down.rows.length ? [`${q.among(down)}평소보다 훨씬 많은 자료를 한꺼번에 내려받은 기록은 없습니다.`] : []),
        ...(sod.rows.length ? [`함께 가지면 안 되는 권한을 가진 계정은 ${sod.rows.length}개입니다.`] : sod.ok ? [`${q.among(sod)}함께 가지면 안 되는 권한을 가진 계정은 없습니다.`] : []),
        ...(fail.rows.length ? [`로그인 실패가 하루 열 번 이상 몰린 경우는 ${fail.rows.length}번입니다.`] : fail.ok ? [`${q.among(fail)}로그인 실패가 몰린 계정은 없습니다.`] : []),
        ...(idle ? [`90일 넘게 쓰지 않은 계정도 ${idle}개 남아 있습니다.`] : []),
      ],
      findings: findings.slice(0, 5),
      limits: ['사내 시스템의 접속 기록만 봤습니다. 이메일이나 이동식 저장장치로 나간 자료는 알 수 없습니다.', '인수인계 때문에 회사가 계정을 잠시 남겨 둔 것일 수도 있습니다. 승인 기록이 있으면 정상입니다.'],
    };
  },
};
