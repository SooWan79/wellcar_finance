// '수기전표건수월별'처럼 붙여 쓴 질문을 낱말로 띄운다. 그대로 읽지 못했을 때만 쓰고, 어떻게 띄어 읽었는지 답에 밝힌다.
import type { EntityNode } from '../api/contract.ts';
import { CONDS, DIMS, MEASURES, VALUES } from './semantic.ts';
import { plain } from './text.ts';

const WHEN = ['이번 ?(?:달|주|분기|반기|해)', '(?:지난|저번) ?(?:달|주|분기|반기|해)', '지지난 ?(?:달|주)', '올해', '금년', '작년', '재작년', '오늘', '어제', '최근(?: ?\\d+ ?(?:일|주|개월|달|분기|년))?', '20\\d\\d ?년', '\\d{1,2} ?월', '[1-4] ?분기', '(?:상|하) ?반기', '\\d+ ?(?:일|주|개월|달|년) ?(?:넘게|이상|이내|동안|안에)?'];
const MANY = ['(?:상위|하위|top) ?\\d+ ?(?:명|곳|건|개|위|군데|%)?', '상위', '하위', '\\d+ ?(?:명|곳|건|개|위|군데|%)(?: ?(?:이상|넘는|넘게|이하|미만))?', '\\d+(?: ?(?:조|억|만))+ ?원?(?: ?(?:이상|넘는|넘게|초과|이하|미만|짜리))?', '\\d+ ?원 ?(?:이상|넘는|초과|이하|미만)'];
/** 뜻 사전에는 없지만 질문을 이루는 말 */
const GLUE = ['(?:가장|제일) ?(?:많은|적은|높은|낮은|큰|작은|많이|적게|자주)', '많은', '적은', '높은', '낮은', '많이', '적게', '자주', '가장', '제일', '사용한', '결제한', '지급한', '발주한', '등록한', '입력한', '승인한', '작성한', '작성자', '승인자', '등록자', '입사한', '퇴사한', '넘은', '넘는', '없는', '있는', '아닌', '빼고', '제외', '순위', '순서', '추이', '추세', '흐름', '비교', '비중', '비율', '합계', '총액', '평균', '건수', '금액', '내역', '목록', '명단', '현황', '증가율', '감소율', '증감', '(?:전월|전년|전 ?분기) ?대비', '직접', '사람', '보여 ?줘', '알려 ?줘', '얼마(?:야|나|예요)?', '몇 ?(?:건|명|곳|개)(?:이야|이에요|인가요|이지|야)?', '누구(?:야|예요)?', '어디(?:야|예요)?', '뭐(?:야|예요)?', '전표', '송장', '계약', '카드', '직원', '부서'];
const SHORT = ['쓴', '산', '판', '준', '한', '큰', '중', '별', '총'];
/** '많은순, 금액순'의 순은 차례지만 '순부채비율'의 순은 무엇을 뺀 값이라 떼어 내면 뜻이 달라진다 */
const ORDER = /(?:(?<=[은는큰된한른긴싼액짜름신])순(?:서)?(?:대로|으로)?|순(?:서)?(?:대로|으로)?$)/y;
const TAIL = ['으로', '에서', '에게', '한테', '까지', '부터', '들', '의', '이', '가', '은', '는', '을', '를', '에', '로', '와', '과', '랑', '도', '만'];

const at = (w: string): RegExp => new RegExp(`(?:${w.replace(/\[[^\]]*\]|\\s| (?!\?)/g, (m) => (m === ' ' ? ' ?' : m))})`, 'y');
let known: { re: RegExp; cost: number }[] | null = null;
function vocabulary(): { re: RegExp; cost: number }[] {
  if (known) return known;
  const dims = Object.values(DIMS).flatMap((d) => d.words);
  const words = new Set([...Object.values(MEASURES).flatMap((m) => [...m.words, ...(m.loose ?? [])]), ...dims.filter((w) => w.length > 1), ...CONDS.flatMap((c) => c.words), ...VALUES.flatMap((v) => v.words), ...WHEN, ...MANY, ...GLUE]);
  known = [...[...words].map((w) => ({ re: at(w), cost: 1 })), { re: at(`(?:${dims.slice().sort((a, b) => b.length - a.length).join('|')})(?:별|마다)(?:로)?`), cost: 1 }, { re: at(SHORT.join('|')), cost: 1.3 }, { re: ORDER, cost: 1.3 }];
  return known;
}

/** 띄어 쓴 글. 아는 낱말만으로 빈틈없이 나뉘는 덩어리만 띄우고, 띄울 것이 없으면 null */
export function spaceOut(text: string, entities: EntityNode[]): string | null {
  const names = entities.flatMap((e) => [e.short_name, e.entity_name]).filter(Boolean).map((n) => ({ re: at(plain(n).toLowerCase().replace(/[()[\]{}.*+?^$|\\]/g, '\\$&')), cost: 1 }));
  const list = [...vocabulary(), ...names];
  let changed = false;
  const out = text.split(' ').map((w) => {
    if (w.length < 4 || w.length > 40 || !/[가-힣]{2}/.test(w)) return w;
    /** 앞에서부터 여기까지 가장 적은 낱말로 나눈 모양 */
    const best: ({ cost: number; from: number; tail: boolean } | undefined)[] = [{ cost: 0, from: -1, tail: false }];
    for (let i = 0; i < w.length; i += 1) {
      const now = best[i];
      if (!now) continue;
      const put = (n: number, cost: number, tail: boolean): void => { const old = best[i + n]; if (n > 0 && (!old || now.cost + cost < old.cost)) best[i + n] = { cost: now.cost + cost, from: i, tail }; };
      for (const { re, cost } of list) { re.lastIndex = i; const m = re.exec(w); if (m && (m[0].length > 1 || cost > 1)) put(m[0].length, cost, false); }
      if (i && !now.tail) for (const p of TAIL) if (w.startsWith(p, i)) put(p.length, 0.6, true);
    }
    if (!best[w.length]) return w;
    const parts: string[] = [];
    for (let i = w.length; i > 0;) { const b = best[i] as { from: number; tail: boolean }; parts.unshift(`${b.tail ? '' : ' '}${w.slice(b.from, i)}`); i = b.from; }
    const s = parts.join('').trim();
    if (s.includes(' ')) changed = true;
    return s;
  });
  return changed ? out.join(' ') : null;
}
