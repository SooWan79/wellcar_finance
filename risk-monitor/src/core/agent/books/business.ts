// 사업의 숫자를 살피는 절차 셋: 분기 말 매출과 채권, 재고와 폐기, 해외법인 비교
import type { Row } from '../../db/types.ts';
import { dec, int, josa, monthKo, pct, won } from '../../format.ts';
import type { AgentFinding } from '../../api/contract.ts';
import { addDays, addMonths, monthEnd, monthOf, monthStart } from '../../time.ts';
import { LINKABLE, because, finding, inList, lit } from '../inquiry.ts';
import type { Draft, Inquiry, Look } from '../inquiry.ts';
import { METRIC_SQL, VALUE_SQL, customerName, maxBy, names, ofWhich, sum, valued, vendorName } from '../say.ts';
import type { Book } from './book.ts';

const OPEN = (a: string): string => `(${a}.amount_krw - coalesce(${a}.collected_krw, 0))`;

// ───────────── 분기 말 매출과 채권 ─────────────
interface Tail extends Row { entity_code: string; 법인: string; 분기매출: number; 마지막닷새매출: number; 비중: number; 앞분기비중: number | null }
interface Back extends Row { entity_code: string; 법인: string; 마지막닷새매출: number; 반품금액: number; 반품건수: number; 반품률: number }
interface Cust extends Row { entity_code: string; customer_id: string; 고객: string; 매출건수: number; 매출금액: number; 반품금액: number; 특수관계: string }
interface Flow extends Row { 월: string; 매출: number; 반품: number; 수금: number }
interface Over extends Row { entity_code: string; customer_id: string; 법인: string; 고객: string; 받지못한금액: number; 여신한도: number; 한도대비: number; 신용등급: string | null }
interface Aging extends Row { entity_code: string; 법인: string; 기한전: number; 석달안: number; 석달넘음: number; 석달넘은건수: number }
interface Early extends Row { entity_code: string; ar_id: string; 법인: string; 고객: string; 매출일: string; 출하일: string; 매출금액: number }
interface Cut extends Row { entity_code: string; so_no: string; 법인: string; 고객: string; 수주일: string; 할인율: number; 수주금액: number; 영업담당: string | null }
/** ', 3억 원'. 금액을 받지 않았으면 적지 않는다 */
const given = (r: Cut[]): string => (sum(r, (x) => x.수주금액) ? `, ${won(sum(r, (x) => x.수주금액))}` : '');
const TAIL_DAYS = 5;
const RETURN_DAYS = 60;

/** 그날까지 끝난 가장 가까운 분기의 마지막 날 */
function quarterEnd(d: string): string {
  const m = Number(d.slice(5, 7));
  const last = `${d.slice(0, 4)}-${String(Math.ceil(m / 3) * 3).padStart(2, '0')}`;
  return monthEnd(last) <= d ? monthEnd(last) : monthEnd(addMonths(last, -3));
}

export const revenue: Book = {
  id: 'revenue', needs: 'ar_invoices', title: '분기 말 매출과 채권 진단', minutes: 4, days: 180,
  desc: '분기 마지막 며칠에 몰린 매출이 다음 분기에 반품으로 돌아왔는지, 받지 못한 돈이 어디에 쌓였는지 봅니다.',
  goal: '분기 말에 매출이 몰린 법인이 있는지, 그 매출이 반품이나 연체로 이어졌는지 진단해 주세요.',
  plan: ['분기 말에 몰린 매출 견주기', '그 매출이 반품됐는지 보기', '매출이 몰린 고객 찾기', '그 고객의 매출과 반품 흐름 보기', '여신 한도를 넘은 고객 찾기', '오래 받지 못한 돈 나누기', '출하보다 앞서 잡은 매출 찾기', '승인 없는 할인 보기'],
  async run(q): Promise<Draft> {
    const end = quarterEnd(q.period.to);
    const start = monthStart(addMonths(monthOf(end), -2));
    const label = `${end.slice(0, 4) === q.today.slice(0, 4) ? '' : `${end.slice(0, 4)}년 `}${Number(end.slice(5, 7)) / 3}분기`;
    const from = addDays(end, 1 - TAIL_DAYS);
    const isTail = (c: string): string => `${c} BETWEEN ${lit(from)} AND ${lit(end)}`;
    const until = addDays(end, RETURN_DAYS) < q.today ? addDays(end, RETURN_DAYS) : q.today;
    const before = `(${[1, 2, 3].map((n) => { const e = monthEnd(addMonths(monthOf(end), -3 * n)); return `(a.revenue_date BETWEEN ${lit(addDays(e, 1 - TAIL_DAYS))} AND ${lit(e)})`; }).join(' OR ')})`;
    const SALES = ['ar_invoices.revenue_date', 'ar_invoices.amount_krw'];
    const tail = await q.look<Tail>({
      tool: 'compare_entities', title: `${label} 매출이 마지막 닷새에 얼마나 몰렸는지 ${q.single ? '봅니다' : '법인끼리 견줍니다'}`, as: `${label} 마지막 닷새의 매출`, needs: SALES, keys: ['entity_code'], chart: { type: 'bar', x: '법인', y: ['비중', '앞분기비중'], format: 'pct' },
      hints: { 분기매출: { label: '분기 매출' }, 마지막닷새매출: { label: '마지막 닷새 매출' }, 비중: { label: '마지막 닷새 비중', format: 'pct' }, 앞분기비중: { label: '앞선 세 분기 평균 비중', format: 'pct' } },
      sql: `SELECT a.entity_code, e.short_name AS 법인, sum(CASE WHEN a.revenue_date BETWEEN ${lit(start)} AND ${lit(end)} THEN a.amount_krw ELSE 0 END) AS 분기매출, sum(CASE WHEN ${isTail('a.revenue_date')} THEN a.amount_krw ELSE 0 END) AS 마지막닷새매출,
  round(100.0 * sum(CASE WHEN ${isTail('a.revenue_date')} THEN a.amount_krw ELSE 0 END) / nullif(sum(CASE WHEN a.revenue_date BETWEEN ${lit(start)} AND ${lit(end)} THEN a.amount_krw ELSE 0 END), 0), 1) AS 비중, round(100.0 * sum(CASE WHEN ${before} THEN a.amount_krw ELSE 0 END) / nullif(sum(CASE WHEN a.revenue_date < ${lit(start)} THEN a.amount_krw ELSE 0 END), 0), 1) AS 앞분기비중
FROM ar_invoices a JOIN entities e ON e.entity_code = a.entity_code WHERE a.revenue_date BETWEEN ${lit(monthStart(addMonths(monthOf(end), -11)))} AND ${lit(end)} GROUP BY a.entity_code HAVING 분기매출 > 0 ORDER BY 비중 DESC`,
      tell: (r) => (r.length ? `${r.length > 1 ? `${josa(r[0].법인, '이', '가')} ${pct(r[0].비중)}로 가장 높습니다.` : `분기 매출의 ${pct(r[0].비중)}가 마지막 닷새에 나왔습니다.`}${r[0].앞분기비중 != null ? ` 앞선 세 분기에는 평균 ${pct(r[0].앞분기비중)}였습니다.` : ''}` : '이 분기의 매출 자료가 없습니다.'),
    });
    /** 받지 못한 돈을 셈하려면 있어야 하는 자료 */
    const UNPAID = ['ar_invoices.amount_krw', 'ar_invoices.status|ar_invoices.collected_krw'];
    const BACKS = [...SALES, 'sales_returns.ar_id', 'sales_returns.return_date', 'sales_returns.amount_krw'];
    const backs = q.having(...BACKS);
    const back = await q.look<Back>({
      tool: 'compare_entities', title: `그 닷새의 매출이 ${RETURN_DAYS}일 안에 반품됐는지 봅니다`, why: '분기 말에 매출이 몰리는 것 자체는 흔한 일입니다. 곧바로 되돌아왔는지가 정상과 아닌 것을 가릅니다.', as: `${label} 마지막 닷새 매출 가운데 ${RETURN_DAYS}일 안에 반품된 것`, needs: BACKS, keys: ['entity_code'], chart: { type: 'bar', x: '법인', y: ['반품률'], format: 'pct' },
      hints: { 마지막닷새매출: { label: '마지막 닷새 매출' }, 반품건수: { label: '반품 건수', format: 'int' }, 반품률: { label: '반품 비율', format: 'pct' } },
      sql: `WITH s AS MATERIALIZED (SELECT a.entity_code, a.ar_id, a.amount_krw FROM ar_invoices a WHERE ${isTail('a.revenue_date')}), t AS (SELECT entity_code, sum(amount_krw) AS s FROM s GROUP BY entity_code),
b AS (SELECT s.entity_code, count(*) AS n, sum(r.amount_krw) AS s FROM s JOIN sales_returns r ON r.entity_code = s.entity_code AND r.ar_id = s.ar_id WHERE r.return_date <= ${lit(until)} GROUP BY s.entity_code)
SELECT b.entity_code, e.short_name AS 법인, t.s AS 마지막닷새매출, b.s AS 반품금액, b.n AS 반품건수, round(100.0 * b.s / t.s, 1) AS 반품률 FROM b JOIN t ON t.entity_code = b.entity_code JOIN entities e ON e.entity_code = b.entity_code ORDER BY 반품금액 DESC`,
      tell: (r) => (r.length ? `${r[0].법인}에서 ${r[0].반품건수}건, ${josa(won(r[0].반품금액), '이', '가')} 되돌아왔습니다. 그 닷새 매출의 ${pct(r[0].반품률)}입니다.` : '그 닷새의 매출 가운데 반품된 것은 없습니다.'),
    });
    const hit = back.rows.find((x) => x.반품률 >= 5);
    /** 반품은 없지만 평소 분기보다 눈에 띄게 몰린 곳 */
    const rush = tail.rows.find((x) => x.비중 >= 10 && x.앞분기비중 != null && x.비중 >= x.앞분기비중 * 2 && x.entity_code !== hit?.entity_code);

    const returned = (r: Back[], codes = q.codes): string => (r.length ? `그 매출 가운데 ${RETURN_DAYS}일 안에 되돌아온 것은 ${won(sum(r, (x) => x.반품금액))}입니다.` : back.ok && codes.some((c) => backs.includes(c)) ? `${codes.length > 1 ? q.among(back) : ''}그 매출이 곧바로 되돌아온 흔적은 없습니다.` : '그 매출이 되돌아왔는지는 반품 자료를 받지 않아 알 수 없습니다.');
    const rushed = back.rows.filter((x) => x.entity_code === rush?.entity_code);

    // 반품이 있으면 그 고객을, 없으면 가장 많이 밀린 고객을 따라간다
    let cust: Look<Cust> | null = null;
    if (hit) cust = await q.look<Cust>({
      title: `${hit.법인}에서 그 닷새 동안 누구에게 팔았는지 봅니다`, why: '한 고객에게 몰렸다면 그 고객과 미리 약속한 매출인지 확인해야 합니다.', as: `${hit.법인}의 분기 말 고객별 매출`, of: [hit.entity_code], needs: ['ar_invoices.customer_id'], keys: ['entity_code', 'customer_id'], chart: { type: 'hbar', x: '고객', y: ['매출금액', '반품금액'], format: 'krw' }, hints: { 매출건수: { label: '매출 건수', format: 'int' } },
      sql: `SELECT a.entity_code, a.customer_id, ${customerName('a')} AS 고객, count(*) AS 매출건수, sum(a.amount_krw) AS 매출금액, sum((SELECT coalesce(sum(r.amount_krw), 0) FROM sales_returns r WHERE r.entity_code = a.entity_code AND r.ar_id = a.ar_id AND r.return_date <= ${lit(until)})) AS 반품금액, CASE (SELECT c.related_party FROM customers c WHERE c.entity_code = a.entity_code AND c.customer_id = a.customer_id) WHEN 1 THEN '예' WHEN 0 THEN '아니오' ELSE '모름' END AS 특수관계
FROM ar_invoices a WHERE a.entity_code = ${lit(hit.entity_code)} AND ${isTail('a.revenue_date')} GROUP BY a.customer_id ORDER BY 반품금액 DESC, 매출금액 DESC`,
      tell: (r) => (r.length ? `${josa(r[0].고객, '이', '가')} ${r[0].매출건수}건, ${won(r[0].매출금액)}이고 그 가운데 ${josa(won(r[0].반품금액), '이', '가')} 반품됐습니다.` : '고객별로 나눌 매출이 없습니다.'),
    });
    const over = await q.look<Over>({
      title: '받지 못한 돈이 여신 한도를 넘은 고객을 찾습니다', why: hit ? '무리하게 판 매출이라면 받지 못한 돈도 함께 쌓였을 것입니다.' : '분기 말 매출에서 눈에 띄는 점이 없어, 돈을 제대로 받고 있는지로 눈을 돌립니다.', as: '여신 한도를 넘은 고객', needs: ['customers.credit_limit_krw', ...UNPAID, 'ar_invoices.customer_id'], keys: ['entity_code', 'customer_id'], chart: { type: 'bar', x: '고객', y: ['받지못한금액', '여신한도'], format: 'krw' },
      hints: { 받지못한금액: { label: '받지 못한 금액' }, 여신한도: { label: '여신 한도', format: 'krw' }, 한도대비: { label: '한도 대비', format: 'pct' }, 신용등급: { label: '신용 등급' } },
      sql: `WITH o AS MATERIALIZED (SELECT a.entity_code, a.customer_id, sum${OPEN('a')} AS s FROM ar_invoices a WHERE a.status IS NOT '완납' GROUP BY a.entity_code, a.customer_id)
SELECT o.entity_code, o.customer_id, e.short_name AS 법인, c.customer_name AS 고객, o.s AS 받지못한금액, c.credit_limit_krw AS 여신한도, round(100.0 * o.s / c.credit_limit_krw, 1) AS 한도대비, c.credit_grade AS 신용등급 FROM o JOIN customers c ON c.entity_code = o.entity_code AND c.customer_id = o.customer_id JOIN entities e ON e.entity_code = o.entity_code WHERE c.credit_limit_krw > 0 AND o.s > c.credit_limit_krw ORDER BY 한도대비 DESC`,
      tell: (r) => (r.length ? `${r.length}곳입니다. ${r[0].법인}의 ${josa(r[0].고객, '은', '는')} ${won(r[0].받지못한금액)}으로 한도의 ${pct(r[0].한도대비)}입니다.` : '여신 한도를 넘은 고객은 없습니다.'),
    });
    const aging = await q.look<Aging>({
      tool: 'compare_entities', title: '받지 못한 돈 가운데 90일 넘게 밀린 것을 나눕니다', as: '받지 못한 돈의 밀린 기간', needs: ['ar_invoices.due_date', ...UNPAID], keys: ['entity_code'], chart: { type: 'bar', x: '법인', y: ['기한전', '석달안', '석달넘음'], format: 'krw' },
      hints: { 기한전: { label: '기한 전', format: 'krw' }, 석달안: { label: '90일 안', format: 'krw' }, 석달넘음: { label: '90일 넘음', format: 'krw' }, 석달넘은건수: { label: '90일 넘은 건수', format: 'int' } },
      sql: `SELECT a.entity_code, e.short_name AS 법인, sum(CASE WHEN a.due_date >= ${lit(q.today)} THEN ${OPEN('a')} ELSE 0 END) AS 기한전, sum(CASE WHEN a.due_date < ${lit(q.today)} AND a.due_date >= ${lit(addDays(q.today, -90))} THEN ${OPEN('a')} ELSE 0 END) AS 석달안, sum(CASE WHEN a.due_date < ${lit(addDays(q.today, -90))} THEN ${OPEN('a')} ELSE 0 END) AS 석달넘음, sum(a.due_date < ${lit(addDays(q.today, -90))} AND ${OPEN('a')} > 0) AS 석달넘은건수
FROM ar_invoices a JOIN entities e ON e.entity_code = a.entity_code WHERE a.status IS NOT '완납' GROUP BY a.entity_code ORDER BY 석달넘음 DESC, 석달안 DESC`,
      tell: (r) => { const n = sum(r, (x) => x.석달넘음); return n ? `90일 넘게 밀린 돈이 ${int(sum(r, (x) => x.석달넘은건수))}건, ${won(n)}입니다.${r.length > 1 ? ` ${josa(r[0].법인, '이', '가')} 가장 큽니다.` : ''}` : r.length ? '90일 넘게 밀린 돈은 없습니다.' : '받지 못한 매출이 없습니다.'; },
    });
    const late = aging.rows.filter((x) => x.석달넘음 > 0);
    const lateOne = !hit && late.length ? q.env.mart.get<{ entity_code: string; customer_id: string; 고객: string }>(`SELECT a.entity_code, a.customer_id, ${customerName('a')} AS 고객 FROM ar_invoices a WHERE a.entity_code = :code AND a.customer_id IS NOT NULL AND a.status IS NOT '완납' AND a.due_date < :d GROUP BY a.customer_id ORDER BY sum${OPEN('a')} DESC LIMIT 1`, { code: late[0].entity_code, d: addDays(q.today, -90) }) : undefined;
    const buyer = cust?.rows[0] ?? (over.rows[0] && !lateOne ? { entity_code: over.rows[0].entity_code, customer_id: over.rows[0].customer_id, 고객: over.rows[0].고객 } : lateOne);
    let flow: Look<Flow> | null = null;
    if (buyer) {
      const at = (a: string): string => `${a}.entity_code = ${lit(buyer.entity_code)} AND ${a}.customer_id = ${lit(buyer.customer_id)}`;
      const since = monthStart(addMonths(monthOf(q.today), -11));
      const RETURNS = ['sales_returns.customer_id', 'sales_returns.return_date', 'sales_returns.amount_krw'];
      flow = await q.look<Flow>({
        title: `${buyer.고객}의 매출, 반품, 수금을 달마다 맞춰 봅니다`, why: cust?.rows.length ? '분기 말에만 치솟고 다음 달에 되돌아오는 모양이 되풀이되는지 봅니다.' : `${lateOne ? `${late[0].법인}에서 가장 많이 밀린` : '여신 한도를 가장 크게 넘은'} 고객입니다. 언제부터 돈이 들어오지 않았는지 봅니다.`, as: `${buyer.고객}의 월별 매출과 반품`, of: [buyer.entity_code], needs: SALES, parts: { [`${buyer.고객}의 달마다 반품`]: RETURNS, [`${buyer.고객}에게서 달마다 받은 돈`]: ['ar_invoices.collected_date', 'ar_invoices.collected_krw'] }, chart: { type: 'line', x: '월', y: ['매출', '반품', '수금'], format: 'krw' }, hints: { 매출: { format: 'krw' }, 반품: { format: 'krw' }, 수금: { format: 'krw' } },
        sql: `SELECT 월, sum(s) AS 매출, sum(r) AS 반품, sum(c) AS 수금 FROM (SELECT substr(a.revenue_date, 1, 7) AS 월, a.amount_krw AS s, 0 AS r, 0 AS c FROM ar_invoices a WHERE ${at('a')} AND a.revenue_date >= ${lit(since)}
  UNION ALL SELECT substr(b.return_date, 1, 7), 0, b.amount_krw, 0 FROM sales_returns b WHERE ${at('b')} AND b.return_date >= ${lit(since)}
  UNION ALL SELECT substr(a.collected_date, 1, 7), 0, 0, a.collected_krw FROM ar_invoices a WHERE ${at('a')} AND a.collected_date >= ${lit(since)}) GROUP BY 월 ORDER BY 월`,
        tell: (r) => { const top = maxBy(r, (x) => x.매출); return top ? `매출은 ${monthKo(top.월)} ${won(top.매출)}이 가장 컸${sum(r, (x) => x.반품) ? `고, 최근 열두 달 반품은 모두 ${won(sum(r, (x) => x.반품))}입니다` : q.having(...RETURNS).includes(buyer.entity_code) ? '고, 최근 열두 달 반품은 없습니다' : '습니다'}.` : '최근 열두 달 거래가 없습니다.'; },
      });
    }
    const early = await q.look<Early>({
      title: '물건이 나가기 전 달에 미리 잡은 1,000만 원 이상 매출이 있는지 봅니다', as: '출하보다 앞서 잡은 매출', needs: [...SALES, 'ar_invoices.ship_date'], keys: ['entity_code'], hints: { ar_id: { label: '매출번호' } }, chart: { type: 'table' },
      sql: `SELECT a.entity_code, a.ar_id, e.short_name AS 법인, ${customerName('a')} AS 고객, a.revenue_date AS 매출일, a.ship_date AS 출하일, a.amount_krw AS 매출금액 FROM ar_invoices a JOIN entities e ON e.entity_code = a.entity_code WHERE ${q.within('a.revenue_date')} AND substr(a.ship_date, 1, 7) > substr(a.revenue_date, 1, 7) AND a.amount_krw >= 10000000 ORDER BY a.amount_krw DESC`,
      tell: (r) => (r.length ? `${r.length}건, ${won(sum(r, (x) => x.매출금액))}입니다. 가장 큰 건은 ${josa(r[0].법인, '이', '가')} ${q.day(r[0].매출일)}에 잡고 ${q.day(r[0].출하일)}에 출하한 ${won(r[0].매출금액)}입니다.` : '1,000만 원 이상 매출은 모두 출하한 달에 맞게 잡혔습니다.'),
    });
    const SELLER = ['sales_orders.salesperson_id'];
    const cut = await q.look<Cut>({
      title: '다른 사람의 승인 없이 15% 이상 깎아 준 수주를 찾습니다', as: '승인 없는 할인', needs: ['sales_orders.so_date', 'sales_orders.discount_pct', 'sales_orders.approver_id'], parts: { '할인을 승인한 분이 영업 담당자 본인인지': SELLER }, keys: ['entity_code'], hints: { so_no: { label: '수주번호' }, 할인율: { format: 'pct' } }, chart: { type: 'table' },
      sql: `SELECT o.entity_code, o.so_no, e.short_name AS 법인, ${customerName('o')} AS 고객, o.so_date AS 수주일, o.discount_pct AS 할인율, o.amount_krw AS 수주금액, (SELECT w.emp_name FROM employees w WHERE w.entity_code = o.entity_code AND w.emp_id = o.salesperson_id) AS 영업담당 FROM sales_orders o JOIN entities e ON e.entity_code = o.entity_code WHERE ${q.within('o.so_date')} AND o.status IS NOT '취소' AND o.discount_pct >= 15 AND (o.approver_id IS NULL OR o.approver_id = o.salesperson_id) ORDER BY o.amount_krw DESC`,
      tell: (r) => (r.length ? `${r.length}건${given(r)}입니다. ${names(r.map((x) => x.법인))}에서 나왔습니다.` : `15% 이상 할인은 모두 ${q.having(...SELLER).length ? '다른 사람이 승인했습니다' : '승인을 받았습니다'}.`),
    });

    const ar = (rows: { entity_code: string; id: string }[], table: string) => rows.map((x) => ({ table, entity: x.entity_code, id: x.id }));
    const findings: AgentFinding[] = [];
    const c0 = cust?.rows[0];
    if (hit) {
      const t = tail.rows.find((x) => x.entity_code === hit.entity_code);
      const credit = c0 && over.rows.find((x) => x.entity_code === c0.entity_code && x.customer_id === c0.customer_id);
      findings.push(finding(`${josa(hit.법인, '이', '가')} 분기 말에 잡은 매출의 ${pct(hit.반품률)}가 되돌아왔습니다`,
        `${label} 마지막 닷새에 ${josa(won(hit.마지막닷새매출), '을', '를')} 매출로 잡았고 ${RETURN_DAYS}일 안에 ${hit.반품건수}건, ${josa(won(hit.반품금액), '이', '가')} 반품됐습니다. ${c0 ? `${c0.고객} 한 곳이 매출 ${won(c0.매출금액)}, 반품 ${josa(won(c0.반품금액), '을', '를')} 차지합니다. ` : ''}${credit ? `이 고객에게 받지 못한 돈은 ${won(credit.받지못한금액)}으로 여신 한도의 ${pct(credit.한도대비)}입니다. ` : ''}${t?.앞분기비중 != null ? `마지막 닷새의 비중은 ${pct(t.비중)}이고, 앞선 세 분기 평균은 ${pct(t.앞분기비중)}였습니다. ` : ''}실적을 맞추려고 미리 보낸 매출이었다면 그 분기 실적을 고쳐야 할 수 있습니다.`,
        3, hit.반품금액, [...back.ids, ...tail.ids, ...(cust?.ids ?? []), ...(flow?.ids ?? []), ...(credit ? over.ids : [])], q.alertIds({ indicators: ['O2C-03', 'O2C-01'], entity: hit.entity_code, limit: 8 })));
      q.act(hit.entity_code, 'O2C', 3, `${c0 ? `${josa(c0.고객, '과', '와')} 맺은 ` : '되돌아온 매출의 '}주문서와 반품 조건을 받아, 되돌려받기로 미리 약속한 매출이었는지 확인합니다.`);
    } else if (rush) {
      findings.push(finding(`${josa(rush.법인, '은', '는')} 분기 말에 매출이 평소보다 몰렸습니다`, `${label} 마지막 닷새에 분기 매출의 ${pct(rush.비중)}인 ${won(rush.마지막닷새매출)}이 나왔습니다. 앞선 세 분기에는 평균 ${pct(rush.앞분기비중)}였습니다. ${returned(rushed, [rush.entity_code])} 큰 계약이 그때 끝난 것인지 확인하면 됩니다.`, 2, rush.마지막닷새매출, [...tail.ids, ...back.ids], q.alertIds({ indicators: ['O2C-01'], entity: rush.entity_code, limit: 4 })));
    } else if (tail.rows.length) {
      findings.push(finding('분기 말에 밀어낸 것으로 보이는 매출은 없습니다', `${label} 마지막 닷새의 매출 비중은 ${q.single ? '' : `${josa(tail.rows[0].법인, '이', '가')} `}${pct(tail.rows[0].비중)}${q.single ? '입니다' : '로 가장 높습니다'}. ${returned(back.rows)}`, 1, null, [...tail.ids, ...back.ids]));
    }
    const over2 = over.rows.filter((x) => !(c0 && x.entity_code === c0.entity_code && x.customer_id === c0.customer_id));
    if (over2.length) {
      const o = over2[0];
      findings.push(finding(`여신 한도를 넘은 고객이 ${over2.length}곳 ${over2.length < over.rows.length ? '더 ' : ''}있습니다`, `${o.법인}의 ${josa(o.고객, '은', '는')} 한도가 ${won(o.여신한도)}인데 ${josa(won(o.받지못한금액), '을', '를')} 아직 주지 않았습니다. 한도를 넘은 채 더 팔면 고객이 어려워졌을 때 손실이 커집니다.`, 3, sum(over2, (x) => x.받지못한금액), over.ids, q.alertIds({ refs: over2.map((x) => ({ table: 'customers', entity: x.entity_code, id: x.customer_id })) })));
      q.act(o.entity_code, 'O2C', 5, `${o.고객}의 새 출하를 잠시 멈추고, 갚을 날짜를 문서로 받은 뒤 한도를 다시 정합니다.`);
    }
    if (late.length) {
      const total = sum(late, (x) => x.석달넘음);
      findings.push(finding(`90일 넘게 받지 못한 돈이 ${won(total)}입니다`, `${names(late.map((x) => x.법인))}에서 ${int(sum(late, (x) => x.석달넘은건수))}건입니다. ${late.length > 1 ? `${josa(late[0].법인, '이', '가')} ${won(late[0].석달넘음)}으로 가장 큽니다. ` : ''}${lateOne ? `${q.single ? '' : `${late[0].법인}에서 `}가장 많이 밀린 고객은 ${lateOne.고객}입니다. ` : ''}오래 밀린 돈은 받을 가능성이 빠르게 줄어 손실로 미리 잡아 둘 금액을 다시 정해야 합니다.`, 3, total, [...aging.ids, ...(lateOne ? flow?.ids ?? [] : [])], q.alertIds({ indicators: ['O2C-02'], limit: 8 })));
      q.act(late[0].entity_code, 'O2C', 7, `${late[0].법인}의 90일 넘은 채권 ${late[0].석달넘은건수}건마다 고객에게 잔액을 확인받고, 대손충당금을 다시 계산합니다.`);
    }
    if (early.rows.length) {
      findings.push(finding(`출하한 달보다 앞서 잡은 1,000만 원 이상 매출이 ${early.rows.length}건 있습니다`, `${names(early.rows.map((x) => x.법인))}에서 ${early.rows.length > 1 ? '모두 ' : ''}${won(sum(early.rows, (x) => x.매출금액))}입니다. 물건이 나간 달과 매출을 잡은 달이 달라 두 달의 실적이 함께 틀어집니다. 고객이 요청해 맡아 둔 거래였는지는 계약서와 고객의 보관 요청서를 보면 가릴 수 있습니다.`, 3, sum(early.rows, (x) => x.매출금액), early.ids, q.alertIds({ refs: ar(early.rows.map((x) => ({ entity_code: x.entity_code, id: x.ar_id })), 'ar_invoices') })));
      q.act(early.rows[0].entity_code, 'O2C', 5, `${josa(early.rows[0].법인, '이', '가')} 출하보다 앞서 잡은 매출 ${early.rows.filter((x) => x.entity_code === early.rows[0].entity_code).length}건의 계약서와 보관 요청서를 확인하고, 근거가 없으면 물건이 고객에게 넘어간 달로 매출을 옮깁니다.`);
    }
    if (cut.rows.length) findings.push(finding(`승인 없이 15% 이상 깎아 준 수주가 ${cut.rows.length}건 있습니다`, `${names(cut.rows.map((x) => x.법인))}${given(cut.rows) ? `에서 ${cut.rows.length > 1 ? '모두 ' : ''}${won(sum(cut.rows, (x) => x.수주금액))}입니다` : '에서 나왔습니다'}. ${cut.rows.length > 1 ? '할인율이 가장 높은 건은' : '할인율은'} ${pct(Math.max(...cut.rows.map((x) => x.할인율)))}입니다. 다른 사람이 승인한 기록이 없어 까닭이 남아 있는지 확인해야 합니다.`, 2, sum(cut.rows, (x) => x.수주금액) || null, cut.ids, q.alertIds({ refs: ar(cut.rows.map((x) => ({ entity_code: x.entity_code, id: x.so_no })), 'sales_orders') })));
    if (!findings.length) findings.push(finding(tail.ok ? '이 기간에는 살펴볼 매출이 없습니다' : '매출이 분기 말에 몰렸는지 볼 수 없었습니다', tail.ok ? '받은 매출이 모두 이보다 앞선 때의 것입니다. 마지막으로 받은 때는 데이터 연결 화면에서 볼 수 있고, 기간을 바꾸면 다시 살펴볼 수 있습니다.' : `${because(tail)}, 언제 얼마나 팔았는지 알 수 없습니다. ${LINKABLE}`, 1, null, (await q.count('ar_invoices', '이 분기의 매출을 셉니다', `${label} 매출`, `t.revenue_date BETWEEN ${lit(start)} AND ${lit(end)}`)).ids));

    return {
      title: '분기 말 매출과 채권 진단',
      headline: hit ? `${josa(hit.법인, '이', '가')} ${label} 마지막 닷새에 잡은 매출 ${won(hit.마지막닷새매출)} 가운데 ${pct(hit.반품률)}인 ${josa(won(hit.반품금액), '이', '가')} 반품됐${c0 ? `고, ${c0.반품금액 < hit.반품금액 ? `그 가운데 ${josa(won(c0.반품금액), '이', '가')}` : '모두'} ${c0.고객} 한 곳에서 돌아왔습니다` : '습니다'}.` : late.length ? `90일 넘게 받지 못한 돈이 ${won(sum(late, (x) => x.석달넘음))} 있어, 받을 수 있는지 다시 확인해야 합니다.` : over.rows.length ? `여신 한도를 넘은 고객이 ${over.rows.length}곳 있어 더 팔기 전에 확인해야 합니다.` : early.rows.length ? `출하한 달보다 앞서 잡은 1,000만 원 이상 매출이 ${early.rows.length}건, ${won(sum(early.rows, (x) => x.매출금액))} 있습니다.` : cut.rows.length ? `승인 없이 15% 이상 깎아 준 수주가 ${cut.rows.length}건${given(cut.rows)} 있습니다.` : rush ? `${rush.법인}의 분기 말 매출 비중이 ${pct(rush.비중)}로, 앞선 세 분기 평균 ${pct(rush.앞분기비중)}보다 높습니다.` : tail.rows.length ? `분기 말에 몰린 매출${aging.ok ? '이나 오래 밀린 채권' : ''}은 찾지 못했습니다.` : tail.ok ? '이 기간에는 살펴볼 매출이 없습니다.' : `${because(tail)} 매출이 분기 말에 몰렸는지 살펴보지 못했습니다.`,
      summary: [
        ...(tail.rows.length ? [`${label} 마지막 닷새의 매출 비중은 ${q.single ? '' : `${josa(tail.rows[0].법인, '이', '가')} `}${pct(tail.rows[0].비중)}${q.single ? '였습니다' : '로 가장 높았습니다'}.`] : []),
        ...(hit ? [`비중보다 눈에 띄는 것은 ${hit.법인}의 반품으로, 그 닷새 매출의 ${pct(hit.반품률)}가 ${RETURN_DAYS}일 안에 되돌아왔습니다.`] : [rush ? `${josa(rush.법인, '은', '는')} 앞선 세 분기 평균 ${pct(rush.앞분기비중)}에서 ${pct(rush.비중)}로 뛰었${rushed.length || !backs.includes(rush.entity_code) ? '고' : '지만'}, ${returned(rushed, [rush.entity_code])}` : tail.rows.length ? returned(back.rows) : '']),
        ...(over.rows.length ? [`받지 못한 돈이 여신 한도를 넘은 고객은 ${over.rows.length}곳입니다.`] : over.ok ? [`${q.among(over)}여신 한도를 넘은 고객은 없습니다.`] : []),
        ...(late.length ? [`90일 넘게 밀린 돈은 ${won(sum(late, (x) => x.석달넘음))}이고 ${names(late.map((x) => x.법인))}에 있습니다.`] : aging.ok ? [`${q.among(aging)}${aging.rows.length ? '90일 넘게 밀린 돈은' : '아직 받지 못한 매출은'} 없습니다.`] : []),
        ...(early.rows.length ? [`물건이 나가기 전 달에 미리 잡은 1,000만 원 이상 매출이 ${early.rows.length}건 있습니다.`] : []),
      ].filter(Boolean),
      findings: findings.slice(0, 5),
      limits: ['고객과 주고받은 이메일이나 구두로 한 반품 약속은 자료에 없습니다.', '연말 예산 집행이나 계절 수요 때문에 분기 말에 주문이 몰리는 업종도 있습니다.', ...(end > addDays(q.today, -RETURN_DAYS) ? [`${label}가 끝난 지 ${RETURN_DAYS}일이 되지 않아, 앞으로 들어올 반품은 담지 못했습니다.`] : [])],
    };
  },
};

// ───────────── 재고와 폐기 ─────────────
interface Loss extends Row { entity_code: string; 법인: string; 줄인건수: number; 줄인금액: number; 큰조정금액: number; 재고금액: number | null; 재고대비: number | null }
interface Why extends Row { 까닭: string; 건수: number; 줄인금액: number }
interface Adj extends Row { entity_code: string; adj_id: string; 조정일: string; 품목: string; 창고: string | null; 까닭: string | null; 줄인금액: number; 작성자: string | null; 승인자: string | null }
interface Who extends Row { created_by: string | null; 작성자: string | null; 직위: string | null; 줄인건수: number; 줄인금액: number; 고액건수: number; 고액금액: number }
interface Still extends Row { entity_code: string; item_code: string; 법인: string; 품목: string; 창고: string; 마지막움직인날: string; 지난날수: number; 재고금액: number }
interface Minus extends Row { entity_code: string; item_code: string; 법인: string; 품목: string; 창고: string; 수량: number; 재고금액: number }
interface Turn extends Row { 월: string; 법인: string; 회전일수: number }
interface Bad extends Row { entity_code: string; 법인: string; 이번불량률: number; 앞불량률: number | null; 불량수량: number }
const BIG_ADJ = 30_000_000;
const STILL_DAYS = 180;

export const stock: Book = {
  id: 'stock', needs: 'inventory_balances', title: '재고와 폐기 점검', minutes: 3, days: 120,
  desc: '폐기와 실사 차이로 줄어든 재고가 어느 법인, 어느 창고에 몰렸는지 찾고 묵은 재고와 음수 재고를 함께 봅니다.',
  goal: '재고 조정과 폐기가 많은 법인을 찾아, 실제로 버린 것인지 확인할 건을 추려 주세요.',
  plan: ['줄어든 재고 견주기', '줄인 까닭 나누기', '금액이 큰 조정 읽기', '누가 처리했는지 보기', '움직이지 않는 재고 찾기', '수량이 음수인 재고 찾기', '재고가 도는 속도 보기', '생산 불량과 맞춰 보기'],
  async run(q): Promise<Draft> {
    const word = q.period.label;
    const month = q.env.mart.get<{ m: string | null }>('SELECT max(month) AS m FROM inventory_balances WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND month <= :to', { codes: JSON.stringify(q.codes), to: monthOf(q.period.to) })?.m ?? addMonths(monthOf(q.today), -1);
    const loss = await q.look<Loss>({
      tool: 'compare_entities', title: `${word} 동안 조정으로 줄어든 재고를 ${q.single ? '셉니다' : '법인끼리 견줍니다'}`, as: '조정으로 줄어든 재고', needs: ['inventory_adjustments.adj_date', 'inventory_adjustments.value_krw'], keys: ['entity_code'], chart: { type: 'bar', x: '법인', y: ['줄인금액'], format: 'krw' },
      hints: { 줄인건수: { label: '줄인 건수', format: 'int' }, 줄인금액: { label: '줄인 금액' }, 큰조정금액: { label: '3,000만 원 이상 조정', format: 'krw' }, 재고금액: { label: `${Number(month.slice(5))}월 말 재고` }, 재고대비: { label: '재고 대비', format: 'pct' } },
      sql: `WITH b AS (SELECT entity_code, sum(value_krw) AS v FROM inventory_balances WHERE month = ${lit(month)} GROUP BY entity_code)
SELECT a.entity_code, e.short_name AS 법인, count(*) AS 줄인건수, -sum(a.value_krw) AS 줄인금액, -sum(CASE WHEN a.value_krw <= -${BIG_ADJ} THEN a.value_krw ELSE 0 END) AS 큰조정금액, (SELECT v FROM b WHERE b.entity_code = a.entity_code) AS 재고금액, round(-100.0 * sum(a.value_krw) / (SELECT v FROM b WHERE b.entity_code = a.entity_code), 2) AS 재고대비
FROM inventory_adjustments a JOIN entities e ON e.entity_code = a.entity_code WHERE a.value_krw < 0 AND ${q.within('a.adj_date')} GROUP BY a.entity_code ORDER BY 줄인금액 DESC`,
      tell: (r) => (r.length ? `모두 ${int(sum(r, (x) => x.줄인건수))}건, ${won(sum(r, (x) => x.줄인금액))}입니다.${r.length > 1 ? ` ${josa(r[0].법인, '이', '가')} ${won(r[0].줄인금액)}으로 가장 큽니다.` : ''}` : '이 기간에 재고를 줄인 조정이 없습니다.'),
    });
    // 큰 조정이 있는 곳을 먼저 판다. 없으면 줄인 금액이 가장 큰 곳이다
    const worst = maxBy(loss.rows, (x) => x.큰조정금액);
    let why: Look<Why> | null = null;
    let big: Look<Adj> | null = null;
    let who: Look<Who> | null = null;
    if (worst) {
      const at = `a.entity_code = ${lit(worst.entity_code)} AND a.value_krw < 0 AND ${q.within('a.adj_date')}`;
      why = await q.look<Why>({
        title: `${worst.법인}에서 재고를 줄인 까닭을 나눕니다`, why: '샘플이나 파손처럼 자잘한 것과, 폐기나 실사 차이처럼 실물을 확인해야 하는 것을 가릅니다.', as: `${josa(worst.법인, '이', '가')} 재고를 줄인 까닭`, of: [worst.entity_code], needs: ['inventory_adjustments.reason'], chart: { type: 'hbar', x: '까닭', y: ['줄인금액'], format: 'krw' }, hints: { 건수: { format: 'int' }, 줄인금액: { label: '줄인 금액' } },
        sql: `SELECT coalesce(a.reason, '까닭이 적히지 않은 조정') AS 까닭, count(*) AS 건수, -sum(a.value_krw) AS 줄인금액 FROM inventory_adjustments a WHERE ${at} GROUP BY a.reason ORDER BY 줄인금액 DESC`,
        tell: (r) => (r.length ? `${josa(r[0].까닭, '이', '가')} ${r[0].건수}건, ${won(r[0].줄인금액)}으로 가장 큽니다.` : '나눌 조정이 없습니다.'),
      });
      big = await q.look<Adj>({
        title: `한 번에 많이 줄인 조정부터 읽습니다`, as: `${worst.법인}의 금액이 큰 재고 조정`, keys: ['entity_code'], hints: { adj_id: { label: '조정번호' }, 줄인금액: { label: '줄인 금액' } }, chart: { type: 'table' },
        sql: `SELECT a.entity_code, a.adj_id, a.adj_date AS 조정일, coalesce((SELECT m.item_name FROM items m WHERE m.entity_code = a.entity_code AND m.item_code = a.item_code), a.item_code, '이름 모를 품목') AS 품목, a.warehouse AS 창고, a.reason AS 까닭, -a.value_krw AS 줄인금액, (SELECT w.emp_name FROM employees w WHERE w.entity_code = a.entity_code AND w.emp_id = a.created_by) AS 작성자, (SELECT w.emp_name FROM employees w WHERE w.entity_code = a.entity_code AND w.emp_id = a.approved_by) AS 승인자
FROM inventory_adjustments a WHERE ${at} ORDER BY a.value_krw`,
        tell: (r) => { const b = r.filter((x) => x.줄인금액 >= BIG_ADJ); return b.length ? `3,000만 원 이상을 한 번에 줄인 것이 ${b.length}건, ${won(sum(b, (x) => x.줄인금액))}입니다.` : r.length ? `가장 큰 조정도 ${won(r[0].줄인금액)}이라 한 번에 크게 줄인 것은 없습니다.` : '읽을 조정이 없습니다.'; },
      });
      who = await q.look<Who>({
        title: '조정을 누가 처리했는지 봅니다', why: '한 사람이 큰 조정을 도맡았다면 실물을 함께 확인한 사람이 있었는지 물어야 합니다.', as: '재고 조정을 작성한 분', of: [worst.entity_code], needs: ['inventory_adjustments.created_by'], keys: ['created_by'], chart: { type: 'bar', x: '작성자', y: ['줄인금액'], format: 'krw' }, hints: { 줄인건수: { label: '줄인 건수', format: 'int' }, 줄인금액: { label: '줄인 금액' }, 고액건수: { label: '3,000만 원 이상 건수', format: 'int' }, 고액금액: { label: '3,000만 원 이상 금액', format: 'krw' } },
        sql: `SELECT a.created_by, (SELECT w.emp_name FROM employees w WHERE w.entity_code = a.entity_code AND w.emp_id = a.created_by) AS 작성자, (SELECT w.position FROM employees w WHERE w.entity_code = a.entity_code AND w.emp_id = a.created_by) AS 직위, count(*) AS 줄인건수, -sum(a.value_krw) AS 줄인금액, sum(a.value_krw <= -${BIG_ADJ}) AS 고액건수, -sum(CASE WHEN a.value_krw <= -${BIG_ADJ} THEN a.value_krw ELSE 0 END) AS 고액금액 FROM inventory_adjustments a WHERE ${at} GROUP BY a.created_by ORDER BY 줄인금액 DESC`,
        tell: (r) => { const known = r.filter((x) => x.created_by); const x = known[0]; return !x ? '작성한 분을 알 수 없습니다.' : r.length === 1 ? `${x.줄인건수}건을 모두 ${josa(x.작성자 ?? '한 분', '이', '가')} 작성했습니다.` : `${known.length > 1 ? `${known.length}명이 나눠 처리했고, ` : '작성한 분이 적힌 것 가운데 '}${josa(x.작성자 ?? '한 분', '이', '가')} ${won(x.줄인금액)}으로 가장 많습니다.`; },
      });
    }
    const still = await q.look<Still>({
      title: `${Number(month.slice(5))}월 말까지 ${STILL_DAYS}일 넘게 움직이지 않은 재고를 찾습니다`, why: worst ? '장부에만 남은 재고라면 다음 실사에서 또 줄어들 수 있습니다.' : `${loss.ok ? '줄인 조정이 없어' : '재고를 조정한 기록을 받지 않아'}, 장부에만 남아 있을지 모르는 묵은 재고를 봅니다.`, as: `${STILL_DAYS}일 넘게 움직이지 않은 1,000만 원 이상 재고`, needs: ['inventory_balances.last_movement_date', 'inventory_balances.value_krw'], keys: ['entity_code', 'item_code'], chart: { type: 'table' }, hints: { 마지막움직인날: { label: '마지막으로 움직인 날' }, 지난날수: { label: '지난 날', format: 'days' }, 재고금액: { format: 'krw' } },
      sql: `SELECT b.entity_code, b.item_code, e.short_name AS 법인, coalesce((SELECT m.item_name FROM items m WHERE m.entity_code = b.entity_code AND m.item_code = b.item_code), b.item_code) AS 품목, b.warehouse AS 창고, b.last_movement_date AS 마지막움직인날, days_between(b.last_movement_date, ${lit(monthEnd(month))}) AS 지난날수, b.value_krw AS 재고금액
FROM inventory_balances b JOIN entities e ON e.entity_code = b.entity_code WHERE b.month = ${lit(month)} AND b.last_movement_date < ${lit(addDays(monthEnd(month), -STILL_DAYS))} AND b.value_krw >= 10000000 ORDER BY b.value_krw DESC`,
      tell: (r) => (r.length ? `${r.length}개 품목, ${won(sum(r, (x) => x.재고금액))}입니다. 가장 큰 것은 ${[r[0].법인, r[0].창고].filter(Boolean).join(' ')}의 ${r[0].품목}입니다.` : `${STILL_DAYS}일 넘게 움직이지 않은 1,000만 원 이상 재고는 없습니다.`),
    });
    const minus = await q.look<Minus>({
      title: '수량이 0보다 작은 재고가 있는지 봅니다', why: '있을 수 없는 숫자이므로, 입고나 출고를 빠뜨렸거나 잘못 적었다는 뜻입니다.', as: '음수 재고', needs: ['inventory_balances.qty'], keys: ['entity_code', 'item_code'], chart: { type: 'table' }, hints: { 수량: { format: 'num' }, 재고금액: { format: 'krw' } },
      sql: `SELECT b.entity_code, b.item_code, e.short_name AS 법인, coalesce((SELECT m.item_name FROM items m WHERE m.entity_code = b.entity_code AND m.item_code = b.item_code), b.item_code) AS 품목, b.warehouse AS 창고, b.qty AS 수량, b.value_krw AS 재고금액 FROM inventory_balances b JOIN entities e ON e.entity_code = b.entity_code WHERE b.month = ${lit(month)} AND b.qty < 0 ORDER BY b.value_krw`,
      tell: (r) => (r.length ? `${names(r.map((x) => x.법인))}에 ${r.length}개 품목이 있습니다.` : '음수인 재고는 없습니다.'),
    });
    const turn = await q.look<Turn>({
      tool: 'get_kri', title: '재고가 도는 속도가 느려지고 있는지 봅니다', as: '재고 회전일수 (75일 이상이면 주의)', chart: { type: 'line', x: '월', y: ['회전일수'], series: '법인', format: 'days' }, hints: { 월: { format: 'month' }, 회전일수: { label: '재고 회전일수', format: 'days' } },
      sql: `SELECT k.month AS 월, e.short_name AS 법인, round(k.value, 0) AS 회전일수 FROM kri_values k JOIN entities e ON e.entity_code = k.entity_code WHERE k.indicator_id = 'INV-04' AND k.month BETWEEN ${lit(addMonths(month, -5))} AND ${lit(month)} AND k.entity_code IN (SELECT entity_code FROM (SELECT entity_code, value, row_number() OVER (ORDER BY value DESC) AS n FROM kri_values WHERE indicator_id = 'INV-04' AND month = ${lit(month)}) WHERE n <= 5 OR value >= 74.5) ORDER BY k.month, 법인`,
      tell: (r) => { const now = r.filter((x) => x.월 === month).sort((a, b) => b.회전일수 - a.회전일수)[0]; const was = now && r.find((x) => x.법인 === now.법인); return now ? `${q.single ? `${now.법인}의 회전일수는 ${int(now.회전일수)}일입니다` : `${josa(now.법인, '이', '가')} ${int(now.회전일수)}일로 가장 느립니다`}.${was && was.월 !== now.월 ? ` ${monthKo(was.월)}에는 ${int(was.회전일수)}일이었습니다.` : ''}` : '이 지표를 점검한 결과가 없습니다.'; },
    });
    const bad = await q.look<Bad>({
      title: '생산 불량이 늘어 재고를 버린 것인지 맞춰 봅니다', why: '불량이 늘었다면 폐기가 는 까닭이 설명됩니다. 불량은 그대로인데 폐기만 늘었다면 다시 봐야 합니다.', as: '최근 석 달과 그 앞 석 달의 불량률', of: worst ? [worst.entity_code] : undefined, needs: worst ? ['production_orders.prod_date', 'production_orders.defect_qty', 'production_orders.good_qty'] : undefined, keys: ['entity_code'], chart: { type: 'bar', x: '법인', y: ['이번불량률', '앞불량률'], format: 'pct' }, hints: { 이번불량률: { label: '최근 석 달 불량률', format: 'pct' }, 앞불량률: { label: '그 앞 석 달 불량률', format: 'pct' }, 불량수량: { label: '최근 석 달 불량 수량', format: 'num' } },
      sql: `WITH p AS (SELECT entity_code, prod_date >= ${lit(addMonths(month, -2))} AS now, sum(defect_qty) AS d, sum(good_qty + defect_qty) AS t FROM production_orders WHERE prod_date >= ${lit(`${addMonths(month, -5)}-01`)} AND prod_date <= ${lit(monthEnd(month))} GROUP BY entity_code, now)
SELECT a.entity_code, e.short_name AS 법인, round(100.0 * a.d / nullif(a.t, 0), 2) AS 이번불량률, round((SELECT 100.0 * b.d / nullif(b.t, 0) FROM p b WHERE b.entity_code = a.entity_code AND b.now = 0), 2) AS 앞불량률, a.d AS 불량수량 FROM p a JOIN entities e ON e.entity_code = a.entity_code WHERE a.now = 1 AND a.t > 0 ORDER BY 이번불량률 DESC`,
      tell: (r) => { const m = r.find((x) => x.entity_code === worst?.entity_code); const x = m ?? r[0]; return !x ? '불량을 셀 수 있는 생산 실적이 없습니다.' : `${x.법인}의 불량률은 ${pct(x.이번불량률)}${x.앞불량률 != null ? `이고, 그 앞 석 달에는 ${pct(x.앞불량률)}였습니다` : '입니다'}.`; },
    });

    const findings: AgentFinding[] = [];
    const top = big?.rows.filter((x) => x.줄인금액 >= BIG_ADJ) ?? [];
    const one = who?.rows.find((x) => x.created_by);
    const reasons = [...new Set(top.flatMap((x) => (x.까닭 ? [x.까닭] : [])))];
    const q0 = bad.rows.find((x) => x.entity_code === worst?.entity_code);
    if (worst && top.length) {
      const all = who?.rows.length === 1;
      const steady = q0 && q0.앞불량률 != null && q0.이번불량률 <= q0.앞불량률 * 1.2;
      findings.push(finding(`${worst.법인}에서 재고 ${won(sum(top, (x) => x.줄인금액))}이 큰 조정 ${top.length}건으로 줄었습니다`,
        `${names(top.map((x) => x.품목), '개 품목')}입니다. ${reasons.length ? `까닭은 ${josa(names(reasons, '가지'), '으로', '로')} 적혀 있습니다. ` : ''}${one?.작성자 ? `${all ? '이 기간의 조정은 모두' : '줄인 금액으로는'} ${josa(one.직위 ? `${one.작성자} ${one.직위}` : one.작성자, '이', '가')} ${all ? '' : '가장 많이 '}작성했습니다. ` : ''}${steady ? `최근 석 달의 불량률은 ${pct(q0.이번불량률)}로 그 앞 석 달${pct(q0.이번불량률) === pct(q0.앞불량률!) ? '과 같아' : `의 ${pct(q0.앞불량률!)}보다 ${q0.이번불량률 < q0.앞불량률! ? '낮아' : '크게 늘지 않아'}`}, 생산 불량이 늘어서 버렸을 가능성은 낮아 보입니다. ` : ''}폐기 확인서와 사진, 고철이나 폐기물 매각 대금이 있는지 확인해야 합니다.`,
        3, sum(top, (x) => x.줄인금액), [...(big?.ids ?? []), ...loss.ids, ...(why?.ids ?? []), ...(who?.ids ?? []), ...(q0 ? bad.ids : [])], q.alertIds({ refs: top.map((x) => ({ table: 'inventory_adjustments', entity: x.entity_code, id: x.adj_id })) })));
      q.act(worst.entity_code, 'INV', 5, `${worst.법인}의 ${josa(names(top.flatMap((x) => (x.창고 ? [x.창고] : []))) || '창고', '을', '를')} 작성자가 아닌 사람이 다시 세고, 큰 조정 ${top.length}건의 폐기 확인서와 사진을 받습니다.`);
    } else if (worst) {
      findings.push(finding(`${worst.법인}의 재고 조정${q.single ? '은 있지만' : ' 금액이 가장 크지만'} 한 건 한 건은 크지 않습니다`, `${worst.줄인건수}건, ${won(worst.줄인금액)}이고${worst.재고대비 != null ? ` ${Number(month.slice(5))}월 말 재고의 ${dec(worst.재고대비, 2)}%입니다` : ' 재고 잔액 자료가 없어 비중은 알 수 없습니다'}. ${why?.rows[0] ? `금액이 가장 큰 까닭은 ${why.rows[0].까닭}입니다. ` : ''}한 번에 크게 줄인 건이 없어 정기 실사에서 함께 보면 됩니다.`, 1, worst.줄인금액, [...loss.ids, ...(why?.ids ?? []), ...(big?.ids ?? [])]));
    }
    // 재고 크기에 견준 비율은 금액 순서와 다르다. 비율이 가장 높은 곳을 그다음으로 높은 곳과 견준다
    const [most, next] = loss.rows.filter((x) => x.재고대비 != null).sort((a, b) => b.재고대비! - a.재고대비!);
    if (next && most.재고대비! >= next.재고대비! * 1.5) findings.push(finding(`재고 크기에 견주면 ${josa(most.법인, '이', '가')} 가장 많이 줄였습니다`, `줄인 금액 ${josa(won(most.줄인금액), '이', '가')} ${Number(month.slice(5))}월 말 재고의 ${dec(most.재고대비!, 2)}%입니다. 그다음으로 높은 ${josa(next.법인, '은', '는')} ${dec(next.재고대비!, 2)}%입니다. 창고 관리 방식이 달라서인지, 기록에 문제가 있는지 함께 살펴야 합니다.`, 2, most.줄인금액, loss.ids, q.alertIds({ indicators: ['INV-02'], entity: most.entity_code, since: q.period.from, limit: 4 })));
    if (still.rows.length) {
      const s = still.rows[0];
      findings.push(finding(`${STILL_DAYS}일 넘게 움직이지 않은 재고가 ${won(sum(still.rows, (x) => x.재고금액))}입니다`, `1,000만 원 이상인 품목만 세어 ${names(still.rows.map((x) => x.법인))}에 ${still.rows.length}개 품목입니다. 가장 큰 것은 ${s.법인}의 ${josa(s.품목, '으로', '로')}, ${q.day(s.마지막움직인날)} 뒤로 ${s.지난날수}일 동안 그대로이고 ${won(s.재고금액)}어치입니다. 팔 수 없는 재고라면 손실로 미리 잡아야 하고, 실물이 있는지도 확인해야 합니다.`, 2, sum(still.rows, (x) => x.재고금액), still.ids, q.alertIds({ refs: still.rows.map((x) => ({ table: 'items', entity: x.entity_code, id: x.item_code })), indicators: ['INV-01'], limit: 8 })));
      q.act(s.entity_code, 'INV', 7, `${s.법인}의 묵은 재고 ${still.rows.filter((x) => x.entity_code === s.entity_code).length}개 품목의 실물을 확인하고, 팔 계획이 없으면 평가손실을 계산합니다.`);
    }
    if (minus.rows.length) {
      const n = minus.rows[0];
      findings.push(finding(`수량이 0보다 작은 재고가 ${minus.rows.length}개 품목 있습니다`, `${names(minus.rows.map((x) => `${x.법인} ${x.품목}`), '개 품목')}입니다. 입고나 출고 기록이 빠졌다는 뜻이라 원가 계산도 함께 틀어집니다.`, 2, null, minus.ids, q.alertIds({ refs: minus.rows.map((x) => ({ table: 'items', entity: x.entity_code, id: x.item_code })), indicators: ['INV-03'], limit: 6 })));
      q.act(n.entity_code, 'INV', 5, `${n.법인} ${n.품목}의 입출고 전표를 맞춰 보고 빠진 기록을 넣습니다.`);
    }
    const slow = turn.rows.filter((x) => x.월 === month && x.회전일수 >= 75).sort((a, b) => b.회전일수 - a.회전일수);
    // 회전일수가 길다는 것만으로는 재고가 쌓이고 있다고 말할 수 없다. 앞선 달과 견준 흐름을 함께 말한다
    const was = slow.length ? turn.rows.find((x) => x.법인 === slow[0].법인 && x.월 < month) : undefined;
    const gap = was ? slow[0].회전일수 - was.회전일수 : 0;
    const drift = !was ? '업종이나 제품 특성상 원래 긴 곳인지 함께 봐야 합니다.'
      : gap >= 5 ? `${monthKo(was.월)}의 ${int(was.회전일수)}일보다 길어져, 파는 것보다 많이 사들이고 있지 않은지 봐야 합니다.`
        : gap <= -5 ? `${monthKo(was.월)}의 ${int(was.회전일수)}일보다는 짧아졌습니다.` : `${monthKo(was.월)}에도 ${int(was.회전일수)}일로 비슷해, 업종이나 제품 특성상 원래 긴 곳인지 확인하면 됩니다.`;
    if (slow.length && findings.length < 5) findings.push(finding(`${slow[0].법인}의 재고가 팔리기까지 ${int(slow[0].회전일수)}일이 걸립니다`, `재고 회전일수가 75일 이상인 곳은 ${names(slow.map((x) => x.법인))}입니다. 그만큼 오래 현금이 재고에 묶인다는 뜻입니다. ${drift}`, slow[0].회전일수 >= 90 ? 3 : 2, null, turn.ids, q.alertIds({ indicators: ['INV-04'], limit: 4 })));
    const clear = [loss.ok ? '줄인 조정' : '', still.ok ? '움직이지 않는 재고' : '', minus.ok ? '음수 재고' : ''].filter(Boolean);
    if (!findings.length) {
      const seen = await q.count('inventory_balances', `${Number(month.slice(5))}월 말 재고의 품목을 셉니다`, `${Number(month.slice(5))}월 말 재고`, `t.month = ${lit(month)}`);
      findings.push(clear.length ? finding('재고에서 눈에 띄는 점을 찾지 못했습니다', `${josa(clear.join(', '), '을', '를')} ${clear.length > 1 ? '모두 ' : ''}봤지만 ${q.among({ partial: [loss, still, minus].some((x) => x.partial) })}해당하는 것이 없었습니다.`, 1, null, [...seen.ids, ...turn.ids])
        : finding('재고에 문제가 있는지 볼 수 없었습니다', `재고의 수량과 금액, 마지막으로 움직인 날, 조정 기록을 받지 않았습니다. ${LINKABLE}`, 1, null, seen.ids));
    }

    return {
      title: '재고와 폐기 점검',
      headline: worst && top.length ? `${word} 동안 ${worst.법인}에서 재고 ${won(sum(top, (x) => x.줄인금액))}이 큰 조정 ${top.length}건으로 줄어 실제로 버렸는지 확인해야 합니다.` : still.rows.length ? `${loss.ok ? '한 번에 크게 줄인 재고는 없지만, ' : ''}${STILL_DAYS}일 넘게 움직이지 않은 재고가 ${won(sum(still.rows, (x) => x.재고금액))} 있습니다.` : minus.rows.length ? `수량이 0보다 작은 재고가 ${minus.rows.length}개 품목 있어 기록을 맞춰 봐야 합니다.` : worst ? `${word} 동안 줄인 재고는 ${won(sum(loss.rows, (x) => x.줄인금액))}이고, 한 번에 크게 줄인 건은 없습니다.` : clear.length ? '재고에서 눈에 띄는 점을 찾지 못했습니다.' : '재고를 볼 수 있는 자료를 받지 않아 살펴보지 못했습니다.',
      summary: [
        ...(loss.rows.length ? [`${word} 동안 조정으로 줄어든 재고는 ${int(sum(loss.rows, (x) => x.줄인건수))}건, ${won(sum(loss.rows, (x) => x.줄인금액))}입니다.`] : loss.ok ? [`${q.among(loss)}${word} 동안 재고를 줄인 조정은 없습니다.`] : []),
        ...(worst && top.length ? [`그 가운데 ${worst.법인}의 큰 조정 ${top.length}건이 ${josa(won(sum(top, (x) => x.줄인금액)), '을', '를')} 차지합니다.`] : []),
        ...(still.rows.length ? [`${STILL_DAYS}일 넘게 움직이지 않은 1,000만 원 이상 재고는 ${still.rows.length}개 품목, ${won(sum(still.rows, (x) => x.재고금액))}입니다.`] : still.ok ? [`${q.among(still)}반년 넘게 움직이지 않은 큰 재고는 없습니다.`] : []),
        ...(minus.ok ? [`${minus.rows.length ? '' : q.among(minus)}수량이 음수인 재고는 ${minus.rows.length ? `${minus.rows.length}개 품목입니다` : '없습니다'}.`] : []),
      ],
      findings: findings.slice(0, 5),
      limits: ['장부만 봤습니다. 창고에 실물이 있는지는 직접 세어 봐야 알 수 있습니다.', '유통기한이 지났거나 설계가 바뀌어 정말로 버린 재고일 수 있습니다. 폐기 확인서가 있으면 정상입니다.'],
    };
  },
};

// ───────────── 해외법인 비교 ─────────────
interface Size extends Row { entity_code: string; 법인: string; 매출: number; 영업이익률: number; 앞영업이익률: number | null; 판관비율: number | null }
interface Ratio extends Row { entity_code: string; 항목: string; 법인: string; 일억당금액: number; 다른법인평균: number | null; 배수: number | null; 금액: number }
interface Risk extends Row { entity_code: string; 법인: string; 위험도: number; 열린알림: number; 무거운알림: number }
interface Item extends Row { 이름: string; 날짜: string; 내용: string | null; 금액: number }
interface Kri extends Row { entity_code: string; indicator_id: string; 법인: string; 지표: string; 값: number | string; 단계: string }
interface Gap extends Row { entity_code: string; 법인: string; 상대법인: string; 월: string; 우리장부: number; 상대장부: number; 차이: number }
interface Past extends Row { 월: string; 일억당금액: number }

/** 견줄 항목. 규모가 다른 법인끼리도 맞댈 수 있게 1억 원당 금액으로 바꾼다. needs는 받지 않았으면 견줄 수 없는 자료, list는 그 항목이 동떨어졌을 때 펼쳐 볼 원장 */
const RATIO: Record<string, { item: string; base: string; needs: string[]; from: (a: string, b: string) => string; list: (code: string, a: string, b: string) => string }> = {
  접대비: { item: '접대비', base: '매출', needs: ['card_transactions.purpose', 'card_transactions.amount_krw', 'monthly_financials.revenue_krw'],
    from: (a, b) => `SELECT entity_code, month, amount FROM (SELECT entity_code, substr(used_at, 1, 7) AS month, amount_krw AS amount FROM card_transactions WHERE purpose = '접대비' AND approval_status IS NOT '취소' AND used_at >= '${a}' AND used_at < '${b}')`,
    list: (code, a, b) => `SELECT coalesce(merchant_name, '이름 모를 가맹점') AS 이름, substr(max(used_at), 1, 10) AS 날짜, concat_ws(', ', merchant_category, count(*) || '건') AS 내용, sum(amount_krw) AS 금액 FROM card_transactions WHERE entity_code = ${lit(code)} AND purpose = '접대비' AND approval_status IS NOT '취소' AND used_at >= '${a}' AND used_at < '${b}' GROUP BY merchant_name ORDER BY 금액 DESC LIMIT 20` },
  재고: { item: '재고 감액', base: '매출원가', needs: ['inventory_adjustments.adj_date', 'inventory_adjustments.value_krw', 'monthly_financials.cogs_krw'],
    from: (a, b) => `SELECT entity_code, substr(adj_date, 1, 7) AS month, -value_krw AS amount FROM inventory_adjustments WHERE value_krw < 0 AND adj_date >= '${a}' AND adj_date < '${b}'`,
    list: (code, a, b) => `SELECT coalesce((SELECT m.item_name FROM items m WHERE m.entity_code = i.entity_code AND m.item_code = i.item_code), i.item_code, '이름 모를 품목') AS 이름, adj_date AS 날짜, concat_ws(', ', warehouse, reason) AS 내용, -value_krw AS 금액 FROM inventory_adjustments i WHERE i.entity_code = ${lit(code)} AND value_krw < 0 AND adj_date >= '${a}' AND adj_date < '${b}' ORDER BY 금액 DESC LIMIT 20` },
  현금: { item: '현금 지급', base: '전체 지급', needs: ['payments.method', 'payments.amount_krw'],
    from: (a, b) => `SELECT entity_code, substr(paid_at, 1, 7) AS month, amount_krw AS amount FROM payments WHERE method = '현금' AND paid_at >= '${a}' AND paid_at < '${b}'`,
    list: (code, a, b) => `SELECT ${vendorName('p')} AS 이름, substr(p.paid_at, 1, 10) AS 날짜, p.memo AS 내용, p.amount_krw AS 금액 FROM payments p WHERE p.entity_code = ${lit(code)} AND p.method = '현금' AND p.paid_at >= '${a}' AND p.paid_at < '${b}' ORDER BY 금액 DESC LIMIT 20` },
  혼자: { item: '혼자 작성하고 승인한 지급', base: '전체 지급', needs: ['payments.created_by', 'payments.approved_by', 'payments.amount_krw'],
    from: (a, b) => `SELECT entity_code, substr(paid_at, 1, 7) AS month, amount_krw AS amount FROM payments WHERE created_by = approved_by AND paid_at >= '${a}' AND paid_at < '${b}'`,
    list: (code, a, b) => `SELECT ${vendorName('p')} AS 이름, substr(p.paid_at, 1, 10) AS 날짜, (SELECT w.emp_name FROM employees w WHERE w.entity_code = p.entity_code AND w.emp_id = p.created_by) || ' 작성과 승인' AS 내용, p.amount_krw AS 금액 FROM payments p WHERE p.entity_code = ${lit(code)} AND p.created_by = p.approved_by AND p.paid_at >= '${a}' AND p.paid_at < '${b}' ORDER BY 금액 DESC LIMIT 20` },
  반품: { item: '매출 반품', base: '매출', needs: ['sales_returns.return_date', 'sales_returns.amount_krw', 'monthly_financials.revenue_krw'],
    from: (a, b) => `SELECT entity_code, substr(return_date, 1, 7) AS month, amount_krw AS amount FROM sales_returns WHERE return_date >= '${a}' AND return_date < '${b}'`,
    list: (code, a, b) => `SELECT ${customerName('r')} AS 이름, r.return_date AS 날짜, r.reason AS 내용, r.amount_krw AS 금액 FROM sales_returns r WHERE r.entity_code = ${lit(code)} AND r.return_date >= '${a}' AND r.return_date < '${b}' ORDER BY 금액 DESC LIMIT 20` },
};
const BASES = (m0: string, m1: string): string => `b AS MATERIALIZED (SELECT entity_code, '매출' AS base, month, revenue_krw AS v FROM monthly_financials WHERE month BETWEEN '${m0}' AND '${m1}' UNION ALL SELECT entity_code, '매출원가', month, cogs_krw FROM monthly_financials WHERE month BETWEEN '${m0}' AND '${m1}' UNION ALL SELECT entity_code, '전체 지급', substr(paid_at, 1, 7), sum(amount_krw) FROM payments WHERE paid_at >= '${m0}-01' AND paid_at < '${addMonths(m1, 1)}-01' GROUP BY entity_code, substr(paid_at, 1, 7))`;

export const RATIO_ITEMS = Object.values(RATIO).map((x) => x.item);
/** 견줄 자료를 받지 않은 칸. 그 법인의 0원은 '없다'가 아니라 '모른다'라서 견주는 데서 뺀다 */
export const blindIn = (q: Inquiry, codes: string[], items = RATIO_ITEMS): Record<string, string[]> => Object.fromEntries(Object.values(RATIO).filter((x) => items.includes(x.item)).map((x) => { const { codes: ok } = q.able(x.needs, x.item, codes); return [x.item, codes.filter((c) => !ok.includes(c))]; }));
/** 항목마다 매출이나 지급 1억 원당 금액으로 바꾸고, 나머지 법인의 평균과 몇 배 차이인지 붙인다. blind는 blindIn이 준 것 */
export function ratioSql(codes: string[], m0: string, m1: string, items = RATIO_ITEMS, blind: Record<string, string[]> = {}): string {
  const [a, b] = [`${m0}-01`, `${addMonths(m1, 1)}-01`];
  const parts = Object.values(RATIO).filter((x) => items.includes(x.item)).map((x) => `SELECT entity_code, ${lit(x.item)} AS item, ${lit(x.base)} AS base, sum(amount) AS s FROM (${x.from(a, b)}) GROUP BY entity_code`).join('\n  UNION ALL ');
  return `WITH ${BASES(m0, m1)},
d AS (SELECT entity_code, base, sum(v) AS v FROM b WHERE entity_code IN ${inList(codes)} GROUP BY entity_code, base HAVING sum(v) > 0),
x AS MATERIALIZED (${parts}),
k AS (SELECT DISTINCT item, base FROM x), r AS MATERIALIZED (SELECT d.entity_code, k.item, coalesce((SELECT s FROM x WHERE x.entity_code = d.entity_code AND x.item = k.item), 0) AS s, d.v FROM d JOIN k ON k.base = d.base${Object.entries(blind).filter(([, c]) => c.length).map(([item, c], i) => `${i ? ' AND' : ' WHERE'} NOT (k.item = ${lit(item)} AND d.entity_code IN ${inList(c)})`).join('')}),
g AS (SELECT r.*, 100000000.0 * s / v AS per, sum(100000000.0 * s / v) OVER (PARTITION BY item) AS tot, count(*) OVER (PARTITION BY item) AS cnt FROM r)
SELECT g.entity_code, g.item AS 항목, e.short_name AS 법인, round(g.per, 0) AS 일억당금액, CASE WHEN g.cnt > 1 THEN round((g.tot - g.per) / (g.cnt - 1), 0) END AS 다른법인평균, CASE WHEN g.cnt > 1 AND g.tot - g.per >= 1 THEN round(g.per * (g.cnt - 1) / (g.tot - g.per), 1) END AS 배수, g.s AS 금액 FROM g JOIN entities e ON e.entity_code = g.entity_code ORDER BY 배수 DESC, 항목, 법인`;
}

/** 가장 동떨어진 칸. 다른 법인에 아예 없는 항목은 배수를 낼 수 없어, 눈에 띄는 금액일 때만 앞세운다. 견줄 다른 법인이 없으면(다른법인평균이 null) 동떨어졌다고 하지 않는다 */
const oddest = (r: Ratio[], q: Inquiry): Ratio[] => r.filter((x) => (x.배수 ?? 0) >= 2 || (x.배수 == null && x.다른법인평균 != null && x.금액 >= 1e7)).filter((x) => x.금액 >= 1e6 && q.codes.includes(x.entity_code)).sort((a, b) => (b.배수 ?? 3) - (a.배수 ?? 3));

export const overseas: Book = {
  id: 'overseas', needs: 'monthly_financials', title: '해외법인 비교 진단', minutes: 4, days: 90,
  desc: '규모가 다른 해외법인을 1억 원당 금액으로 맞춰 견주고, 혼자 동떨어진 곳을 골라 원장까지 내려갑니다.',
  goal: '해외법인을 서로 견줘 혼자 동떨어진 비용이나 지급이 있는 곳을 찾고, 까닭을 살펴 주세요.',
  plan: ['매출과 이익 견주기', '위험도와 알림 견주기', '비용과 지급을 같은 크기로 맞춰 견주기', '동떨어진 항목의 원장 읽기', '언제부터 달라졌는지 보기', '결산과 운영 지표 확인', '내부거래 잔액 맞추기'],
  async run(q): Promise<Draft> {
    const abroad = q.entities.filter((e) => e.entity_type === 'OVERSEAS').map((e) => e.entity_code);
    // 해외법인이 셋보다 적으면 견줄 상대가 모자라 볼 수 있는 다른 법인도 함께 견준다
    const codes = abroad.length >= 3 ? abroad : q.codes;
    const word = codes === abroad ? '해외법인' : '법인';
    const inside = (c: string): string => `${c} IN ${inList(codes)}`;
    const m1 = q.env.mart.get<{ m: string | null }>('SELECT max(month) AS m FROM monthly_financials WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND month <= :to', { codes: JSON.stringify(codes), to: monthOf(q.period.to) })?.m ?? addMonths(monthOf(q.today), -1);
    const m0 = q.periodGiven && monthOf(q.period.from) <= m1 ? monthOf(q.period.from) : addMonths(m1, -2);
    const n = monthsIn(m0, m1);
    const span = m0 === m1 ? monthKo(m1) : `${monthKo(m0)}부터 ${Number(m1.slice(5))}월까지`;
    const [a, b] = [`${m0}-01`, `${addMonths(m1, 1)}-01`];

    const size = await q.look<Size>({
      tool: 'compare_entities', title: `${span} ${codes.length > 1 ? `${word}의 매출과 이익을 견줍니다` : `${q.name(codes[0])}의 매출과 이익을 봅니다`}`, as: `${word}의 매출과 이익`, of: codes, needs: ['monthly_financials.revenue_krw', 'monthly_financials.operating_profit_krw'], parts: { '판매관리비 비율': ['monthly_financials.sga_krw'] }, keys: ['entity_code'], chart: { type: 'bar', x: '법인', y: ['영업이익률', '앞영업이익률'], format: 'pct' },
      hints: { 매출: { format: 'krw' }, 영업이익률: { format: 'pct' }, 앞영업이익률: { label: '그 앞 같은 기간', format: 'pct' }, 판관비율: { label: '판매관리비 비율', format: 'pct' } },
      sql: `SELECT f.entity_code, e.short_name AS 법인, sum(CASE WHEN f.month >= ${lit(m0)} THEN f.revenue_krw ELSE 0 END) AS 매출, round(100.0 * sum(CASE WHEN f.month >= ${lit(m0)} THEN f.operating_profit_krw ELSE 0 END) / nullif(sum(CASE WHEN f.month >= ${lit(m0)} THEN f.revenue_krw ELSE 0 END), 0), 1) AS 영업이익률, round(100.0 * sum(CASE WHEN f.month < ${lit(m0)} THEN f.operating_profit_krw ELSE 0 END) / nullif(sum(CASE WHEN f.month < ${lit(m0)} THEN f.revenue_krw ELSE 0 END), 0), 1) AS 앞영업이익률, round(100.0 * sum(CASE WHEN f.month >= ${lit(m0)} THEN f.sga_krw END) / nullif(sum(CASE WHEN f.month >= ${lit(m0)} THEN f.revenue_krw ELSE 0 END), 0), 1) AS 판관비율
FROM monthly_financials f JOIN entities e ON e.entity_code = f.entity_code WHERE ${inside('f.entity_code')} AND f.month BETWEEN ${lit(addMonths(m0, -n))} AND ${lit(m1)} GROUP BY f.entity_code ORDER BY 매출 DESC`,
      tell: (r) => { const d = maxBy(r.filter((x) => x.앞영업이익률 != null), (x) => (x.앞영업이익률 ?? 0) - x.영업이익률); return !r.length ? '월별 재무 자료가 없습니다.' : d && (d.앞영업이익률 ?? 0) - d.영업이익률 >= 1 ? `${d.법인}의 영업이익률이 ${pct(d.앞영업이익률)}에서 ${pct(d.영업이익률)}로 가장 많이 내렸습니다.` : d ? '영업이익률이 눈에 띄게 내린 곳은 없습니다.' : '앞선 달의 자료가 없어 이익이 나빠졌는지는 알 수 없습니다.'; },
    });
    const risk = await q.look<Risk>({
      tool: 'get_alerts', title: `${codes.length > 1 ? `${word}마다 ` : ''}위험도와 열린 알림을 봅니다`, as: `${word}의 위험도`, keys: ['entity_code'], chart: { type: 'hbar', x: '법인', y: ['위험도'], format: 'int' }, hints: { 위험도: { format: 'int' }, 열린알림: { label: '열린 알림', format: 'int' }, 무거운알림: { label: '그 가운데 경고 이상', format: 'int' } },
      sql: `SELECT s.entity_code, e.short_name AS 법인, round(s.score, 0) AS 위험도, s.open_count AS 열린알림, (SELECT count(*) FROM risk_alerts x WHERE x.entity_code = s.entity_code AND x.status <> '종결' AND x.severity >= 3) AS 무거운알림 FROM risk_scores s JOIN entities e ON e.entity_code = s.entity_code WHERE s.process = 'ALL' AND s.score_date = (SELECT max(score_date) FROM risk_scores) AND ${inside('s.entity_code')} ORDER BY s.score DESC`,
      tell: (r) => (r.length ? `${r.length > 1 ? `${josa(r[0].법인, '이', '가')} ${int(r[0].위험도)}점으로 가장 높고` : `${r[0].법인}의 위험도는 ${int(r[0].위험도)}점이고`}, 열린 알림은 ${int(r[0].열린알림)}건입니다.` : '위험도 기록이 없습니다.'),
    });

    const blind = blindIn(q, codes);
    const ratio = await q.look<Ratio>({
      tool: 'compare_entities', title: codes.length > 1 ? '접대비, 재고 감액, 현금 지급 같은 항목을 1억 원당 금액으로 맞춰 견줍니다' : '접대비, 재고 감액, 현금 지급 같은 항목을 1억 원당 금액으로 봅니다', why: '큰 법인은 금액이 크게 마련이라, 매출이나 지급 규모를 똑같이 맞춰야 혼자 동떨어진 곳이 보입니다.', as: '1억 원당 금액으로 견준 비용과 지급', keys: ['entity_code'],
      chart: codes.length > 1 ? { type: 'heat', x: '항목', y: ['배수'], series: '법인', format: 'num' } : { type: 'hbar', x: '항목', y: ['일억당금액'], format: 'krw' }, hints: { 일억당금액: { label: '1억 원당 금액', format: 'krw' }, 다른법인평균: { label: '다른 법인 평균', format: 'krw' }, 배수: { label: '다른 법인의 몇 배', format: 'num' } },
      sql: ratioSql(codes, m0, m1, RATIO_ITEMS, blind),
      tell: (r) => { const o = oddest(r, q)[0]; return !r.length ? '견줄 자료가 없습니다.' : codes.length === 1 ? `${josa(maxBy(r, (x) => x.일억당금액)?.항목 ?? '', '이', '가')} 1억 원당 ${won(maxBy(r, (x) => x.일억당금액)?.일억당금액)}으로 가장 큽니다.` : o ? `${o.법인}의 ${josa(o.항목, '이', '가')} ${o.배수 != null ? `다른 법인의 ${dec(o.배수)}배입니다` : '다른 법인에는 없습니다'}.` : '혼자 두 배 넘게 큰 항목은 없습니다.'; },
    });
    const odd = oddest(ratio.rows, q);
    const x = odd[0] ?? (codes.length === 1 ? maxBy(ratio.rows.filter((r) => r.금액 >= 1e6), (r) => r.일억당금액) : undefined);
    const def = x ? Object.values(RATIO).find((r) => r.item === x.항목) : undefined;
    let list: Look<Item> | null = null;
    let past: Look<Past> | null = null;
    if (x && def) {
      list = await q.look<Item>({
        title: `${x.법인}의 ${josa(x.항목, '이', '가')} 무엇으로 이루어졌는지 원장을 읽습니다`, why: x.배수 != null ? `다른 법인의 ${dec(x.배수)}배라 가장 먼저 파고듭니다. 한두 건이 큰 것인지, 늘 그런 것인지 봅니다.` : '가장 눈에 띄는 항목입니다. 한두 건이 큰 것인지, 늘 그런 것인지 봅니다.', as: `${x.법인}의 ${x.항목} 내역`, chart: { type: 'table' }, hints: { 날짜: { format: 'date' } }, sql: def.list(x.entity_code, a, b),
        tell: (r) => (r.length ? `가장 큰 것은 ${r[0].이름} ${won(r[0].금액)}입니다.` : '펼쳐 볼 내역이 없습니다.'),
      });
      const back = addMonths(m1, -8);
      past = await q.look<Past>({
        title: `${josa(x.항목, '이', '가')} 언제부터 이랬는지 달마다 봅니다`, as: `${x.법인}의 월별 ${x.항목} (${def.base} 1억 원당)`, chart: { type: 'line', x: '월', y: ['일억당금액'], format: 'krw' }, hints: { 일억당금액: { label: '1억 원당 금액', format: 'krw' } },
        sql: `WITH ${BASES(back, m1)}, x AS (SELECT month, sum(amount) AS s FROM (${def.from(`${back}-01`, b)}) WHERE entity_code = ${lit(x.entity_code)} GROUP BY month)
SELECT b.month AS 월, round(100000000.0 * coalesce((SELECT s FROM x WHERE x.month = b.month), 0) / b.v, 0) AS 일억당금액 FROM b WHERE b.entity_code = ${lit(x.entity_code)} AND b.base = ${lit(def.base)} AND b.v > 0 ORDER BY 월`,
        tell: (r) => { const top = maxBy(r, (y) => y.일억당금액); const first = r.slice(0, -n); const avg = first.length ? sum(first, (y) => y.일억당금액) / first.length : 0; const now = r.slice(-n); const cur = now.length ? sum(now, (y) => y.일억당금액) / now.length : 0; return !top ? '달마다 볼 자료가 없습니다.' : avg && cur > avg * 1.5 ? `${span} 평균이 앞선 달들의 평균보다 눈에 띄게 큽니다. 가장 큰 달은 ${monthKo(top.월)}입니다.` : `${span} 평균은 앞선 달들의 평균보다 크게 늘지 않았습니다. 가장 큰 달은 ${monthKo(top.월)}입니다.`; },
      });
    }
    const KRIS = "('SUB-02', 'SUB-04', 'TRY-04', 'TRY-05', 'TRY-06', 'O2C-07', 'INV-04', 'INV-05', 'HRM-04')";
    // 잰 값이 하나도 없으면 '모두 기준 안'이 아니라 모르는 것이다
    const measuredIn = new Set(q.env.mart.all<{ code: string }>(`SELECT DISTINCT entity_code AS code FROM kri_values WHERE month = :m AND indicator_id IN ${KRIS} AND entity_code IN (SELECT value FROM json_each(:codes))`, { m: m1, codes: JSON.stringify(codes) }).map((r) => r.code));
    const measured = measuredIn.size > 0;
    const unmeasured = codes.filter((c) => !measuredIn.has(c) && !q.bare.includes(c)).map((c) => q.name(c));
    const kri = await q.look<Kri>({
      tool: 'get_kri', title: '결산, 자금, 재고, 인력 지표에서 기준을 벗어난 곳을 찾습니다', as: '기준을 벗어난 결산과 운영 지표', keys: ['entity_code', 'indicator_id'], chart: { type: 'table' }, hints: { 값: { format: 'num' } },
      sql: `SELECT k.entity_code, k.indicator_id, e.short_name AS 법인, ${METRIC_SQL('k.indicator_id')} AS 지표, ${VALUE_SQL('k')} AS 값, CASE k.level WHEN 3 THEN '위험' WHEN 2 THEN '경고' ELSE '주의' END AS 단계 FROM kri_values k JOIN entities e ON e.entity_code = k.entity_code WHERE k.month = ${lit(m1)} AND k.level >= 1 AND ${inside('k.entity_code')} AND k.indicator_id IN ${KRIS} ORDER BY k.level DESC, 법인, 지표`,
      tell: (r) => (r.length ? `기준을 벗어난 지표가 ${r.length}개입니다. ${r[0].법인}의 ${josa(r[0].지표.replace(/\(.*\)$/, ''), '이', '가')} ${r[0].단계} 단계입니다.` : measured ? '기준을 벗어난 지표는 없습니다.' : '이 달에 점검한 결과가 없습니다.'),
    });
    const gap = await q.look<Gap>({
      title: '그룹 안에서 주고받은 돈이 두 장부에서 같은지 맞춥니다', why: '한쪽 장부에만 있는 금액은 연결 결산을 막고, 돈이 다른 데로 갔을 때도 이렇게 나타납니다.', as: '서로 맞지 않는 내부거래 잔액', of: codes, needs: ['intercompany_balances.amount_krw'], keys: ['entity_code'], chart: { type: 'table' }, hints: { 상대법인: { label: '상대 법인' }, 우리장부: { label: '이 법인 장부', format: 'krw' }, 상대장부: { label: '상대 장부', format: 'krw' }, 차이: { format: 'krw' } },
      sql: `SELECT o.entity_code, e.short_name AS 법인, p.short_name AS 상대법인, o.month AS 월, o.amount_krw AS 우리장부, t.amount_krw AS 상대장부, abs(o.amount_krw - t.amount_krw) AS 차이 FROM intercompany_balances o JOIN intercompany_balances t ON t.entity_code = o.counterparty_code AND t.month = o.month AND t.counterparty_code = o.entity_code AND t.side <> o.side JOIN entities e ON e.entity_code = o.entity_code JOIN entities p ON p.entity_code = o.counterparty_code
WHERE ${inside('o.entity_code')} AND o.month BETWEEN ${lit(m0)} AND ${lit(m1)} AND abs(o.amount_krw - t.amount_krw) >= 10000000 AND (NOT ${inside('o.counterparty_code')} OR o.side = '채권') ORDER BY 차이 DESC`,
      tell: (r) => (r.length ? `${r.length}번 맞지 않았습니다. ${monthKo(r[0].월)} ${josa(r[0].법인, '과', '와')} ${r[0].상대법인} 사이의 차이가 ${won(r[0].차이)}으로 가장 큽니다.` : q.single ? '볼 수 있는 법인이 하나라 상대 장부와 맞출 수 없습니다.' : '1,000만 원 이상 어긋난 잔액은 없습니다.'),
    });

    const findings: AgentFinding[] = [];
    const link = (code: string, item: string): string[] => q.alertIds({ indicators: { 접대비: ['AI-PEER', 'CRD-09', 'CRD-10'], '재고 감액': ['INV-02', 'AI-PEER'], '현금 지급': ['SUB-03'], '혼자 작성하고 승인한 지급': ['P2P-06', 'TRY-03'], '매출 반품': ['O2C-03', 'AI-TRD'] }[item] ?? [], entity: code, limit: 6 });
    const baseOf = (item: string): string => Object.values(RATIO).find((r) => r.item === item)?.base ?? '';
    if (x && codes.length > 1) {
      findings.push(finding(x.배수 != null ? `${x.법인}의 ${josa(x.항목, '이', '가')} 다른 ${word}의 ${dec(x.배수)}배입니다` : `${x.법인}에만 ${josa(x.항목, '이', '가')} 있습니다`,
        `${span} ${baseOf(x.항목)} 1억 원마다 ${won(x.일억당금액)}이고, 다른 ${word}${x.배수 != null ? `은 평균 ${won(x.다른법인평균)}입니다` : '에는 없습니다'}. 모두 ${won(x.금액)}입니다. ${list?.rows[0] ? `가장 큰 것은 ${list.rows[0].이름} ${won(list.rows[0].금액)}입니다. ` : ''}영업 방식이나 현지 관행 때문일 수 있으므로, 까닭을 설명할 자료가 있는지 먼저 묻습니다.`,
        (x.배수 ?? 0) >= 4 || x.배수 == null ? 3 : 2, x.금액, [...ratio.ids, ...(list?.ids ?? []), ...(past?.ids ?? [])], link(x.entity_code, x.항목)));
      q.act(x.entity_code, 'SUB', 5, `${x.법인}의 ${josa(x.항목, '이', '가')} 다른 법인보다 많은 까닭을 받고, 금액이 큰 ${Math.min(5, list?.rows.length ?? 0) || 1}건의 증빙을 확인합니다.`);
      const rest = odd.slice(1);
      const more = rest.slice(0, 3);
      if (more.length) findings.push(finding(`동떨어진 항목이 ${rest.length}개 더 있습니다`, `${rest.length > more.length ? '차이가 큰 것부터 적으면 ' : ''}${more.map((y) => `${y.법인}의 ${josa(y.항목, '은', '는')} ${y.배수 != null ? `다른 ${word}의 ${dec(y.배수)}배` : `다른 ${word}에는 없는 ${won(y.금액)}`}`).join(', ')}입니다. 업무 방식이 달라서 생긴 차이인지 함께 확인합니다.`, 2, null, ratio.ids, [...new Set(more.flatMap((y) => link(y.entity_code, y.항목).slice(0, 3)))]));
    }
    if (x && codes.length === 1 && past?.rows.length) {
      const now = past.rows.slice(-n);
      const old = past.rows.slice(0, -n);
      const [cur, was] = [now, old].map((r) => (r.length ? sum(r, (y) => y.일억당금액) / r.length : 0));
      const top = maxBy(past.rows, (y) => y.일억당금액)!;
      const up = was > 0 && cur > was * 1.5;
      findings.push(finding(up ? `${josa(x.항목, '이', '가')} 앞선 달들의 평균보다 많아졌습니다` : `${josa(x.항목, '은', '는')} 앞선 달들의 평균보다 크게 늘지 않았습니다`, `${span} ${baseOf(x.항목)} 1억 원마다 ${won(x.일억당금액)}이고 모두 ${won(x.금액)}입니다. 최근 아홉 달 가운데 가장 컸던 달은 ${monthKo(top.월)}로 1억 원마다 ${won(top.일억당금액)}이었습니다. ${list?.rows[0] ? `이 기간에 가장 큰 것은 ${list.rows[0].이름} ${won(list.rows[0].금액)}입니다.` : ''}`.trim(), up ? 2 : 1, x.금액, [...ratio.ids, ...past.ids, ...(list?.ids ?? [])], up ? link(x.entity_code, x.항목) : []));
      if (up) q.act(x.entity_code, 'SUB', 5, `${josa(x.항목, '이', '가')} 늘어난 까닭을 받고, 금액이 큰 ${Math.min(5, list?.rows.length ?? 0) || 1}건의 증빙을 확인합니다.`);
    }
    const fall = maxBy(size.rows.filter((r) => r.앞영업이익률 != null), (r) => (r.앞영업이익률 ?? 0) - r.영업이익률);
    if (fall && (fall.앞영업이익률 ?? 0) - fall.영업이익률 >= 1) findings.push(finding(`${fall.법인}의 영업이익률이 ${pct(fall.앞영업이익률)}에서 ${pct(fall.영업이익률)}로 내렸습니다`, `${span} 매출은 ${won(fall.매출)}${fall.판관비율 != null ? `이고 판매관리비는 매출의 ${pct(fall.판관비율)}` : ''}입니다. 매출이 줄어서인지 비용이 늘어서인지 월별 손익을 받아 가려야 합니다.`, 2, null, size.ids, q.alertIds({ indicators: ['SUB-04', 'AI-TRD'], entity: fall.entity_code, limit: 4 })));
    if (gap.rows.length) {
      const g = gap.rows[0];
      findings.push(finding(`${josa(g.법인, '과', '와')} ${g.상대법인}의 장부가 ${won(g.차이)} 어긋납니다`, `${monthKo(g.월)} 말에 ${g.법인} 장부는 ${won(g.우리장부)}, ${g.상대법인} 장부는 ${won(g.상대장부)}입니다. ${gap.rows.length > 1 ? `${span} 이렇게 1,000만 원 이상 어긋난 경우가 모두 ${gap.rows.length}번입니다. ` : ''}물건이 오가는 중이어서 생긴 시차인지, 한쪽이 기록을 빠뜨렸는지 확인합니다.`, 3, g.차이, gap.ids, q.alertIds({ indicators: ['SUB-01'], limit: 6 })));
      q.act(g.entity_code, 'SUB', 7, `${josa(g.법인, '과', '와')} ${g.상대법인}의 ${monthKo(g.월)} 거래 명세를 맞춰 보고, 차이가 난 까닭을 적어 둡니다.`);
    }
    if (kri.rows.length) {
      const show = kri.rows.slice(0, 3);
      findings.push(finding(`결산과 운영 지표 ${kri.rows.length}개가 기준을 벗어났습니다`, `${kri.rows.length > show.length ? '급한 것부터 적으면 ' : ''}${[...new Set(show.map((r) => r.법인))].map((e) => `${e}의 ${show.filter((r) => r.법인 === e).map((r) => `${josa(r.지표.replace(/\(.*\)$/, ''), '이', '가')} ${valued(r.값, r.지표)}`).join(', ')}`).join(', ')}입니다. ${show.some((r) => r.indicator_id === 'SUB-02') ? '결산이 늦는 곳은 문제가 있어도 늦게 드러나므로 먼저 손봅니다.' : '한 달만 그런 것인지 지표 화면에서 흐름을 함께 봅니다.'}`, show[0].단계 === '위험' ? 3 : 2, null, kri.ids, [...new Set(show.flatMap((r) => q.alertIds({ indicators: [r.indicator_id], entity: r.entity_code, limit: 2 })))]));
      q.act(show[0].entity_code, show[0].indicator_id.slice(0, 3) as 'SUB', 7, `${show[0].법인}의 ${josa(show[0].지표.replace(/\(.*\)$/, ''), '이', '가')} 기준을 벗어난 까닭과 되돌릴 계획을 받습니다.`);
    }
    const r0 = risk.rows[0];
    if (r0 && findings.length < 3) findings.push(finding(`${codes.length > 1 ? `위험도가 가장 높은 곳은 ${r0.법인}입니다` : `${r0.법인}의 위험도는 ${int(r0.위험도)}점입니다`}`, `${codes.length > 1 ? `${int(r0.위험도)}점이고, ` : ''}끝나지 않은 알림은 ${int(r0.열린알림)}건입니다. ${ofWhich(r0.열린알림, r0.무거운알림)} 알림 화면에서 무거운 순서로 확인하면 됩니다.`, r0.위험도 >= 70 ? 4 : r0.위험도 >= 45 ? 3 : 2, null, risk.ids, q.alertIds({ entity: r0.entity_code, limit: 6 })));
    if (!findings.length) findings.push(finding('혼자 동떨어진 법인을 찾지 못했습니다', ratio.rows.length ? '견줄 수 있는 비용과 지급을 모두 맞춰 봤지만 두 배 넘게 차이 나는 곳이 없었습니다.' : '비용과 지급은 견줄 자료가 없어 매출과 이익만 견줬습니다.', 1, null, size.ids.length + ratio.ids.length ? [...size.ids, ...ratio.ids] : (await q.count('monthly_financials', '견준 달의 재무 자료를 셉니다', '견준 달의 재무 자료', `t.month BETWEEN ${lit(m0)} AND ${lit(m1)}`)).ids));

    return {
      title: codes === abroad ? '해외법인 비교 진단' : q.single ? `${q.name(q.codes[0])} 진단` : '담당 법인 비교 진단',
      headline: x && codes.length > 1 ? `${x.법인}의 ${josa(x.항목, '이', '가')} ${baseOf(x.항목)} 1억 원마다 ${won(x.일억당금액)}${x.배수 != null ? `으로, 다른 ${word}의 ${dec(x.배수)}배입니다` : `인데 다른 ${word}에는 없습니다`}.` : findings[0].severity > 1 ? `${findings[0].title}.` : q.single && size.rows.length ? `${size.rows[0].법인}의 영업이익률은 ${pct(size.rows[0].영업이익률)}이고, 앞선 달보다 크게 나빠진 항목은 없습니다.` : `${word} 가운데 혼자 동떨어진 곳은 찾지 못했습니다.`,
      summary: [
        ...(size.rows.length ? [codes.length > 1 ? `${word} ${size.rows.length}곳을 ${span}의 숫자로 견줬습니다.` : `${size.rows[0].법인}의 ${span} 매출은 ${won(size.rows[0].매출)}, 영업이익률은 ${pct(size.rows[0].영업이익률)}입니다.`] : [`${size.ok ? '견줄 달의 재무 자료가 없어' : because(size)} 이익은 견주지 못했습니다.`]),
        ...(x && codes.length > 1 ? [`가장 동떨어진 것은 ${x.법인}의 ${josa(x.항목, '이며', '며')}, 이 기간에 ${won(x.금액)}입니다.`] : []),
        ...(r0 ? [codes.length > 1 ? `위험도는 ${josa(r0.법인, '이', '가')} ${int(r0.위험도)}점으로 가장 높습니다.` : `위험도는 ${int(r0.위험도)}점이고 끝나지 않은 알림은 ${int(r0.열린알림)}건입니다.`] : []),
        ...(gap.rows.length ? [`내부거래 잔액이 1,000만 원 이상 어긋난 경우는 ${gap.rows.length}번입니다.`] : q.single || !gap.ok ? [] : [`${q.among(gap)}크게 어긋난 내부거래 잔액은 없습니다.`]),
        ...(kri.rows.length ? [`결산과 운영 지표 가운데 기준을 벗어난 것은 ${kri.rows.length}개입니다.`] : measured ? [`${unmeasured.length ? '점검한 법인의 ' : ''}결산과 운영 지표는 모두 기준 안에 있습니다.`] : []),
      ],
      findings: findings.slice(0, 5),
      limits: ['현지 법과 상관습은 숫자에 나타나지 않습니다. 동떨어졌다는 것은 물어볼 까닭이 있다는 뜻이지 잘못이라는 뜻이 아닙니다.', '외화 거래는 거래일의 환율로 바꾼 원화 금액으로 견줬습니다.', ...(unmeasured.length ? [`${josa(names(unmeasured), '은', '는')} ${monthKo(m1)}의 결산과 운영 지표를 점검한 결과가 없습니다. 모두 기준 안이라는 뜻은 아닙니다.`] : []), ...(codes === abroad ? [] : q.single ? ['볼 수 있는 법인이 하나뿐이라 다른 법인과 견주지 못했습니다.'] : ['범위에 해외법인이 셋보다 적어 국내 법인도 함께 견줬습니다.'])],
    };
  },
};

const monthsIn = (a: string, b: string): number => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5)) - Number(a.slice(5)) + 1;
