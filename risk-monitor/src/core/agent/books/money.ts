// 돈이 나가는 길을 따라가는 절차 셋: 바뀐 계좌로 나간 지급, 구매와 지급 통제, 거래처와 임직원의 연결
import type { Row } from '../../db/types.ts';
import { dateTimeKo, int, josa, pct, won } from '../../format.ts';
import type { AgentFinding } from '../../api/contract.ts';
import { hasTime } from '../../time.ts';
import { LINKABLE, because, finding, inList, lit } from '../inquiry.ts';
import type { Draft, Inquiry, Look, Period } from '../inquiry.ts';
import { emp, maxBy, names, sum, vendorName } from '../say.ts';
import type { Book } from './book.ts';

/** 거래처와 임직원의 계좌와 전화번호를 맞춰 볼 때 저마다 있어야 하는 자료. 한쪽만 받았으면 그것은 맞춰 볼 수 없다 */
const SHARED = { 계좌번호: ['vendors.bank_account', 'employees.bank_account'], 전화번호: ['vendors.phone', 'employees.phone'] };
const SHARED_PARTS = Object.fromEntries(Object.entries(SHARED).map(([k, needs]) => [`임직원과 ${josa(k, '이', '가')} 같은 거래처`, needs]));
/** 실제로 맞춰 본 것. '계좌번호나 전화번호' */
const matched = (q: Inquiry, codes = q.codes): string => Object.entries(SHARED).filter(([, needs]) => q.having(...needs).some((c) => codes.includes(c))).map(([k]) => k.replace('계좌번호', '계좌')).join('나 ');
const YES = (cond: string): string => `CASE WHEN ${cond} THEN '예' ELSE '아니오' END`;
/** 지급에 관한 자료만으로는 알 수 없는 것 */
const OUTSIDE = 'ERP에서 받은 자료만 봤습니다. 거래처에 전화로 확인한 기록이나 이메일은 들어 있지 않습니다.';

// ───────────── 바뀐 계좌로 나간 지급 ─────────────
interface Change extends Row { entity_code: string; vendor_id: string; change_id: string; 법인: string; 거래처: string; 변경일시: string; 변경자: string | null; 승인자: string | null }
interface Paid extends Row { entity_code: string; vendor_id: string; invoice_id: string | null; payment_id: string; created_by: string | null; 법인: string; 거래처: string; 지급일시: string; 지난날수: number; 지급금액: number; 변경자: string | null; 지급작성자: string | null; 같은사람: string }
const RISK_DAYS = 14;
const RISK_KRW = 10_000_000;

export const bank: Book = {
  id: 'bank', needs: 'payments', title: '바뀐 계좌로 나간 지급 추적', minutes: 3, days: 180,
  desc: '거래처 계좌를 바꾼 기록에서 출발해, 그 뒤 나간 돈과 처리한 사람을 따라갑니다.',
  goal: '최근 계좌를 바꾼 거래처에 나간 지급을 찾아, 거래처를 사칭한 송금 요청이었을 가능성을 살펴 주세요.',
  plan: ['계좌를 바꾼 거래처 찾기', '바뀐 계좌로 나간 지급 찾기', '의심되는 지급의 앞뒤 과정 맞추기', '처리한 사람의 다른 거래 보기', '등록된 계좌와 다른 곳으로 나간 지급 찾기', '계좌 변경 통제 확인'],
  async run(q): Promise<Draft> {
    const changes = (p: Period | null) => `SELECT c.entity_code, c.vendor_id, c.change_id, e.short_name AS 법인, ${vendorName('c')} AS 거래처, c.changed_at AS 변경일시, ${emp('c.changed_by')} AS 변경자, ${emp('c.approved_by')} AS 승인자
FROM vendor_changes c JOIN entities e ON e.entity_code = c.entity_code
WHERE c.field = '계좌번호'${p ? ` AND ${q.within('c.changed_at', p)}` : ` AND c.changed_at < ${lit(q.period.to)}`} ORDER BY c.changed_at DESC, c.change_id`;
    const tell = (r: Change[]): string => (r.length ? `거래처 ${new Set(r.map((x) => `${x.entity_code}|${x.vendor_id}`)).size}곳이 계좌를 바꿨습니다. 가장 최근은 ${q.day(r[0].변경일시)} ${r[0].법인}의 ${r[0].거래처}입니다.` : '계좌를 바꾼 거래처가 없습니다.');
    const CHANGES = ['vendor_changes.vendor_id', 'vendor_changes.field', 'vendor_changes.changed_at', 'vendor_changes.new_value'];
    const PAID = ['payments.vendor_id', 'payments.payee_account', 'payments.amount_krw'];
    let list = await q.look<Change>({ title: `${q.period.label} 동안 계좌번호를 바꾼 거래처를 찾습니다`, as: '계좌를 바꾼 거래처', needs: CHANGES, sql: changes(q.period), keys: ['entity_code', 'vendor_id', 'change_id'], chart: { type: 'table' }, tell });
    let widened = false;
    if (list.ok && list.rows.length < 3) {
      widened = true;
      const more = await q.look<Change>({ title: '건수가 적어 자료가 있는 전체 기간으로 넓힙니다', why: '비교할 만한 다른 변경 건이 있어야 이번 건이 평소와 다른지 알 수 있습니다.', as: '전체 기간에 계좌를 바꾼 거래처', needs: CHANGES, sql: changes(null), keys: ['entity_code', 'vendor_id', 'change_id'], chart: { type: 'table' }, tell });
      if (more.rows.length > list.rows.length) list = more;
    }
    const vendors = new Set(list.rows.map((x) => `${x.entity_code}|${x.vendor_id}`)).size;

    const paid: Look<Paid> = list.rows.length ? await q.look<Paid>({
      title: `계좌를 바꾼 거래처 ${vendors}곳에서 그 뒤 60일 안에 새 계좌로 나간 지급을 찾습니다`, why: '거래처를 사칭한 요청은 계좌를 바꾸게 한 뒤 며칠 안에 큰돈을 보내게 하는 일이 많습니다.', as: '계좌를 바꾼 뒤 60일 안에 새 계좌로 나간 지급', exact: true, needs: [...CHANGES, ...PAID],
      keys: ['entity_code', 'vendor_id', 'invoice_id', 'created_by'], hints: { payment_id: { label: '지급번호' }, 변경일시: { label: '계좌 변경 일시' }, 지난날수: { label: '계좌를 바꾼 뒤 지난 날', format: 'days' }, 같은사람: { label: '변경자와 작성자가 같은가' }, 급한고액: { label: `${RISK_DAYS}일 안에 나간 ${won(RISK_KRW)} 이상인가` } },
      sql: `SELECT p.entity_code, p.vendor_id, p.invoice_id, p.created_by, p.payment_id, e.short_name AS 법인, ${vendorName('c')} AS 거래처, c.changed_at AS 변경일시, p.paid_at AS 지급일시, days_between(c.changed_at, p.paid_at) AS 지난날수, p.amount_krw AS 지급금액, ${emp('c.changed_by')} AS 변경자, ${emp('p.created_by')} AS 지급작성자, CASE WHEN c.changed_by = p.created_by THEN '예' WHEN c.changed_by <> p.created_by THEN '아니오' ELSE '모름' END AS 같은사람, ${YES(`days_between(c.changed_at, p.paid_at) <= ${RISK_DAYS} AND p.amount_krw >= ${RISK_KRW}`)} AS 급한고액
FROM vendor_changes c JOIN payments p ON p.entity_code = c.entity_code AND p.vendor_id = c.vendor_id AND p.paid_at > c.changed_at AND p.paid_at < date(c.changed_at, '+61 days') AND digits(p.payee_account) = digits(c.new_value)
JOIN entities e ON e.entity_code = c.entity_code
WHERE c.field = '계좌번호'${widened ? '' : ` AND ${q.within('c.changed_at')}`} ORDER BY 지난날수, p.amount_krw DESC`,
      chart: { type: 'scatter', x: '지난날수', y: ['지급금액'], format: 'krw' },
      tell: (r) => {
        const near = r.filter((x) => x.지난날수 <= RISK_DAYS && x.지급금액 >= RISK_KRW);
        return near.length ? `변경한 지 ${RISK_DAYS}일 안에 나간 고액 지급이 ${near.length}건이고, 모두 ${won(sum(near, (x) => x.지급금액))}입니다.` : r.length ? `새 계좌로 ${r.length}건이 나갔지만, 변경한 지 ${RISK_DAYS}일 안에 나간 고액 지급은 없습니다.` : '그 안에 새 계좌로 나간 지급은 없습니다.';
      },
    }) : { id: '', ids: [], rows: [], ok: true, truncated: false };
    const near = paid.rows.filter((x) => x.지난날수 <= RISK_DAYS && x.지급금액 >= RISK_KRW).sort((a, b) => Number(b.같은사람 === '예') - Number(a.같은사람 === '예') || b.지급금액 - a.지급금액);
    const top = near[0];
    const paidText = paid.rows.length ? `바꾼 뒤 60일 안에 새 계좌로 나간 지급은 ${paid.rows.length}건입니다` : `${q.among(paid)}바꾼 뒤 두 달 안에 새 계좌로 나간 지급은 없습니다`;

    interface Step extends Row { 일시: string; 일: string; 번호: string; 담당자: string | null; 금액: number | null }
    let path: Look<Step> | null = null;
    interface Habit extends Row { 거래처: string; 지급건수: number; 지급금액: number; /** 시각을 모르면 null */ 밤지급: number | null }
    let habit: Look<Habit> | null = null;
    if (top) {
      const [ent, inv] = [lit(top.entity_code), lit(top.invoice_id)];
      // 지급에서 송장, 송장에서 발주와 입고로 이어지는 번호를 받지 않았으면 없는 것이 아니라 모르는 것이다
      const CHAIN = { 발주: ['payments.invoice_id', 'ap_invoices.po_no', 'purchase_orders'], 입고: ['payments.invoice_id', 'ap_invoices.po_no', 'goods_receipts.po_no', 'goods_receipts.gr_date'], '송장 등록': ['payments.invoice_id', 'ap_invoices.posting_date|ap_invoices.invoice_date'] };
      path = await q.look<Step>({
        title: `${top.거래처}에 ${won(top.지급금액)}이 나가기까지를 시간순으로 맞춰 봅니다`, why: '정상 거래라면 발주, 입고, 송장이 차례로 있고 계좌 변경은 지급과 떨어져 있습니다.', as: '이 지급의 앞뒤에 있었던 일', of: [top.entity_code], needs: [], parts: Object.fromEntries(Object.entries(CHAIN).map(([k, needs]) => [`이 지급에 이어지는 ${k} 기록`, needs])), chart: { type: 'table' },
        sql: `SELECT 일시, 일, 번호, 담당자, 금액 FROM (
  SELECT c.changed_at AS 일시, '계좌 변경' AS 일, c.change_id AS 번호, ${emp('c.changed_by')} AS 담당자, NULL AS 금액 FROM vendor_changes c WHERE c.entity_code = ${ent} AND c.vendor_id = ${lit(top.vendor_id)} AND c.field = '계좌번호'
  UNION ALL SELECT o.po_date, '발주', o.po_no, ${emp('o.requester_id')}, o.amount_krw FROM ap_invoices i JOIN purchase_orders o ON o.entity_code = i.entity_code AND o.po_no = i.po_no WHERE i.entity_code = ${ent} AND i.invoice_id = ${inv}
  UNION ALL SELECT g.gr_date, '입고', g.gr_no, ${emp('g.inspected_by')}, NULL FROM ap_invoices i JOIN goods_receipts g ON g.entity_code = i.entity_code AND g.po_no = i.po_no WHERE i.entity_code = ${ent} AND i.invoice_id = ${inv}
  UNION ALL SELECT coalesce(i.posting_date, i.invoice_date), '송장 등록', i.invoice_id, ${emp('i.created_by')}, i.amount_krw FROM ap_invoices i WHERE i.entity_code = ${ent} AND i.invoice_id = ${inv}
  UNION ALL SELECT p.paid_at, '지급 실행', p.payment_id, ${emp('p.created_by')}, p.amount_krw FROM payments p WHERE p.entity_code = ${ent} AND p.payment_id = ${lit(top.payment_id)}
  UNION ALL SELECT p.approved_at, '지급 승인', p.payment_id, ${emp('p.approved_by')}, p.amount_krw FROM payments p WHERE p.entity_code = ${ent} AND p.payment_id = ${lit(top.payment_id)}
  UNION ALL SELECT b.txn_at, '은행 출금', b.txn_id, ${emp('b.initiated_by')}, b.amount_krw FROM bank_transactions b WHERE b.entity_code = ${ent} AND b.payment_id = ${lit(top.payment_id)}
) WHERE 일시 IS NOT NULL ORDER BY 일시, 일 = '은행 출금', 일`,
        tell: (r) => {
          const has = (k: string): boolean => r.some((x) => x.일 === k);
          // 받지 않은 자료의 기록이 없는 것은 거래의 흠이 아니다
          const known = Object.entries(CHAIN).filter(([, needs]) => q.having(...needs).includes(top.entity_code)).map(([k]) => k);
          const missing = known.filter((k) => !has(k));
          return !known.length ? '발주, 입고, 송장과 이어지는 번호를 받지 않아 지급하기까지의 과정은 맞춰 보지 못했습니다.' : missing.length ? `이 지급에 이어지는 ${missing.join(', ')} 기록이 없습니다.` : `${josa(known.join(', ').replace('송장 등록', '송장'), '은', '는')} ${known.length > 1 ? '모두 ' : ''}있습니다. 거래 자체보다 받는 계좌가 맞는지가 핵심입니다.`;
        },
      });
      const same = top.같은사람 === '예';
      if (top.created_by) habit = await q.look<Habit>({
        title: `${same ? `계좌를 바꾸고 지급도 작성한 ${josa(top.변경자 ?? '담당자', '이', '가')}` : `${josa(top.지급작성자 ?? '작성자', '이', '가')}`} 작성한 지급을 모두 봅니다`, why: same ? '한 사람이 두 일을 모두 했으므로 다른 거래처에서도 같은 일이 있었는지 확인합니다.' : `계좌를 바꾼 사람과 지급을 작성한 사람${top.같은사람 === '모름' ? '이 같은지는 알 수 없습니다' : '은 다릅니다'}. 작성자의 평소 업무 범위인지 확인합니다.`, as: '같은 작성자가 처리한 지급',
        sql: `SELECT ${vendorName('p')} AS 거래처, count(*) AS 지급건수, sum(p.amount_krw) AS 지급금액, sum(CASE WHEN substr(p.paid_at, 12) > '00:00:00' THEN CAST(substr(p.paid_at, 12, 2) AS INTEGER) >= 22 OR CAST(substr(p.paid_at, 12, 2) AS INTEGER) < 6 END) AS 밤지급 FROM payments p
WHERE p.entity_code = ${ent} AND ${q.within('p.paid_at')} AND p.created_by = (SELECT created_by FROM payments WHERE entity_code = ${ent} AND payment_id = ${lit(top.payment_id)}) GROUP BY p.vendor_id ORDER BY 지급금액 DESC`,
        hints: { 밤지급: { label: '밤 10시~새벽 6시 지급', format: 'int' } }, chart: { type: 'hbar', x: '거래처', y: ['지급금액'], format: 'krw' },
        tell: (r) => { const night = sum(r, (x) => x.밤지급); const here = String(top.지급일시).slice(0, 10); return `${q.period.label} 동안 ${here >= q.period.from && here <= q.period.to ? '이 지급을 넣어 ' : ''}거래처 ${r.length}곳에 ${int(sum(r, (x) => x.지급건수))}건을 작성했습니다.${r.every((x) => x.밤지급 == null) ? '' : night ? ` 밤에 나간 지급은 ${night}건입니다.` : ' 밤에 나간 지급은 없습니다.'}`; },
      });
    }

    interface Odd extends Row { entity_code: string; payment_id: string; 법인: string; 거래처: string; 지급일시: string; 지급금액: number; 변경기록: string }
    // 바꾸기 전 계좌를 받지 않았으면 예전 계좌로 나간 것도 변경 기록이 없는 것처럼 보인다
    const logged = q.having(...CHANGES, 'vendor_changes.old_value');
    const odd = await q.look<Odd>({
      title: '거래처에 등록된 계좌와 다른 계좌로 나간 지급을 찾습니다', why: top ? '변경 기록을 남기지 않고 지급할 때만 계좌를 바꿔 적는 방법도 있기 때문입니다.' : '계좌 변경 쪽에서 눈에 띄는 건이 없어, 변경 기록 없이 다른 계좌로 보낸 경우를 봅니다.', as: '등록된 계좌와 다른 계좌로 나간 지급', exact: true, needs: [...PAID, 'vendors.bank_account'], keys: ['entity_code'], hints: { payment_id: { label: '지급번호' }, 변경기록: { label: '이 계좌의 변경 기록' } }, chart: { type: 'table' },
      sql: `SELECT p.entity_code, p.payment_id, e.short_name AS 법인, v.vendor_name AS 거래처, p.paid_at AS 지급일시, p.amount_krw AS 지급금액, CASE WHEN EXISTS (SELECT 1 FROM vendor_changes c WHERE c.entity_code = p.entity_code AND c.vendor_id = p.vendor_id AND c.field = '계좌번호' AND digits(p.payee_account) IN (digits(c.old_value), digits(c.new_value))) THEN '있음' WHEN p.entity_code IN ${inList(logged)} THEN '없음' ELSE '모름' END AS 변경기록
FROM payments p JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id JOIN entities e ON e.entity_code = p.entity_code
WHERE ${q.within('p.paid_at')} AND p.payee_account IS NOT NULL AND v.bank_account IS NOT NULL AND digits(p.payee_account) <> digits(v.bank_account) ORDER BY 변경기록 = '있음', 변경기록 = '모름', p.amount_krw DESC`,
      tell: (r) => { const none = r.filter((x) => x.변경기록 === '없음'); const blind = r.filter((x) => x.변경기록 === '모름'); return !r.length ? '지급 기록에 적힌 돈은 모두 등록된 계좌로 나갔습니다. 지급 기록 없이 은행에서 바로 나간 이체는 자금 지표가 따로 봅니다.' : none.length ? `변경 기록이 없는데 다른 계좌로 나간 지급이 ${none.length}건 있습니다.` : blind.length ? `지금 등록된 계좌와 다른 곳으로 나간 지급이 ${blind.length}건 있습니다. 예전 계좌가 적힌 변경 기록을 받지 않아 예전 계좌인지는 알 수 없습니다.` : `${r.length}건이 지금 등록된 계좌와 다르지만, 모두 변경 기록에 있는 예전 계좌로 나간 지급입니다.`; },
    });
    const bare = odd.rows.filter((x) => x.변경기록 === '없음');
    /** 계좌를 바꾼 기록을 받지 않아 예전 계좌로 나간 것인지 가릴 수 없는 지급 */
    const blind = bare.length ? [] : odd.rows.filter((x) => x.변경기록 === '모름');

    /** 자료를 받지 않아 모르는 수는 null */
    interface Ctl extends Row { entity_code: string; 법인: string; 변경건수: number | null; 혼자처리: number | null; 두권한계정: number | null }
    const [SIGNED, ROLES] = [['vendor_changes.field', 'vendor_changes.approved_by'], ['user_roles.role_name']];
    const [signed, roles] = [q.having(...SIGNED), q.having(...ROLES)];
    const ctl = await q.look<Ctl>({
      tool: 'compare_entities', title: q.single ? '계좌 변경을 혼자 끝낼 수 있는지 봅니다' : '계좌 변경을 혼자 끝낼 수 있는 법인이 있는지 견줍니다', why: '거래처 정보를 바꾸는 권한과 돈을 보내는 권한을 한 사람이 함께 가지면 막을 사람이 없습니다.', as: '계좌 변경 통제', keys: ['entity_code'], parts: { '계좌 변경을 다른 사람이 승인했는지': SIGNED, '거래처 등록과 지급 권한을 함께 가진 계정': ROLES },
      sql: `SELECT e.entity_code, e.short_name AS 법인, CASE WHEN e.entity_code IN ${inList(signed)} THEN (SELECT count(*) FROM vendor_changes c WHERE c.entity_code = e.entity_code AND c.field = '계좌번호') END AS 변경건수,
  CASE WHEN e.entity_code IN ${inList(signed)} THEN (SELECT count(*) FROM vendor_changes c WHERE c.entity_code = e.entity_code AND c.field = '계좌번호' AND (c.approved_by IS NULL OR c.approved_by = c.changed_by)) END AS 혼자처리,
  CASE WHEN e.entity_code IN ${inList(roles)} THEN (SELECT count(*) FROM user_roles x JOIN user_roles y ON y.entity_code = x.entity_code AND y.account_id = x.account_id AND y.role_name = '지급실행' WHERE x.entity_code = e.entity_code AND x.role_name = '거래처등록') END AS 두권한계정
FROM entities e WHERE e.status = '운영' ORDER BY 두권한계정 DESC, 혼자처리 DESC, 법인`,
      hints: { 변경건수: { label: '계좌를 바꾼 건수', format: 'int' }, 혼자처리: { label: '승인자가 없거나 본인', format: 'int' }, 두권한계정: { label: '등록과 지급 권한을 함께 가진 계정', format: 'int' } }, chart: { type: 'table' },
      tell: (r) => {
        const a = r.filter((x) => (x.두권한계정 ?? 0) > 0); const n = sum(r, (x) => x.혼자처리);
        return [
          a.length ? `${names(a.map((x) => x.법인))}에 두 권한을 함께 가진 계정이 ${sum(a, (x) => x.두권한계정)}개 있습니다.` : roles.length ? `${q.among(ROLES)}두 권한을 함께 가진 계정은 없습니다.` : '',
          n ? `다른 사람의 승인 없이 바꾼 계좌가 ${n}건입니다.` : sum(r, (x) => x.변경건수) ? `${q.among(SIGNED)}계좌 변경은 모두 다른 사람이 승인했습니다.` : signed.length ? '계좌를 바꾼 기록은 없습니다.' : '',
        ].filter(Boolean).join(' ');
      },
    });
    const weak = ctl.rows.filter((x) => (x.두권한계정 ?? 0) > 0 || (x.혼자처리 ?? 0) > 0);

    const findings: AgentFinding[] = [];
    if (top) {
      const hour = Number(String(top.지급일시).slice(11, 13));
      const refs = [{ table: 'payments', entity: top.entity_code, id: String(top.payment_id) }];
      findings.push(finding(`${top.법인}에서 바뀐 계좌로 ${josa(won(top.지급금액), '이', '가')} 나갔습니다`,
        `${josa(top.변경자 ?? '담당자', '이', '가')} ${dateTimeKo(String(top.변경일시), q.today)}에 ${top.거래처}의 계좌를 바꿨고, ${top.지난날수 ? `${top.지난날수}일 뒤인` : '같은 날'} ${dateTimeKo(top.지급일시, q.today)}에 그 계좌로 돈이 나갔습니다. ${top.같은사람 === '예' ? '계좌를 바꾼 사람과 지급을 작성한 사람이 같습니다. ' : ''}${hasTime(String(top.지급일시)) && (hour >= 22 || hour < 6) ? '업무 시간이 아닌 밤에 나간 점도 평소와 다릅니다. ' : ''}거래처가 정말 계좌를 바꿔 달라고 했는지 확인된 기록은 자료에 없습니다.`,
        4, top.지급금액, [...list.ids, ...paid.ids, ...(path?.ids ?? []), ...(habit?.ids ?? [])], [...new Set([...q.alertIds({ refs }), ...q.alertIds({ indicators: ['P2P-07', 'TRY-02'], entity: top.entity_code, since: String(top.변경일시).slice(0, 10) })])]));
      q.act(top.entity_code, 'P2P', 1, `${top.거래처}에 예전부터 쓰던 전화번호로 계좌를 바꿨는지 직접 확인하고, 거래처가 바꾼 적이 없다고 하면 바로 은행에 ${won(top.지급금액)}의 지급 정지와 반환을 요청합니다.`);
      q.act(top.entity_code, 'P2P', 1, `확인이 끝날 때까지 ${top.거래처}의 다음 지급을 멈추고, 받은 이메일과 요청 문서를 지우지 않게 합니다.`);
      const rest = near.slice(1);
      if (rest.length) findings.push(finding(`바꾼 지 ${RISK_DAYS}일 안에 나간 고액 지급이 ${rest.length}건 더 있습니다`, `${names(rest.map((x) => x.거래처))}에 모두 ${josa(won(sum(rest, (x) => x.지급금액)), '이', '가')} 나갔습니다. ${rest.some((x) => x.같은사람 === '예') ? '계좌를 바꾼 사람이 지급도 작성한 건이 섞여 있습니다. ' : rest.every((x) => x.같은사람 === '아니오') ? '계좌를 바꾼 사람과 지급을 작성한 사람은 모두 다릅니다. ' : ''}거래처 확인서가 있는지 함께 보면 됩니다.`, 2, sum(rest, (x) => x.지급금액), paid.ids, q.alertIds({ refs: rest.map((x) => ({ table: 'payments', entity: x.entity_code, id: String(x.payment_id) })) })));
    } else if (list.rows.length) {
      findings.push(finding(paid.ok ? `${q.among(paid)}바뀐 계좌로 급하게 나간 큰돈은 없습니다` : `계좌를 바꾼 거래처가 ${vendors}곳 있습니다`, `거래처 ${vendors}곳이 계좌를 바꿨고, ${paid.ok ? paidText : '그 뒤에 나간 지급은 받는 계좌를 받지 않아 보지 못했습니다'}.${paid.rows.length ? ` 바꾼 지 ${RISK_DAYS}일 안에 ${won(RISK_KRW)} 이상 나간 건은 없었습니다.` : ''}`, 1, null, [...list.ids, ...paid.ids]));
    }
    if (bare.length) {
      const b = maxBy(bare, (x) => x.지급금액)!;
      findings.push(finding(`변경 기록 없이 다른 계좌로 나간 지급이 ${bare.length}건 있습니다`, `${names(bare.map((x) => x.거래처))}에 모두 ${josa(won(sum(bare, (x) => x.지급금액)), '이', '가')} 등록된 계좌가 아닌 곳으로 나갔습니다. 가장 큰 건은 ${q.day(b.지급일시)} ${b.거래처}에 나간 ${won(b.지급금액)}입니다.`, 3, sum(bare, (x) => x.지급금액), odd.ids, q.alertIds({ refs: bare.map((x) => ({ table: 'payments', entity: x.entity_code, id: x.payment_id })) })));
      q.act(b.entity_code, 'P2P', 3, `${b.거래처} 지급의 받는 계좌를 왜 바꿔 적었는지 확인하고, 맞는 계좌면 거래처 정보에 반영합니다.`);
    } else if (blind.length) {
      const b = maxBy(blind, (x) => x.지급금액)!;
      findings.push(finding(`지금 등록된 계좌와 다른 곳으로 나간 지급이 ${blind.length}건 있습니다`, `${names(blind.map((x) => x.거래처))}에 모두 ${josa(won(sum(blind, (x) => x.지급금액)), '이', '가')} 나갔습니다. 가장 큰 건은 ${q.day(b.지급일시)} ${b.거래처}에 나간 ${won(b.지급금액)}입니다. 예전 계좌가 적힌 변경 기록을 받지 않아, 예전에 쓰던 계좌로 나간 것인지는 알 수 없습니다.`, 2, sum(blind, (x) => x.지급금액), odd.ids, q.alertIds({ refs: blind.map((x) => ({ table: 'payments', entity: x.entity_code, id: x.payment_id })) })));
      q.act(b.entity_code, 'P2P', 5, `${b.거래처} 지급의 받는 계좌가 예전에 등록했던 계좌인지 거래처 정보의 변경 이력에서 확인합니다.`);
    }
    if (weak.length) {
      const both = weak.filter((x) => (x.두권한계정 ?? 0) > 0);
      const alone = weak.filter((x) => (x.혼자처리 ?? 0) > 0);
      findings.push(finding(both.length ? `${josa(names(both.map((x) => x.법인)), '은', '는')} 한 계정으로 거래처 등록과 지급을 모두 할 수 있습니다` : '승인 없이 바꾼 계좌가 있습니다', `${both.length ? `두 권한을 함께 가진 계정이 ${sum(both, (x) => x.두권한계정)}개입니다. ` : ''}${alone.length ? `자료가 있는 전체 기간에 승인자가 없거나 본인이 승인한 계좌 변경은 ${names(alone.map((x) => x.법인))}의 ${sum(alone, (x) => x.혼자처리)}건입니다. ` : ''}이런 빈틈이 있으면 가짜 요청이 와도 중간에서 멈추기 어렵습니다.`, 3, null, ctl.ids, q.alertIds({ indicators: ['ITG-02'], limit: 6 })));
      q.act(weak[0].entity_code, 'ITG', 7, both.length ? `${both[0].법인}의 거래처 등록 권한과 지급 권한을 서로 다른 사람에게 나눕니다.` : `${alone[0].법인}에서 계좌를 바꾼 사람이 아닌 다른 사람이 승인해야 새 계좌를 쓸 수 있게 합니다.`);
    }
    if (!findings.length) {
      const paidOut = await q.count('payments', '이 기간의 지급을 셉니다', '이 기간의 지급', q.within('t.paid_at'));
      const n = int(sum(paidOut.rows, (x) => x.건수));
      findings.push(!paidOut.rows.length ? finding('이 기간에는 맞춰 볼 지급이 없습니다', '기간을 넓혀 다시 살펴보면 됩니다.', 1, null, ctl.ids)
        : odd.ok ? finding('등록된 계좌가 아닌 곳으로 나간 지급을 찾지 못했습니다', `${q.period.label} 동안 나간 지급 ${n}건의 받는 계좌를 거래처에 등록된 계좌와 맞춰 봤고, 확인할 건은 없었습니다.`, 1, null, [...paidOut.ids, ...ctl.ids])
          : finding('지급의 받는 계좌를 맞춰 보지 못했습니다', `${q.period.label} 동안 나간 지급은 ${n}건입니다. ${because(odd)}, 맞는 곳으로 나갔는지는 알 수 없습니다. ${LINKABLE}`, 1, null, [...paidOut.ids, ...ctl.ids]));
    }
    return {
      title: '바뀐 계좌로 나간 지급 추적',
      headline: top ? `${top.법인}에서 계좌를 바꾼 지 ${top.지난날수}일 만에 ${top.거래처}로 ${josa(won(top.지급금액), '이', '가')} 나갔고, 거래처에 직접 확인해야 합니다.` : bare.length ? `계좌를 바꾼 거래처에서는 눈에 띄는 지급이 없지만, 변경 기록 없이 다른 계좌로 나간 지급이 ${bare.length}건 있습니다.` : blind.length ? `지금 등록된 계좌와 다른 곳으로 나간 지급이 ${blind.length}건 있어, 예전에 쓰던 계좌인지 확인해야 합니다.`
        : list.ok && paid.ok ? '바뀐 계좌로 급하게 나간 지급은 찾지 못했습니다.' : odd.ok ? '등록된 계좌가 아닌 곳으로 나간 지급은 찾지 못했습니다.' : `${because(list, paid, odd)}, 바뀐 계좌로 나간 지급이 있는지는 살펴보지 못했습니다.`,
      summary: [
        list.rows.length ? `${widened ? '자료가 있는 전체 기간에' : `${q.period.label} 동안`} 계좌를 바꾼 거래처는 ${vendors}곳이고, ${paid.ok ? paidText : '그 뒤에 나간 지급은 받는 계좌를 받지 않아 보지 못했습니다'}.` : list.ok ? `${q.among(list)}계좌를 바꾼 거래처가 없습니다.` : '거래처의 계좌를 바꾼 기록은 받지 않아 보지 못했습니다.',
        ...(top ? [`이 가운데 변경한 지 ${RISK_DAYS}일 안에 나간 고액 지급은 ${near.length}건, ${won(sum(near, (x) => x.지급금액))}입니다.`, `${top.거래처} 건은 ${top.같은사람 === '예' ? '계좌를 바꾼 사람이 지급까지 작성해' : '변경과 지급 사이가 짧아'} 가장 먼저 확인할 필요가 있습니다.`] : list.rows.length && paid.ok ? [`${paid.rows.length ? q.among(paid) : ''}변경 직후에 큰돈이 나간 건은 없었습니다.`] : []),
        ...(bare.length ? [`변경 기록 없이 등록된 계좌와 다른 곳으로 나간 지급도 ${bare.length}건 있습니다.`] : blind.length ? [`지금 등록된 계좌와 다른 곳으로 나간 지급은 ${blind.length}건입니다.`] : odd.ok ? [`${q.among(odd)}${logged.length ? '변경 기록 없이 다른 계좌로' : '등록된 계좌와 다른 곳으로'} 나간 지급은 없었습니다.`] : []),
        ...(weak.length ? [`${names(weak.map((x) => x.법인))}에는 계좌 변경을 혼자 끝낼 수 있는 빈틈이 있습니다.`] : sum(ctl.rows, (x) => x.변경건수) ? [`${q.among(SIGNED)}계좌 변경은 모두 다른 사람이 승인했습니다.`] : roles.length ? [`${q.among(ROLES)}거래처 등록과 지급 권한을 함께 가진 계정은 없습니다.`] : []),
      ],
      findings,
      limits: [OUTSIDE, ...(top ? ['거래처가 실제로 계좌를 바꾸고 급한 대금을 요청했을 수도 있습니다. 거래처의 확인이 있으면 정상 거래입니다.'] : [])],
    };
  },
};

// ───────────── 구매와 지급 통제 ─────────────
interface NoPo extends Row { entity_code: string; 법인: string; 발주없는송장: number; 발주없는금액: number; 전체송장: number; 비중: number }
interface NoPoRow extends Row { entity_code: string; vendor_id: string | null; invoice_id: string; 거래처: string; 내용: string | null; 전기일: string; 송장금액: number; 등록자: string | null }
interface Split extends Row { entity_code: string; vendor_id: string; requester_id: string; last_po: string; 법인: string; 거래처: string; 요청자: string | null; 시작일: string; 마지막일: string; 나눈건수: number; 합계금액: number; 가장큰금액: number; 전결한도: number }
interface Self extends Row { entity_code: string; 법인: string; 혼자처리한지급: number; 혼자처리금액: number; 혼자처리한발주: number; 충돌권한계정: number }
interface Method extends Row { entity_code: string; 법인: string; 발주금액: number; 수의계약금액: number; 수의계약비중: number; 단독입찰건수: number; 단독입찰금액: number }
interface Order extends Row { po_no: string; 발주일: string; 계약방식: string; 요청자: string | null; 승인자: string | null; 발주금액: number; 송장금액: number | null; 입고: string }
/** '구매팀 차하율 과장'. 부서나 직위를 모르면 아는 것만 적는다 */
const person = (x: { 부서: string | null; 직원: string; 직위: string | null }): string => [x.부서, x.직원, x.직위].filter(Boolean).join(' ');
interface Late extends Row { entity_code: string; po_no: string; 법인: string; 거래처: string; 발주일: string; 송장일: string; 발주금액: number }

export const purchase: Book = {
  id: 'purchase', needs: 'purchase_orders', title: '구매와 지급 통제 점검', minutes: 4, days: 90,
  desc: '발주 없는 송장, 나눠 낸 발주, 혼자 처리한 지급을 찾고 가장 눈에 띄는 거래처를 파고듭니다.',
  goal: '구매와 지급 과정에서 통제를 건너뛴 거래가 있는지 살펴 주세요. 발주 없는 송장, 분할 발주, 직무 분리를 중심으로 봐 주세요.',
  plan: ['발주 없이 받은 송장 찾기', '전결 한도를 피해 나눈 발주 찾기', '한 사람이 작성하고 승인한 건 세기', '경쟁 없이 맺은 계약 비중 견주기', '가장 눈에 띄는 거래처 파고들기', '임직원과의 관계 확인', '송장보다 늦은 발주 찾기'],
  async run(q): Promise<Draft> {
    const word = q.period.label;
    /** 전기일이 없는 송장은 송장일로 본다. 발주 없는 송장 지표(P2P-02)와 같다 */
    const posted = q.within('coalesce(i.posting_date, i.invoice_date)');
    const noPo = await q.look<NoPo>({
      title: `${word} 동안 발주 없이 받은 500만 원 이상 송장을 ${q.single ? '셉니다' : '법인별로 셉니다'}`, as: '발주 없이 받은 송장', needs: ['ap_invoices.po_no', 'ap_invoices.posting_date|ap_invoices.invoice_date', 'ap_invoices.amount_krw'], keys: ['entity_code'], chart: { type: 'bar', x: '법인', y: ['발주없는금액'], format: 'krw' },
      hints: { 발주없는송장: { label: '발주 없는 송장', format: 'int' }, 전체송장: { label: '전체 송장', format: 'int' }, 비중: { label: '금액 비중', format: 'pct' } },
      sql: `SELECT i.entity_code, e.short_name AS 법인, sum(i.po_no IS NULL AND i.amount_krw >= 5000000) AS 발주없는송장, sum(CASE WHEN i.po_no IS NULL AND i.amount_krw >= 5000000 THEN i.amount_krw ELSE 0 END) AS 발주없는금액, count(*) AS 전체송장, round(100.0 * sum(CASE WHEN i.po_no IS NULL AND i.amount_krw >= 5000000 THEN i.amount_krw ELSE 0 END) / sum(i.amount_krw), 1) AS 비중
FROM ap_invoices i JOIN entities e ON e.entity_code = i.entity_code WHERE ${posted} GROUP BY i.entity_code HAVING 발주없는송장 > 0 ORDER BY 발주없는금액 DESC`,
      tell: (r) => (r.length ? `발주 없는 고액 송장이 ${int(sum(r, (x) => x.발주없는송장))}건, ${won(sum(r, (x) => x.발주없는금액))}입니다.${q.single ? '' : ` ${josa(r[0].법인, '이', '가')} 가장 큽니다.`}` : '500만 원 이상 송장은 모두 발주가 있습니다.'),
    });
    const worst = noPo.rows[0];
    let bills: Look<NoPoRow> | null = null;
    if (worst) bills = await q.look<NoPoRow>({
      title: `${worst.법인}에서 발주 없이 받은 송장을 하나씩 읽습니다`, why: `${worst.발주없는송장}건 가운데 급한 수리나 정기 용역처럼 까닭이 있는 것과 아닌 것을 가릅니다.`, as: `${worst.법인}의 발주 없는 송장`, keys: ['entity_code', 'vendor_id'], hints: { invoice_id: { label: '송장번호' } }, chart: { type: 'table' },
      sql: `SELECT i.entity_code, i.vendor_id, i.invoice_id, ${vendorName('i')} AS 거래처, i.description AS 내용, coalesce(i.posting_date, i.invoice_date) AS 전기일, i.amount_krw AS 송장금액, ${emp('i.created_by')} AS 등록자 FROM ap_invoices i WHERE i.entity_code = ${lit(worst.entity_code)} AND i.po_no IS NULL AND i.amount_krw >= 5000000 AND ${posted} ORDER BY i.amount_krw DESC`,
      tell: (r) => { const top = maxBy([...new Set(r.map((x) => x.거래처))], (v) => sum(r.filter((x) => x.거래처 === v), (x) => x.송장금액)); const mine = r.filter((x) => x.거래처 === top); return r.length ? `${top}에서 받은 것이 ${mine.length}건, ${won(sum(mine, (x) => x.송장금액))}으로 금액이 가장 큽니다.` : '자세히 볼 송장이 없습니다.'; },
    });

    const split = await q.look<Split>({
      title: '같은 사람이 같은 거래처에 일주일 안에 나눠 낸 발주를 찾습니다', why: '한 건씩은 전결 한도 아래지만 합치면 한도를 넘는 경우입니다.', as: '나눠 낸 것으로 보이는 발주', needs: ['purchase_orders.requester_id', 'purchase_orders.amount_krw'], keys: ['entity_code', 'vendor_id', 'requester_id', 'last_po'], chart: { type: 'table' },
      hints: { 나눈건수: { label: '나눈 건수', format: 'int' }, 전결한도: { label: '전결 한도', format: 'krw' }, 가장큰금액: { label: '가장 큰 한 건', format: 'krw' } },
      sql: `WITH o AS (SELECT po.*, count(*) OVER w AS n, sum(po.amount_krw) OVER w AS s, min(po.po_date) OVER w AS d0, max(po.amount_krw) OVER w AS top FROM purchase_orders po JOIN entities x ON x.entity_code = po.entity_code WHERE ${q.within('po.po_date')} AND po.amount_krw < x.approval_limit_krw
  WINDOW w AS (PARTITION BY po.entity_code, po.vendor_id, po.requester_id ORDER BY julianday(po.po_date) RANGE BETWEEN 6 PRECEDING AND CURRENT ROW)), r AS (SELECT o.*, row_number() OVER (PARTITION BY o.entity_code, o.vendor_id, o.requester_id ORDER BY o.s DESC, o.po_date) AS k FROM o)
SELECT r.entity_code, r.vendor_id, r.requester_id, r.po_no AS last_po, e.short_name AS 법인, ${vendorName('r')} AS 거래처, ${emp('r.requester_id')} AS 요청자, r.d0 AS 시작일, r.po_date AS 마지막일, r.n AS 나눈건수, r.s AS 합계금액, r.top AS 가장큰금액, e.approval_limit_krw AS 전결한도
FROM r JOIN entities e ON e.entity_code = r.entity_code WHERE r.k = 1 AND r.n >= 3 AND r.s >= e.approval_limit_krw ORDER BY r.top * 1.0 / e.approval_limit_krw DESC, r.s DESC`,
      tell: (r) => (r.length ? `${r.length}묶음을 찾았습니다. ${r[0].법인}에서 ${josa(r[0].요청자 ?? '한 직원', '이', '가')} ${r[0].거래처}에 ${r[0].나눈건수}번 나눠 낸 발주가 합쳐 ${won(r[0].합계금액)}입니다.` : '한도를 피해 나눈 것으로 보이는 발주는 없습니다.'),
    });

    const [PAID, ASKED] = [['payments.created_by', 'payments.approved_by'], ['purchase_orders.requester_id', 'purchase_orders.approver_id']];
    const [pays, asks] = [q.having(...PAID).length > 0, q.having(...ASKED).length > 0];
    /** 작성자와 승인자를 견줄 수 있었던 것 */
    const both = [pays ? '지급' : '', asks ? '발주' : ''].filter(Boolean);
    const someOnly = (pays && q.among(PAID)) || (asks && q.among(ASKED)) || '';
    const self = await q.look<Self>({
      tool: 'compare_entities', title: '작성한 사람이 직접 승인한 지급과 발주를 셉니다', why: '다른 사람이 한 번 더 보는 절차가 지켜졌는지 확인합니다.', as: '혼자 작성하고 승인한 건', parts: { '작성한 사람이 직접 승인한 지급': PAID, '요청한 사람이 직접 승인한 발주': ASKED, '함께 가지면 안 되는 권한을 가진 계정': ['sod_rules.role_a', 'sod_rules.role_b', 'user_roles.role_name'] }, keys: ['entity_code'], chart: { type: 'bar', x: '법인', y: ['혼자처리한지급', '혼자처리한발주'], format: 'int' },
      hints: { 혼자처리한지급: { label: '혼자 처리한 지급', format: 'int' }, 혼자처리한발주: { label: '혼자 처리한 발주', format: 'int' }, 충돌권한계정: { label: '함께 가지면 안 되는 권한을 가진 계정', format: 'int' } },
      sql: `WITH p AS (SELECT entity_code, count(*) AS n, sum(amount_krw) AS s FROM payments WHERE ${q.within('paid_at')} AND created_by = approved_by GROUP BY entity_code), o AS (SELECT entity_code, count(*) AS n FROM purchase_orders WHERE ${q.within('po_date')} AND requester_id = approver_id GROUP BY entity_code),
c AS (SELECT x.entity_code, count(DISTINCT x.account_id) AS n FROM sod_rules s JOIN user_roles x ON x.role_name = s.role_a JOIN user_roles y ON y.entity_code = x.entity_code AND y.account_id = x.account_id AND y.role_name = s.role_b GROUP BY x.entity_code)
SELECT e.entity_code, e.short_name AS 법인, coalesce(p.n, 0) AS 혼자처리한지급, coalesce(p.s, 0) AS 혼자처리금액, coalesce(o.n, 0) AS 혼자처리한발주, coalesce(c.n, 0) AS 충돌권한계정 FROM entities e LEFT JOIN p ON p.entity_code = e.entity_code LEFT JOIN o ON o.entity_code = e.entity_code LEFT JOIN c ON c.entity_code = e.entity_code
WHERE coalesce(p.n, 0) + coalesce(o.n, 0) + coalesce(c.n, 0) > 0 ORDER BY 혼자처리금액 DESC, 혼자처리한발주 DESC, 충돌권한계정 DESC`,
      tell: (r) => { const n = sum(r, (x) => x.혼자처리한지급); const o = sum(r, (x) => x.혼자처리한발주); return n || o ? [n ? `혼자 처리한 지급이 ${n}건${sum(r, (x) => x.혼자처리금액) ? `, ${won(sum(r, (x) => x.혼자처리금액))}` : ''}입니다.` : pays ? '혼자 처리한 지급은 없습니다.' : '', o ? `혼자 처리한 발주는 ${o}건입니다.` : asks ? '발주는 모두 다른 사람이 승인했습니다.' : ''].filter(Boolean).join(' ') : r.length ? `${pays || asks ? '혼자 처리한 건은 없지만, 그렇게' : '혼자 작성하고 승인'}할 수 있는 계정이 ${sum(r, (x) => x.충돌권한계정)}개 있습니다.` : both.length ? `${both.join('과 ')}의 작성과 승인이 모두 나뉘어 있습니다.` : '함께 가지면 안 되는 권한을 가진 계정은 없습니다.'; },
    });

    const method = await q.look<Method>({
      tool: 'compare_entities', title: '경쟁 없이 맺은 발주의 비중을 봅니다', as: '계약 방식별 발주', needs: ['purchase_orders.contract_method', 'purchase_orders.amount_krw'], parts: { '한 곳만 참여한 입찰': ['purchase_orders.bid_count'] }, keys: ['entity_code'], chart: { type: 'hbar', x: '법인', y: ['수의계약비중'], format: 'pct' },
      hints: { 단독입찰건수: { label: '한 곳만 참여한 입찰', format: 'int' } },
      sql: `SELECT o.entity_code, e.short_name AS 법인, sum(o.amount_krw) AS 발주금액, sum(CASE WHEN o.contract_method = '수의계약' THEN o.amount_krw ELSE 0 END) AS 수의계약금액, round(100.0 * sum(CASE WHEN o.contract_method = '수의계약' THEN o.amount_krw ELSE 0 END) / sum(o.amount_krw), 1) AS 수의계약비중, sum(o.contract_method = '경쟁입찰' AND o.bid_count = 1) AS 단독입찰건수, sum(CASE WHEN o.contract_method = '경쟁입찰' AND o.bid_count = 1 THEN o.amount_krw ELSE 0 END) AS 단독입찰금액
FROM purchase_orders o JOIN entities e ON e.entity_code = o.entity_code WHERE ${q.within('o.po_date')} GROUP BY o.entity_code ORDER BY 수의계약비중 DESC`,
      tell: (r) => { if (!r.length) return '이 기간에 낸 발주가 없습니다.'; const b = sum(r, (x) => x.단독입찰건수); return `${r[0].수의계약금액 ? `${r[0].법인}의 수의계약 비중${r.length > 1 ? '이' : '은'} ${pct(r[0].수의계약비중)}${r.length > 1 ? '로 가장 높습니다' : '입니다'}.` : '수의계약으로 낸 발주는 없습니다.'}${b ? ` 입찰을 붙였지만 한 곳만 들어온 발주도 ${b}건 있습니다.` : q.having('purchase_orders.bid_count').length ? ' 한 곳만 들어온 입찰은 없습니다.' : ''}`; },
    });

    // 파고들 거래처를 앞 단계 결과로 정한다. 나눠 낸 발주가 가장 뚜렷한 신호이고, 없으면 발주 없는 송장이 가장 많은 곳을 본다
    const s = split.rows[0];
    const billTop = bills?.rows.length ? maxBy(bills.rows, (x) => sum(bills.rows.filter((y) => y.거래처 === x.거래처), (y) => y.송장금액)) : undefined;
    const focus = s ? { code: s.entity_code, id: s.vendor_id, name: s.거래처, who: s.법인, why: `${josa(s.요청자 ?? '한 직원', '이', '가')} 나눠 낸 것으로 보이는 발주가 이 거래처에 있습니다.` } : billTop?.vendor_id && worst ? { code: worst.entity_code, id: billTop.vendor_id, name: billTop.거래처, who: worst.법인, why: '나눠 낸 발주가 없어, 발주 없는 송장이 가장 많은 거래처를 봅니다.' } : null;
    let orders: Look<Order> | null = null;
    interface Tie extends Row { 직원: string; 부서: string | null; 직위: string | null; 같은정보: string }
    let tie: Look<Tie> | null = null;
    if (focus) {
      const at = (a: string): string => `${a}.entity_code = ${lit(focus.code)} AND ${a}.vendor_id = ${lit(focus.id)}`;
      orders = await q.look<Order>({
        title: `${focus.who}의 ${focus.name}에 낸 발주를 모두 펼쳐 봅니다`, why: focus.why, as: `${focus.name}에 낸 발주`, hints: { po_no: { label: '발주번호' } }, chart: { type: 'bar', x: '발주일', y: ['발주금액'], format: 'krw' },
        sql: `SELECT o.po_no, o.po_date AS 발주일, o.contract_method AS 계약방식, ${emp('o.requester_id')} AS 요청자, ${emp('o.approver_id')} AS 승인자, o.amount_krw AS 발주금액, (SELECT sum(i.amount_krw) FROM ap_invoices i WHERE i.entity_code = o.entity_code AND i.po_no = o.po_no) AS 송장금액, ${q.having('goods_receipts').includes(focus.code) ? YES('EXISTS (SELECT 1 FROM goods_receipts g WHERE g.entity_code = o.entity_code AND g.po_no = o.po_no)') : "'모름'"} AS 입고
FROM purchase_orders o WHERE ${at('o')} AND ${q.within('o.po_date')} ORDER BY o.po_date, o.po_no`,
        tell: (r) => {
          if (!r.length) return '이 거래처에는 이 기간에 낸 발주가 하나도 없습니다. 송장만 들어왔습니다.';
          // 요청자를 받지 않았거나 임직원 목록에 없는 사번이면 이름을 모른다. 모르는 것은 말하지 않는다
          const by = maxBy([...new Set(r.flatMap((x) => (x.요청자 ? [x.요청자] : [])))], (n) => r.filter((x) => x.요청자 === n).length); const n = r.filter((x) => x.요청자 === by).length; const s = sum(r, (x) => x.발주금액);
          return `${r.length}건${s ? `, ${won(s)}` : ''}입니다.${!by ? '' : n === r.length ? ` 모두 ${josa(by, '이', '가')} 요청했습니다.` : ` ${josa(by, '이', '가')} ${n}건을 요청했습니다.`}`;
        },
      });
      tie = await q.look<Tie>({
        title: `${focus.name}의 계좌나 전화번호가 임직원의 것과 같은지 맞춰 봅니다`, why: '통제를 건너뛴 거래 상대가 직원과 이어져 있으면 확인할 순서가 달라집니다.', as: `${josa(focus.name, '과', '와')} 정보가 같은 임직원`, exact: true, of: [focus.code], parts: SHARED_PARTS, chart: { type: 'table' },
        sql: `SELECT w.emp_name AS 직원, (SELECT d.dept_name FROM departments d WHERE d.entity_code = w.entity_code AND d.dept_code = w.dept_code) AS 부서, w.position AS 직위, CASE WHEN digits(w.bank_account) = digits(v.bank_account) AND digits(w.phone) = digits(v.phone) THEN '계좌번호와 전화번호' WHEN digits(w.bank_account) = digits(v.bank_account) THEN '계좌번호' ELSE '전화번호' END AS 같은정보
FROM vendors v JOIN employees w ON w.entity_code = v.entity_code AND (digits(w.bank_account) = digits(v.bank_account) OR digits(w.phone) = digits(v.phone)) WHERE ${at('v')}`,
        tell: (r) => (r.length ? `${person(r[0])}의 ${josa(r[0].같은정보, '이', '가')} 거래처와 같습니다.` : `임직원과 같은 ${josa(matched(q, [focus.code]), '은', '는')} 없습니다.`),
      });
    }

    const late = await q.look<Late>({
      title: '송장을 받은 뒤에야 낸 100만 원 이상 발주를 찾습니다', why: '이미 산 물건에 서류를 맞춘 것일 수 있습니다.', as: '송장보다 늦은 발주', needs: ['ap_invoices.po_no', 'ap_invoices.invoice_date', 'purchase_orders.amount_krw'], keys: ['entity_code'], hints: { po_no: { label: '발주번호' } }, chart: { type: 'table' },
      sql: `SELECT o.entity_code, o.po_no, e.short_name AS 법인, ${vendorName('o')} AS 거래처, o.po_date AS 발주일, min(i.invoice_date) AS 송장일, o.amount_krw AS 발주금액 FROM purchase_orders o JOIN ap_invoices i ON i.entity_code = o.entity_code AND i.po_no = o.po_no JOIN entities e ON e.entity_code = o.entity_code
WHERE ${q.within('o.po_date')} AND o.amount_krw >= 1000000 GROUP BY o.entity_code, o.po_no HAVING 송장일 < o.po_date ORDER BY o.amount_krw DESC`,
      tell: (r) => (r.length ? `${r.length}건, ${won(sum(r, (x) => x.발주금액))}입니다. 가장 큰 건은 ${r[0].법인}의 ${r[0].거래처}입니다.` : '송장을 받은 뒤에 낸 100만 원 이상 발주는 없습니다.'),
    });

    const findings: AgentFinding[] = [];
    if (s) {
      const t = tie?.rows[0];
      findings.push(finding(`${s.법인}에서 ${josa(s.거래처, '으로', '로')} 나간 발주가 한도 아래로 나뉘어 있습니다`,
        `${josa(s.요청자 ?? '한 직원', '이', '가')} ${q.day(s.시작일)}부터 ${q.day(s.마지막일)}까지 ${s.나눈건수}번 발주했고 합치면 ${won(s.합계금액)}입니다. 가장 큰 한 건은 ${won(s.가장큰금액)}으로, 전결 한도 ${won(s.전결한도)}을 넘지 않습니다. ${t ? `이 거래처의 ${josa(t.같은정보, '은', '는')} ${person(t)}의 것과 같습니다. 우연인지, 신고된 관계인지 확인해야 합니다.` : '한 번에 발주했다면 더 윗사람의 승인을 받아야 했던 금액입니다.'}`,
        t ? 4 : 3, s.합계금액, [...split.ids, ...(orders?.ids ?? []), ...(tie?.ids ?? [])], q.alertIds({ refs: [...(orders?.rows ?? []).map((o) => ({ table: 'purchase_orders', entity: s.entity_code, id: o.po_no })), { table: 'vendors', entity: s.entity_code, id: s.vendor_id }], limit: 8 })));
      q.act(s.entity_code, 'P2P', t ? 2 : 3, `${s.거래처}에 나눠 낸 발주 ${s.나눈건수}건의 견적서와 승인 기록을 요청자를 거치지 않고 모읍니다. 그동안 새 발주를 멈추고, 이미 받은 물건값은 법정 지급기한 안에 확인을 끝내고 지급할지 정합니다.`);
      if (split.rows.length > 1) findings.push(finding(`나눠 낸 것으로 보이는 발주가 ${split.rows.length - 1}묶음 더 있습니다`, `${names(split.rows.slice(1).map((x) => `${x.법인}의 ${x.거래처}`))}입니다. 자주 사는 소모품이라면 자연스러운 일일 수 있어, 연간 단가계약으로 묶을 수 있는지도 함께 보면 됩니다.`, 2, sum(split.rows.slice(1), (x) => x.합계금액), split.ids));
    }
    if (worst && bills) {
      const by = [...new Set(bills.rows.map((x) => x.거래처))].map((v) => ({ v, n: bills.rows.filter((x) => x.거래처 === v).length, s: sum(bills.rows.filter((x) => x.거래처 === v), (x) => x.송장금액) })).sort((a, b) => b.s - a.s);
      findings.push(finding(`발주 없이 받은 500만 원 이상 송장이 ${int(sum(noPo.rows, (x) => x.발주없는송장))}건 있습니다`, `모두 ${won(sum(noPo.rows, (x) => x.발주없는금액))}입니다. ${q.single ? '이 기간 송장 금액' : `금액은 ${josa(worst.법인, '이', '가')} ${worst.발주없는송장}건, ${won(worst.발주없는금액)}으로 가장 크고, 이 법인 송장 금액`}의 ${pct(worst.비중)}입니다. ${by[0] ? `그중 ${josa(by[0].v, '이', '가')} ${by[0].n}건, ${won(by[0].s)}을 차지합니다. ` : ''}발주가 없으면 무엇을 왜 샀는지 미리 확인한 기록도 없습니다.`,
        sum(noPo.rows, (x) => x.발주없는금액) >= 1e8 ? 3 : 2, sum(noPo.rows, (x) => x.발주없는금액), [...noPo.ids, ...bills.ids], q.alertIds({ refs: bills.rows.map((x) => ({ table: 'ap_invoices', entity: x.entity_code, id: x.invoice_id })), limit: 8 })));
      q.act(worst.entity_code, 'P2P', 5, `${worst.법인}의 발주 없는 송장 ${worst.발주없는송장}건에 구매 요청서나 계약서가 있는지 확인하고, 없는 건은 법정 지급기한을 넘기지 않는 범위에서 지급을 보류합니다.`);
    }
    const alone = self.rows.filter((x) => x.혼자처리한지급 + x.혼자처리한발주 > 0);
    const aloneText = [['지급', sum(alone, (x) => x.혼자처리한지급)], ['발주', sum(alone, (x) => x.혼자처리한발주)]].filter(([, n]) => n).map(([k, n]) => `${k} ${n}건`).join('과 ');
    if (alone.length) {
      findings.push(finding(`작성한 사람이 직접 승인한 건이 ${sum(alone, (x) => x.혼자처리한지급 + x.혼자처리한발주)}건 있습니다`, `${names(alone.map((x) => x.법인))}에서 ${aloneText}이 다른 사람의 확인 없이 처리됐습니다.${sum(alone, (x) => x.혼자처리금액) ? ` 나간 돈은 ${won(sum(alone, (x) => x.혼자처리금액))}입니다.` : ''}`, 3, sum(alone, (x) => x.혼자처리금액) || null, self.ids, q.alertIds({ indicators: ['P2P-06'], since: q.period.from, limit: 8 })));
      q.act(alone[0].entity_code, 'P2P', 5, `${alone[0].법인}에서 혼자 처리한 건을 윗사람이 다시 검토하고, 작성자와 승인자가 같으면 저장되지 않게 시스템을 바꿉니다.`);
    } else if (sum(self.rows, (x) => x.충돌권한계정)) {
      findings.push(finding(`함께 가지면 안 되는 권한을 가진 계정이 ${sum(self.rows, (x) => x.충돌권한계정)}개 있습니다`, `${names(self.rows.map((x) => x.법인))}입니다. ${both.length ? `이 기간에 실제로 혼자 처리한 ${josa(both.length > 1 ? '건' : both[0], '은', '는')} 없지만` : '승인자를 받지 않아 실제로 혼자 처리한 건이 있는지는 알 수 없지만,'} 언제든 그렇게 할 수 있습니다.`, 2, null, self.ids, q.alertIds({ indicators: ['ITG-02'], limit: 6 })));
    }
    if (late.rows.length) findings.push(finding(`송장을 받은 뒤에 낸 100만 원 이상 발주가 ${late.rows.length}건 있습니다`, `${names(late.rows.map((x) => x.법인))}에서 모두 ${won(sum(late.rows, (x) => x.발주금액))}입니다. 가장 큰 건은 ${late.rows[0].법인}의 ${late.rows[0].거래처} ${won(late.rows[0].발주금액)}으로, 송장은 ${q.day(late.rows[0].송장일)}, 발주는 ${q.day(late.rows[0].발주일)}입니다.`, 2, sum(late.rows, (x) => x.발주금액), late.ids, q.alertIds({ refs: late.rows.map((x) => ({ table: 'purchase_orders', entity: x.entity_code, id: x.po_no })), limit: 8 })));
    const single = sum(method.rows, (x) => x.단독입찰건수);
    if (single && findings.length < 5) findings.push(finding(`한 곳만 참여한 입찰이 ${single}건 있습니다`, `모두 ${won(sum(method.rows, (x) => x.단독입찰금액))}입니다. 경쟁이 없었던 셈이라 값이 적정했는지 따로 견줄 자료가 필요합니다.`, 2, sum(method.rows, (x) => x.단독입찰금액), method.ids, q.alertIds({ indicators: ['P2P-14'], since: q.period.from, limit: 6 })));
    // 받지 않은 자료로는 보지 못했으므로 본 것만 적는다
    const clear = [noPo.ok ? '발주 없는 고액 송장' : '', split.ok ? '나눠 낸 발주' : '', pays || asks ? '혼자 처리한 건' : '', late.ok ? '송장보다 늦은 발주' : ''].filter(Boolean);
    if (!findings.length) {
      const seen = method.ids.length ? method : await q.count('purchase_orders', '이 기간에 낸 발주를 셉니다', '이 기간에 낸 발주', q.within('t.po_date'));
      findings.push(clear.length ? finding('통제를 건너뛴 거래를 찾지 못했습니다', `${word} 동안의 거래를 살폈고 ${q.among({ partial: [noPo, split, self, late].some((x) => x.partial) })}${josa(clear.join(', '), '은', '는')} ${clear.length > 1 ? '모두 ' : ''}없었습니다.`, 1, null, seen.ids) : finding('통제를 건너뛴 거래가 있는지 볼 수 없었습니다', `발주번호와 요청자, 승인자처럼 통제를 볼 수 있는 열을 받지 않았습니다. ${LINKABLE}`, 1, null, seen.ids));
    }

    return {
      title: '구매와 지급 통제 점검',
      headline: s ? `${s.법인}에서 ${josa(s.요청자 ?? '한 직원', '이', '가')} ${s.거래처}에 ${s.나눈건수}번 나눠 낸 발주가 합쳐 ${won(s.합계금액)}이고, 전결 한도 ${won(s.전결한도)}을 넘습니다.` : worst ? `${word} 동안 발주 없이 받은 500만 원 이상 송장이 ${int(sum(noPo.rows, (x) => x.발주없는송장))}건, ${won(sum(noPo.rows, (x) => x.발주없는금액))}입니다.` : alone.length ? `작성한 사람이 직접 승인한 건이 ${sum(alone, (x) => x.혼자처리한지급 + x.혼자처리한발주)}건 있습니다.` : clear.length ? '이 기간에 구매와 지급 통제를 건너뛴 거래는 찾지 못했습니다.' : '통제를 볼 수 있는 자료를 받지 않아 살펴보지 못했습니다.',
      summary: [
        ...(worst ? [`${word} 동안 발주 없이 받은 500만 원 이상 송장은 ${int(sum(noPo.rows, (x) => x.발주없는송장))}건, ${won(sum(noPo.rows, (x) => x.발주없는금액))}입니다.`] : noPo.ok ? [`${q.among(noPo)}소액을 빼면 ${word} 동안 받은 송장에는 모두 발주가 있었습니다.`] : []),
        ...(split.rows.length ? [`전결 한도 아래로 나눠 낸 것으로 보이는 발주는 ${split.rows.length}묶음입니다.`] : split.ok ? [`${q.among(split)}전결 한도를 피해 나눈 발주는 없었습니다.`] : []),
        ...(tie?.rows.length ? [`${focus?.name}의 ${josa(tie.rows[0].같은정보, '이', '가')} ${tie.rows[0].직원}의 것과 같아 이 거래처를 가장 먼저 봐야 합니다.`] : []),
        ...(alone.length ? [`작성자와 승인자가 같은 ${aloneText}도 있습니다.`] : both.length ? [`${someOnly}작성자와 승인자가 같은 ${josa(both.join('이나 '), '은', '는')} 없었습니다.`] : []),
        ...(method.rows.length ? [method.rows[0].수의계약금액 ? `수의계약 비중은 ${method.rows.length < 2 ? '' : `${josa(method.rows[0].법인, '이', '가')} `}${pct(method.rows[0].수의계약비중)}${method.rows.length < 2 ? '입니다' : '로 가장 높습니다'}.` : '수의계약으로 낸 발주는 없습니다.'] : []),
      ],
      findings: findings.slice(0, 5),
      limits: ['발주 없이 살 수 있게 정한 품목(전기료, 임차료 등)이 있다면 정상 거래입니다. 회사마다 다른 예외 규정은 자료에 없습니다.', '구두로 받은 승인이나 종이 결재는 볼 수 없습니다.'],
    };
  },
};

// ───────────── 거래처와 임직원의 연결 ─────────────
interface Link extends Row { entity_code: string; vendor_id: string; emp_id: string; 법인: string; 거래처: string; 직원: string; 부서: string | null; 직위: string | null; 같은정보: string }
interface Ring extends Row { entity_code: string; ids: string; 법인: string; 같은정보: string; 거래처수: number; 거래처들: string; 첫등록일: string; 임직원연결: string; 발주금액: number; 지급금액: number }
interface Deal extends Row { entity_code: string; vendor_id: string; 법인: string; 거래처: string; 직원: string; 등록일: string; 발주건수: number; /** 요청자를 받지 않았으면 null */ 직접발주: number | null; 발주금액: number; 지급금액: number }
interface Rel extends Row { entity_code: string; po_no: string; 법인: string; 거래처: string; 발주일: string; 계약방식: string; 발주금액: number }
interface Pay extends Row { entity_code: string; 법인: string; 인원수: number; 직원들: string; 급여금액: number | null }
/** 금액을 받지 않았으면 0원이라고 하지 않는다 */
const wages = (x: Pay): string => (x.급여금액 ? `급여 ${josa(won(x.급여금액), '이', '가')}` : '급여가');
interface Watch extends Row { entity_code: string; vendor_id: string; 법인: string; 거래처: string; 등재사유: string | null; 지급금액: number }
interface Fresh extends Row { entity_code: string; vendor_id: string; 법인: string; 거래처: string; 등록일: string; 지급건수: number; 지급금액: number }
/** seen은 발주와 지급 가운데 받은 것. 둘 다 받지 않았으면 나간 돈이 없는 것이 아니라 모르는 것이다 */
const moved = (ordered: number, paid: number, seen: { orders: boolean; payments: boolean }): string => (ordered && paid ? `${won(ordered)}을 발주하고 ${won(paid)}을 지급했습니다` : ordered ? `${won(ordered)}을 발주했습니다` : paid ? `${won(paid)}을 지급했습니다`
  : seen.payments ? '나간 돈은 없습니다' : seen.orders ? '낸 발주는 없습니다' : '나간 돈이 있는지는 발주와 지급 자료를 받지 않아 알 수 없습니다');
/** 발주 가운데 그 직원이 낸 것. 한 건도 없으면 말하지 않는다. 요청자를 받지 않은 자료일 수 있다 */
const byHand = (all: number, own: number, who: string): string => (own ? ` 발주 ${int(all)}건${own < all ? ` 가운데 ${int(own)}건은` : all > 1 ? '은 모두' : '은'} ${josa(who, '이', '가')} 직접 냈습니다.` : '');
/** 묶음마다 같은 것이 다르면 하나로 말하지 않는다 */
const shared = (rows: { 같은정보: string }[], mixed: string): string => (new Set(rows.map((x) => x.같은정보)).size === 1 ? rows[0].같은정보 : mixed);

export const links: Book = {
  id: 'links', needs: 'vendors', title: '거래처와 임직원의 연결 고리', minutes: 4, days: 365,
  desc: '계좌, 전화번호, 주소가 같은 거래처와 임직원을 잇고 그 거래에 누가 관여했는지 봅니다.',
  goal: '거래처와 임직원이 이어져 있는 곳이 있는지, 그 거래처에 얼마나 발주하고 지급했는지 확인해 주세요.',
  plan: ['임직원과 계좌나 전화번호가 같은 거래처 찾기', '서로 정보가 같은 거래처 찾기', '임직원과 이어진 거래처에 나간 돈 보기', '특수관계 거래처의 계약 방식 보기', '한 계좌로 받는 급여 찾기', '주의 명단과 이름 맞추기'],
  async run(q): Promise<Draft> {
    const [ORDERS, PAID, ASKER] = [['purchase_orders.amount_krw'], ['payments.vendor_id', 'payments.amount_krw'], ['purchase_orders.requester_id']];
    const [ordersIn, paymentsIn, askersIn] = [q.having(...ORDERS), q.having(...PAID), q.having(...ASKER)];
    const seen = (code?: string) => ({ orders: code ? ordersIn.includes(code) : ordersIn.length > 0, payments: code ? paymentsIn.includes(code) : paymentsIn.length > 0 });
    const link = await q.look<Link>({
      title: '계좌나 전화번호가 임직원의 것과 같은 거래처를 찾습니다', as: '임직원과 정보가 같은 거래처', exact: true, parts: SHARED_PARTS, keys: ['entity_code', 'vendor_id', 'emp_id'], chart: { type: 'table' },
      sql: `WITH v AS MATERIALIZED (SELECT entity_code, vendor_id, vendor_name, '계좌번호' AS kind, digits(bank_account) AS k FROM vendors WHERE bank_account IS NOT NULL UNION ALL SELECT entity_code, vendor_id, vendor_name, '전화번호', digits(phone) FROM vendors WHERE phone IS NOT NULL),
m AS MATERIALIZED (SELECT entity_code, emp_id, emp_name, dept_code, position, '계좌번호' AS kind, digits(bank_account) AS k FROM employees WHERE bank_account IS NOT NULL UNION ALL SELECT entity_code, emp_id, emp_name, dept_code, position, '전화번호', digits(phone) FROM employees WHERE phone IS NOT NULL)
SELECT v.entity_code, v.vendor_id, m.emp_id, e.short_name AS 법인, v.vendor_name AS 거래처, m.emp_name AS 직원, (SELECT d.dept_name FROM departments d WHERE d.entity_code = m.entity_code AND d.dept_code = m.dept_code) AS 부서, m.position AS 직위, CASE count(DISTINCT v.kind) WHEN 1 THEN min(v.kind) ELSE '계좌번호와 전화번호' END AS 같은정보
FROM v JOIN m ON m.entity_code = v.entity_code AND m.kind = v.kind AND m.k = v.k AND length(v.k) >= 7 JOIN entities e ON e.entity_code = v.entity_code GROUP BY v.entity_code, v.vendor_id, m.emp_id ORDER BY 법인, 거래처`,
      tell: (r) => (r.length ? `거래처 ${new Set(r.map((x) => `${x.entity_code}|${x.vendor_id}`)).size}곳이 임직원 ${new Set(r.map((x) => `${x.entity_code}|${x.emp_id}`)).size}명과 같은 계좌나 전화번호를 씁니다.` : `임직원과 ${josa(matched(q), '이', '가')} 같은 거래처는 없습니다.`),
    });
    // 임직원과 이어진 거래처와, 거래처끼리만 같은 곳은 뜻이 다르므로 금액을 합치지 않는다
    const tied = `s(entity_code, vendor_id, emp_id) AS (VALUES ${link.rows.length ? link.rows.map((x) => `(${lit(x.entity_code)}, ${lit(x.vendor_id)}, ${lit(x.emp_id)})`).join(', ') : '(NULL, NULL, NULL)'})`;
    const orders = (what: string, vendor: string): string => `(SELECT ${what} FROM purchase_orders o WHERE ${vendor} AND ${q.within('o.po_date')} AND o.status IS NOT '취소')`;
    const paidTo = (vendor: string): string => `(SELECT coalesce(sum(p.amount_krw), 0) FROM payments p WHERE ${vendor} AND ${q.within('p.paid_at')})`;
    const ring = await q.look<Ring>({
      title: '이름은 다르지만 계좌, 전화번호, 주소가 같은 거래처를 묶습니다', why: '한 사람이 여러 업체를 세워 견적이나 발주를 나눠 받는 경우를 봅니다.', as: '정보가 같은 거래처 묶음', exact: true, parts: { '계좌번호가 같은 거래처': ['vendors.bank_account'], '전화번호가 같은 거래처': ['vendors.phone'], '주소가 같은 거래처': ['vendors.address'] }, keys: ['entity_code', 'ids'], chart: { type: 'table' },
      sql: `WITH ${tied}, k AS (SELECT entity_code, vendor_id, vendor_name, created_date, '계좌번호' AS kind, digits(bank_account) AS k FROM vendors WHERE bank_account IS NOT NULL UNION ALL SELECT entity_code, vendor_id, vendor_name, created_date, '전화번호', digits(phone) FROM vendors WHERE phone IS NOT NULL UNION ALL SELECT entity_code, vendor_id, vendor_name, created_date, '주소', trim(address) FROM vendors WHERE address IS NOT NULL),
g AS (SELECT entity_code, kind, count(DISTINCT vendor_name) AS n, json_group_array(vendor_id ORDER BY vendor_id) AS ids, group_concat(vendor_name, ', ' ORDER BY vendor_id) AS who, min(created_date) AS d FROM k WHERE length(k) >= 7 GROUP BY entity_code, kind, k HAVING n > 1)
SELECT g.entity_code, g.ids, e.short_name AS 법인, group_concat(g.kind, ', ') AS 같은정보, g.n AS 거래처수, g.who AS 거래처들, g.d AS 첫등록일, ${link.ok ? YES('EXISTS (SELECT 1 FROM json_each(g.ids) j JOIN s ON s.entity_code = g.entity_code AND s.vendor_id = j.value)') : "'모름'"} AS 임직원연결,
  ${orders('coalesce(sum(o.amount_krw), 0)', 'o.entity_code = g.entity_code AND o.vendor_id IN (SELECT value FROM json_each(g.ids))')} AS 발주금액, ${paidTo('p.entity_code = g.entity_code AND p.vendor_id IN (SELECT value FROM json_each(g.ids))')} AS 지급금액
FROM g JOIN entities e ON e.entity_code = g.entity_code GROUP BY g.entity_code, g.ids ORDER BY g.n DESC, 발주금액 DESC, 법인`,
      hints: { 거래처들: { label: '거래처' }, 첫등록일: { label: '처음 등록한 날', format: 'date' }, 임직원연결: { label: '임직원과도 이어지는가' } },
      tell: (r) => (r.length ? `${r.length}묶음을 찾았습니다. ${r[0].법인}의 ${josa(r[0].거래처들, '은', '는')} ${josa(r[0].같은정보, '이', '가')} 같습니다.` : '서로 정보가 같은 거래처는 없습니다.'),
    });
    /** 임직원과는 이어지지 않는 묶음. 이어진 묶음은 그 임직원의 발견에서 말한다 */
    const lone = ring.rows.filter((r) => r.임직원연결 !== '예');

    let deal: Look<Deal> | null = null;
    if (link.rows.length) deal = await q.look<Deal>({
      title: `임직원과 이어진 거래처에 ${q.period.label} 동안 나간 돈과 발주한 사람을 봅니다`, why: '정보가 같아도 거래가 없으면 급하지 않습니다. 금액과 발주한 사람을 보고 순서를 정합니다.', as: '임직원과 이어진 거래처의 거래', parts: { '이어진 거래처에 낸 발주': ORDERS, '이어진 거래처에 나간 지급': PAID, '정보가 같은 직원이 직접 낸 발주': ASKER }, keys: ['entity_code', 'vendor_id'], chart: { type: 'hbar', x: '거래처', y: ['발주금액'], format: 'krw' },
      hints: { 직원: { label: '정보가 같은 직원' }, 발주건수: { label: '발주 건수', format: 'int' }, 직접발주: { label: '이 직원이 낸 발주', format: 'int' } },
      sql: `WITH ${tied} SELECT v.entity_code, v.vendor_id, e.short_name AS 법인, v.vendor_name AS 거래처, (SELECT group_concat(w.emp_name, ', ') FROM s JOIN employees w ON w.entity_code = s.entity_code AND w.emp_id = s.emp_id WHERE s.entity_code = v.entity_code AND s.vendor_id = v.vendor_id) AS 직원, v.created_date AS 등록일,
  ${orders('count(*)', 'o.entity_code = v.entity_code AND o.vendor_id = v.vendor_id')} AS 발주건수, CASE WHEN v.entity_code IN ${inList(askersIn)} THEN ${orders('count(*)', 'o.entity_code = v.entity_code AND o.vendor_id = v.vendor_id AND o.requester_id IN (SELECT s.emp_id FROM s WHERE s.entity_code = v.entity_code AND s.vendor_id = v.vendor_id)')} END AS 직접발주,
  ${orders('coalesce(sum(o.amount_krw), 0)', 'o.entity_code = v.entity_code AND o.vendor_id = v.vendor_id')} AS 발주금액, ${paidTo('p.entity_code = v.entity_code AND p.vendor_id = v.vendor_id')} AS 지급금액
FROM vendors v JOIN entities e ON e.entity_code = v.entity_code WHERE EXISTS (SELECT 1 FROM s WHERE s.entity_code = v.entity_code AND s.vendor_id = v.vendor_id) ORDER BY 발주금액 + 지급금액 DESC`,
      tell: (r) => `${r.length}곳에 ${moved(sum(r, (x) => x.발주금액), sum(r, (x) => x.지급금액), seen())}.${byHand(sum(r, (x) => x.발주건수), sum(r, (x) => x.직접발주), '정보가 같은 직원')}`,
    });
    let fresh: Look<Fresh> | null = null;
    if (!link.rows.length) fresh = await q.look<Fresh>({
      title: '등록한 지 60일 안에 1억 원 이상 받은 새 거래처가 있는지 봅니다', why: `${link.ok ? '임직원과 바로 이어지는 곳이 없어' : '임직원과 맞춰 볼 수 없어'}, 이름만 있는 업체일 가능성이 있는 새 거래처로 눈을 돌립니다.`, as: '새 거래처에 나간 지급', needs: ['vendors.created_date', ...PAID], keys: ['entity_code', 'vendor_id'], chart: { type: 'hbar', x: '거래처', y: ['지급금액'], format: 'krw' },
      sql: `SELECT v.entity_code, v.vendor_id, e.short_name AS 법인, v.vendor_name AS 거래처, v.created_date AS 등록일, count(*) AS 지급건수, sum(p.amount_krw) AS 지급금액 FROM vendors v JOIN payments p ON p.entity_code = v.entity_code AND p.vendor_id = v.vendor_id AND p.paid_at < date(v.created_date, '+61 days') JOIN entities e ON e.entity_code = v.entity_code WHERE ${q.within('v.created_date')} GROUP BY v.entity_code, v.vendor_id HAVING 지급금액 >= 100000000 ORDER BY 지급금액 DESC`,
      tell: (r) => (r.length ? `${r.length}곳입니다. ${josa(r[0].거래처, '은', '는')} ${q.day(r[0].등록일)}에 등록한 뒤 ${josa(won(r[0].지급금액), '을', '를')} 받았습니다.` : '등록하자마자 큰돈을 받은 새 거래처는 없습니다.'),
    });

    const rel = await q.look<Rel>({
      title: '특수관계 거래처와 경쟁 없이 맺은 계약을 찾습니다', as: '특수관계 거래처와 맺은 수의계약', needs: ['vendors.related_party', 'purchase_orders.contract_method', ...ORDERS], keys: ['entity_code'], hints: { po_no: { label: '발주번호' } }, chart: { type: 'table' },
      sql: `SELECT o.entity_code, o.po_no, e.short_name AS 법인, v.vendor_name AS 거래처, o.po_date AS 발주일, o.contract_method AS 계약방식, o.amount_krw AS 발주금액 FROM purchase_orders o JOIN vendors v ON v.entity_code = o.entity_code AND v.vendor_id = o.vendor_id AND v.related_party = 1 JOIN entities e ON e.entity_code = o.entity_code WHERE o.contract_method = '수의계약' AND o.amount_krw >= 50000000 AND ${q.within('o.po_date')} AND o.status IS NOT '취소' ORDER BY o.amount_krw DESC`,
      tell: (r) => (r.length ? `5,000만 원 이상이 ${r.length}건, ${won(sum(r, (x) => x.발주금액))}입니다.` : '5,000만 원 이상인 특수관계 수의계약은 없습니다.'),
    });
    const month = q.env.mart.get<{ m: string | null }>('SELECT max(month) AS m FROM payroll WHERE entity_code IN (SELECT value FROM json_each(:codes)) AND month <= :to', { codes: JSON.stringify(q.codes), to: q.period.to.slice(0, 7) })?.m;
    const pay = await q.look<Pay>({
      title: `${month ? `${Number(month.slice(5))}월 ` : ''}급여를 한 계좌로 함께 받은 직원이 있는지 봅니다`, why: '실제로 일하지 않는 사람 앞으로 급여가 나가는 경우를 확인합니다.', as: '한 계좌로 나간 여러 명의 급여', exact: true, needs: ['payroll.bank_account', 'employees'], keys: ['entity_code'], chart: { type: 'table' },
      sql: `WITH k AS (SELECT p.entity_code, digits(p.bank_account) AS k, p.gross_pay_krw AS g, w.emp_name AS n FROM payroll p JOIN employees w ON w.entity_code = p.entity_code AND w.emp_id = p.emp_id WHERE p.month = ${lit(month ?? '')}) SELECT k.entity_code, e.short_name AS 법인, count(*) AS 인원수, group_concat(k.n, ', ') AS 직원들, sum(k.g) AS 급여금액 FROM k JOIN entities e ON e.entity_code = k.entity_code WHERE length(k.k) >= 7 GROUP BY k.entity_code, k.k HAVING count(*) > 1 ORDER BY 인원수 DESC, 급여금액 DESC`,
      hints: { 직원들: { label: '직원' } },
      tell: (r) => (r.length ? `${r[0].법인}에서 ${r[0].인원수}명의 ${wages(r[0])} 한 계좌로 나갔습니다.${r.length > 1 ? ` 이런 계좌는 모두 ${r.length}개입니다.` : ''}` : '한 계좌로 여러 명의 급여가 나간 곳은 없습니다.'),
    });
    const watch = await q.look<Watch>({
      title: '거래처 이름을 제재나 주의 명단과 맞춰 봅니다', as: '주의 명단과 이름이 같은 거래처', needs: ['watchlist.party_name'], keys: ['entity_code', 'vendor_id'], chart: { type: 'table' },
      sql: `SELECT v.entity_code, v.vendor_id, e.short_name AS 법인, v.vendor_name AS 거래처, group_concat(DISTINCT w.reason) AS 등재사유, ${paidTo('p.entity_code = v.entity_code AND p.vendor_id = v.vendor_id')} AS 지급금액 FROM vendors v JOIN watchlist w ON norm_name(w.party_name) = norm_name(v.vendor_name) JOIN entities e ON e.entity_code = v.entity_code GROUP BY v.entity_code, v.vendor_id ORDER BY 지급금액 DESC`,
      tell: (r) => (r.length ? `${names(r.map((x) => x.거래처))}의 이름이 명단과 같습니다.` : '명단과 이름이 같은 거래처는 없습니다.'),
    });

    const findings: AgentFinding[] = [];
    const vendorRefs = (code: string, ids: string[]) => ids.map((id) => ({ table: 'vendors', entity: code, id }));
    const poRefs = (code: string, vendor: string) => q.env.mart.all<{ id: string }>('SELECT po_no AS id FROM purchase_orders WHERE entity_code = :code AND vendor_id = :vendor AND po_date >= :from ORDER BY po_date DESC LIMIT 200', { code, vendor, from: q.period.from }).map((x) => ({ table: 'purchase_orders', entity: code, id: x.id }));
    // 한 직원이 여러 거래처와 이어져 있으면 직원 한 사람을 한 묶음으로 적는다
    const people = [...new Map(link.rows.map((x) => [`${x.entity_code}|${x.emp_id}`, x])).values()].map((p) => {
      const mine = link.rows.filter((x) => x.entity_code === p.entity_code && x.emp_id === p.emp_id);
      const deals = (deal?.rows ?? []).filter((d) => mine.some((x) => x.entity_code === d.entity_code && x.vendor_id === d.vendor_id));
      return { p, mine, deals, ordered: sum(deals, (d) => d.발주금액), paid: sum(deals, (d) => d.지급금액), own: sum(deals, (d) => d.직접발주) };
    }).sort((a, b) => b.ordered - a.ordered || b.paid - a.paid);
    for (const { p, mine, deals, ordered, paid, own } of people.slice(0, 3)) {
      const vendors = names(mine.map((x) => x.거래처));
      const who = deals.every((d) => d.직원 === p.직원) ? p.직원 : '정보가 같은 직원들';
      findings.push(finding(`${[p.법인, p.부서, p.직원, p.직위].filter(Boolean).join(' ')}의 ${josa(shared(mine, '계좌번호나 전화번호'), '이', '가')} 거래처 ${mine.length}곳과 같습니다`,
        `${vendors}에 ${q.period.label} 동안 ${moved(ordered, paid, seen(p.entity_code))}.${byHand(sum(deals, (d) => d.발주건수), own, who)} 친인척 업체이거나 본인이 신고한 겸업일 수도 있으므로, 이해관계 신고서가 있는지 먼저 확인해야 합니다.`,
        own || paid >= 1e7 ? 4 : 3, ordered || paid || null, [...link.ids, ...(deal?.ids ?? [])], q.alertIds({ refs: [...vendorRefs(p.entity_code, mine.map((x) => x.vendor_id)), ...mine.flatMap((x) => poRefs(x.entity_code, x.vendor_id))], limit: 8 })));
      if (findings.length <= 2) q.act(p.entity_code, 'CMP', 3, `${josa(vendors, '과', '와')} ${[p.직원, p.직위].filter(Boolean).join(' ')}의 관계를 이해관계 신고서로 확인하고, 확인될 때까지 이 거래처의 새 발주를 멈춥니다.`);
    }
    const same = lone.length ? shared(lone, '계좌번호나 전화번호, 주소') : '';
    if (lone.length) {
      const x = maxBy(lone, (r) => r.발주금액)!;
      findings.push(finding(`이름은 다른데 ${josa(same, '이', '가')} 같은 거래처가 ${lone.length}묶음 있습니다`, `${lone.length > 1 && x.발주금액 ? '발주가 가장 많은 ' : ''}${x.법인}의 ${josa(x.거래처들, '은', '는')} ${josa(x.같은정보, '이', '가')} 같고, 이곳에 ${q.period.label} 동안 ${moved(x.발주금액, x.지급금액, seen(x.entity_code))}. 같은 회사가 두 번 등록됐거나 한 사람이 운영하는 업체일 수 있습니다.`, 2, null, ring.ids, q.alertIds({ refs: lone.flatMap((r) => vendorRefs(r.entity_code, JSON.parse(r.ids) as string[])), limit: 4 })));
    }
    if (pay.rows.length) {
      const x = pay.rows[0];
      findings.push(finding(`${x.법인}에서 ${x.인원수}명의 급여가 한 계좌로 나갔습니다`, `${x.직원들}의 ${wages(x)} 같은 계좌로 들어갔습니다. ${pay.rows.length > 1 ? `이런 계좌는 모두 ${pay.rows.length}개입니다. ` : ''}가족이 함께 일하는 경우도 있으므로 실제 근무 기록을 먼저 확인합니다.`, 3, x.급여금액, pay.ids, q.alertIds({ indicators: ['HRM-02'], entity: x.entity_code, limit: 4 })));
      q.act(x.entity_code, 'HRM', 5, `${x.직원들}의 출퇴근 기록과 근로계약서를 확인하고, 계좌를 함께 쓰는 까닭을 듣습니다.`);
    }
    if (watch.rows.length) {
      const x = watch.rows[0];
      findings.push(finding(`${x.법인}의 거래처 ${x.거래처} 이름이 주의 명단과 같습니다`, `${x.등재사유 ? `명단에 오른 까닭은 ${x.등재사유}이고, ` : ''}${q.period.label} 동안 ${paymentsIn.includes(x.entity_code) ? moved(0, x.지급금액, seen(x.entity_code)) : '나간 돈이 있는지는 지급 자료를 받지 않아 알 수 없습니다'}. ${watch.rows.length > 1 ? `명단과 이름이 같은 거래처는 모두 ${watch.rows.length}곳입니다. ` : ''}이름만 같은 다른 회사일 수 있어 등록번호와 주소를 함께 맞춰 봐야 합니다.`, 4, x.지급금액 || null, watch.ids, q.alertIds({ indicators: ['CMP-02'], entity: x.entity_code, limit: 4 })));
      q.act(x.entity_code, 'CMP', 1, `${x.거래처}의 등록번호와 주소를 명단과 맞춰 보고, 같은 회사면 법무 담당과 거래 중단을 정합니다.`);
    }
    if (rel.rows.length && findings.length < 5) findings.push(finding(`특수관계 거래처와 맺은 5,000만 원 이상 수의계약이 ${rel.rows.length}건 있습니다`, `${names(rel.rows.map((x) => x.거래처))}에 모두 ${josa(won(sum(rel.rows, (x) => x.발주금액)), '을', '를')} 경쟁 없이 발주했습니다. 다른 업체의 견적과 견준 기록이 있는지 확인해야 합니다.`, 3, sum(rel.rows, (x) => x.발주금액), rel.ids, q.alertIds({ refs: rel.rows.map((x) => ({ table: 'purchase_orders', entity: x.entity_code, id: x.po_no })), limit: 8 })));
    if (fresh?.rows.length && findings.length < 5) findings.push(finding(`등록하자마자 큰돈이 나간 새 거래처가 ${fresh.rows.length}곳 있습니다`, `${josa(fresh.rows[0].거래처, '은', '는')} ${q.day(fresh.rows[0].등록일)}에 등록했고 60일 안에 ${josa(won(fresh.rows[0].지급금액), '을', '를')} 받았습니다. 실제로 영업하는 업체인지 사업자등록 상태와 납품 기록을 확인하면 됩니다.`, 2, sum(fresh.rows, (x) => x.지급금액), fresh.ids, q.alertIds({ indicators: ['P2P-09'], since: q.period.from, limit: 4 })));
    if (!findings.length) {
      const all = await q.look<{ 법인: string; 거래처수: number; 임직원수: number }>({
        title: '거래처와 임직원의 수를 셉니다', as: '거래처와 임직원의 수', chart: { type: 'table' }, hints: { 거래처수: { label: '거래처 수', format: 'int' }, 임직원수: { label: '임직원 수', format: 'int' } },
        sql: `SELECT e.short_name AS 법인, (SELECT count(*) FROM vendors v WHERE v.entity_code = e.entity_code) AS 거래처수, (SELECT count(*) FROM employees w WHERE w.entity_code = e.entity_code) AS 임직원수 FROM entities e WHERE e.entity_code IN ${inList(q.codes)} ORDER BY 거래처수 DESC`,
        tell: (r) => { const n = [[sum(r, (x) => x.거래처수), '거래처', '곳'], [sum(r, (x) => x.임직원수), '임직원', '명']] as const; return `${n.filter(([c]) => c).map(([c, what, unit]) => `${what} ${int(c)}${unit}`).join('과 ')}을 ${link.ok ? '맞춰 봤습니다' : '받았습니다'}.`; },
      });
      const [v, w] = [int(sum(all.rows, (x) => x.거래처수)), int(sum(all.rows, (x) => x.임직원수))];
      findings.push(link.ok ? finding('거래처와 임직원을 잇는 정보를 찾지 못했습니다', `${q.among(link)}거래처 ${v}곳과 임직원 ${w}명의 ${josa(matched(q).replace('나 ', '와 '), '을', '를')} 맞춰 봤지만 겹치는 곳이 없었습니다.${[ring.ok ? ' 거래처끼리 정보가 같은 곳도' : '', pay.ok ? ' 한 계좌로 나간 여러 명의 급여도' : '', watch.ok ? ' 주의 명단과 이름이 같은 거래처도' : ''].filter(Boolean).map((x) => `${x} 없었습니다.`).join('')}`, 1, null, all.ids)
        : finding('거래처와 임직원의 정보를 맞춰 보지 못했습니다', `거래처와 임직원 가운데 계좌나 전화번호를 받지 않은 쪽이 있습니다. ${LINKABLE}`, 1, null, all.ids));
    }

    const first = people[0];
    const worst = maxBy(findings, (f) => f.severity)!;
    return {
      title: '거래처와 임직원의 연결 고리',
      headline: first ? `${[first.p.법인, first.p.직원, first.p.직위].filter(Boolean).join(' ')}의 ${josa(shared(first.mine, '계좌번호나 전화번호'), '이', '가')} 거래처 ${first.mine.length === 1 ? first.mine[0].거래처 : `${first.mine.length}곳`}의 것과 같고, 이곳에 ${q.period.label} 동안 ${moved(first.ordered, first.ordered ? 0 : first.paid, seen(first.p.entity_code))}.` : worst.severity > 1 ? `${link.ok ? '임직원과 바로 이어지는 거래처는 없지만' : '임직원과는 맞춰 보지 못했지만'}, ${worst.title}.` : `${worst.title}.`,
      summary: [
        !link.ok ? '임직원과 계좌나 전화번호가 같은 거래처가 있는지는 자료를 받지 않아 보지 못했습니다.' : !link.rows.length ? `${q.among(link)}임직원과 ${josa(matched(q), '이', '가')} 같은 거래처는 없습니다.` : !deal?.rows.length ? `임직원과 계좌나 전화번호가 같은 거래처가 있지만, ${because(deal ?? {})} 나간 돈은 알 수 없습니다.` : `임직원과 계좌나 전화번호가 같은 거래처는 ${deal.rows.length}곳이고, 이곳에 ${q.period.label} 동안 ${moved(sum(deal.rows, (x) => x.발주금액), sum(deal.rows, (x) => x.지급금액), seen())}.`,
        ...(lone.length ? [`${link.rows.length ? '그 밖에 ' : ''}이름은 다른데 ${josa(same, '이', '가')} 같은 거래처가 ${lone.length}묶음 있습니다.`] : []),
        ...(rel.ok ? [rel.rows.length ? `특수관계 거래처와 경쟁 없이 맺은 5,000만 원 이상 계약은 ${rel.rows.length}건입니다.` : `${q.among(rel)}특수관계 거래처와 경쟁 없이 맺은 큰 계약은 없습니다.`] : []),
        ...(pay.ok ? [`${pay.rows.length ? '' : q.among(pay)}급여를 한 계좌로 함께 받는 직원은 ${pay.rows.length ? `${sum(pay.rows, (x) => x.인원수)}명입니다` : '없습니다'}.`] : []),
        ...(watch.ok ? [`주의 명단과 이름이 같은 거래처는 ${watch.rows.length ? `${watch.rows.length}곳입니다` : '없습니다'}.`] : []),
      ],
      findings: findings.sort((a, b) => b.severity - a.severity).slice(0, 5),
      limits: ['등록된 정보가 글자 그대로 같은 경우만 찾습니다. 가족 명의나 다른 계좌를 쓴 관계는 드러나지 않습니다.', '정보가 같다고 잘못이 있었다는 뜻은 아닙니다. 회사가 미리 알고 승인한 관계일 수 있습니다.'],
    };
  },
};
