// 적재 점검. 바꿔 넣은 바로 뒤, 확정하기 전에 표준 표를 살펴본다. '실패'가 하나라도 있으면 되돌린다.
import type { LoadCheck } from '../api/contract.ts';
import type { Db } from '../db/types.ts';
import { TABLE, hasEntity } from '../dict/tables.ts';
import type { TableDef } from '../dict/tables.ts';
import { int, josa, won } from '../format.ts';

export interface LoadStats {
  table: TableDef;
  mode: 'replace' | 'append';
  /** 원천이 알려 준 건수. 모르면 null */
  expected: number | null;
  read: number;
  /** 다른 회사 자료라서 뺀 행 */
  dropped: number;
  skipped: Map<string, number>;
  issues: Map<string, { n: number; example: string }>;
  duplicates: number;
  /** 읽으면서 더한 원화 금액(건너뛴 행 포함) */
  amountRead: number;
  staged: number;
  /** 원천에서 본 회사 코드 */
  companies: Set<string>;
  before: { n: number };
  /** 이번에 바꿔 넣은 자료의 원화 합계 */
  amountLoaded: number;
}

/** 이 비율 넘게 버려지면 매핑이 틀린 것으로 보고 넣지 않는다 */
const MAX_SKIP = 0.5;
const total = (m: Map<string, number>): number => [...m.values()].reduce((a, b) => a + b, 0);

export function checkLoad(mart: Db, entity: string, s: LoadStats, today: string): LoadCheck[] {
  const t = s.table;
  const own = hasEntity(t);
  const scope = own ? 'x.entity_code = :e' : '1 = 1';
  const p = { e: entity, today };
  const count = (where: string): number => Number(mart.get<{ n: number }>(`SELECT count(*) AS n FROM ${t.name} x WHERE ${scope} AND ${where}`, p)?.n ?? 0);
  const out: LoadCheck[] = [];
  const add = (name: string, status: LoadCheck['status'], detail: string) => out.push({ table: t.name, label: t.label, name, status, detail });

  // 건수
  const skipped = total(s.skipped);
  const why = [...s.skipped].map(([k, n]) => `${k} ${int(n)}건`).join(', ');
  if (!s.read && s.mode === 'replace' && s.before.n) add('건수', '실패', `원천에서 한 건도 읽지 못했습니다. 지금 있는 ${int(s.before.n)}건을 지우지 않으려고 바꾸지 않았습니다. 조건과 회사 코드를 확인해 주세요.`);
  else if (s.expected != null && s.expected !== s.read) add('건수', '주의', `원천은 ${int(s.expected)}건이라고 했는데 ${int(s.read)}건을 읽었습니다. 읽는 동안 원천이 바뀌었을 수 있습니다.`);
  else if (s.read && s.read === s.dropped && s.mode === 'replace' && s.before.n) add('건수', '실패', `읽은 ${int(s.read)}건이 모두 다른 회사의 자료입니다. 회사 코드를 확인해 주세요.`);
  else add('건수', '통과', `원천 ${int(s.read)}건 가운데 ${int(s.staged)}건을 넣었습니다.${s.dropped ? ` 다른 회사의 자료 ${int(s.dropped)}건은 뺐습니다.` : ''}`);

  // 필수 값
  if (skipped) add('필수 값', skipped > (s.read - s.dropped) * MAX_SKIP ? '실패' : '주의', `꼭 있어야 하는 값이 비어 ${int(skipped)}건을 건너뛰었습니다(${why}).`);
  else if (s.read) add('필수 값', '통과', '꼭 있어야 하는 값이 모두 채워져 있습니다.');
  for (const [text, x] of [...s.issues].slice(0, 5)) add(/환율/.test(text) ? '환율' : '값 읽기', '주의', `${text}. ${int(x.n)}건이며 예를 들면 '${x.example}'입니다.`);

  // 회사가 섞이면 다른 회사 자료가 이 법인 것으로 들어간다
  if (s.companies.size > 1) add('회사 구분', '실패', `한 표에 회사 코드 ${[...s.companies].slice(0, 4).map((c) => `'${c}'`).join(', ')} 자료가 섞여 있습니다. 연결 설정에 이 법인의 회사 코드를 적고 매핑을 다시 만들어 주세요.`);

  // 절반 넘게 겹치면 번호가 아닌 열을 번호로 이은 것이다
  if (s.duplicates > s.staged) add('열쇠 중복', '실패', `${josa(keyLabel(t), '이', '가')} 같은 자료가 많아 ${int(s.staged + s.duplicates)}건 가운데 ${int(s.staged)}건만 남습니다. ${keyLabel(t)}에 이은 원천 열이 맞는지 확인해 주세요.`);
  else if (s.duplicates) add('열쇠 중복', '주의', `${josa(keyLabel(t), '이', '가')} 같은 자료가 ${int(s.duplicates)}건 더 있어 마지막 것만 남겼습니다.`);
  else if (s.staged) add('열쇠 중복', '통과', '같은 번호로 두 번 들어온 자료가 없습니다.');

  if (!s.staged) return out;

  // 금액 합계
  if (t.columns.some((c) => c.name === 'amount_krw')) {
    const gap = s.amountRead - s.amountLoaded;
    if (Math.abs(gap) > Math.max(1, Math.abs(s.amountRead) * 1e-6)) add('금액 합계', '주의', `원천 합계는 ${won(s.amountRead)}인데 넣은 자료는 ${won(s.amountLoaded)}입니다. 건너뛰거나 겹친 자료를 확인해 주세요.`);
    else add('금액 합계', '통과', `원천과 넣은 자료의 합계가 ${won(s.amountLoaded)}으로 같습니다.`);
    const empty = count('x.amount_krw IS NULL');
    if (empty) add('원화 금액', '주의', `원화 금액이 비어 있는 자료가 ${int(empty)}건 있습니다. 금액을 견주는 지표에서 빠집니다.`);
  }

  // 이전 수집과 비교
  if (s.mode === 'replace' && own && s.before.n) {
    const diff = (s.staged - s.before.n) / s.before.n;
    if (Math.abs(diff) > 0.3 && Math.abs(s.staged - s.before.n) >= 10) add('이전 수집과 비교', '주의', `이전 ${int(s.before.n)}건에서 ${int(s.staged)}건으로 ${Math.round(Math.abs(diff) * 100)}% ${diff > 0 ? '늘었습니다' : '줄었습니다'}. 기간이나 조건이 바뀌지 않았는지 확인해 주세요.`);
    else add('이전 수집과 비교', '통과', `이전 ${int(s.before.n)}건과 크게 다르지 않습니다.`);
  }

  // 미래 날짜
  const dc = t.columns.find((c) => c.name === t.dateColumn);
  if (dc && t.name !== 'holidays') {
    const future = count(dc.type === 'month' ? `x.${dc.name} > substr(:today, 1, 7)` : `substr(x.${dc.name}, 1, 10) > :today`);
    if (future) add('미래 날짜', '주의', `${josa(dc.label, '이', '가')} 오늘보다 뒤인 자료가 ${int(future)}건 있습니다.`);
  }

  // 정해진 값
  for (const c of t.columns) {
    if (!c.enum || c.name === 'entity_code') continue;
    const odd = mart.all<{ v: string; n: number }>(`SELECT x.${c.name} AS v, count(*) AS n FROM ${t.name} x WHERE ${scope} AND x.${c.name} IS NOT NULL AND x.${c.name} NOT IN (SELECT value FROM json_each(:list)) GROUP BY 1 ORDER BY 2 DESC LIMIT 4`, { ...p, list: JSON.stringify(c.enum) });
    if (odd.length) add('정해진 값', '주의', `${c.label}에 약속하지 않은 값이 있습니다(${odd.map((o) => `'${o.v}' ${int(o.n)}건`).join(', ')}). 변환표로 ${c.enum.slice(0, 4).join(', ')} 같은 값에 이어 주세요.`);
  }

  // 차변과 대변
  if (t.name === 'journal_entries') {
    const bad = count('(x.account_debit IS NULL OR x.account_credit IS NULL OR x.amount_krw IS NULL)');
    add('차변과 대변', bad ? '주의' : '통과', bad ? `차변이나 대변 계정, 금액이 비어 있는 전표가 ${int(bad)}건 있습니다.` : '모든 전표에 차변과 대변 계정, 금액이 있습니다.');
  }
  return out;
}

/** 다른 표를 가리키는 번호가 실제로 있는지. 모든 표를 넣은 뒤에 본다 */
export function checkRefs(mart: Db, entity: string, t: TableDef): LoadCheck[] {
  const broken: string[] = [];
  let looked = 0;
  for (const c of t.columns) {
    if (!c.ref || c.name === 'entity_code') continue;
    const [name, col] = c.ref.split('.');
    const to = TABLE[name];
    const scope = hasEntity(to) && name !== 'entities' ? 'y.entity_code = :e' : '1 = 1';
    // 가리키는 표를 아직 수집하지 않았으면 견줄 것이 없다
    if (name === t.name || !mart.get(`SELECT 1 AS x FROM ${name} y WHERE ${scope} LIMIT 1`, { e: entity })) continue;
    looked += 1;
    const r = mart.get<{ n: number; v: string }>(`SELECT count(*) AS n, min(x.${c.name}) AS v FROM ${t.name} x WHERE x.entity_code = :e AND x.${c.name} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${name} y WHERE ${scope} AND y.${col} = x.${c.name})`, { e: entity });
    if (r?.n) broken.push(`${to.label}에 없는 ${c.label} ${int(r.n)}건(예: ${r.v})`);
  }
  if (!looked) return [];
  return [{ table: t.name, label: t.label, name: '이어진 자료', status: broken.length ? '주의' : '통과', detail: broken.length ? `${broken.slice(0, 4).join(', ')}이 있습니다.` : '다른 표를 가리키는 번호가 모두 실제로 있습니다.' }];
}

const keyLabel = (t: TableDef): string => {
  const names = t.key.filter((k) => k !== 'entity_code').map((k) => t.columns.find((c) => c.name === k)!.label);
  return names.join(', ');
};
