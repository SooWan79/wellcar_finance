// AI-TXT 적요와 메모 읽기. 낱말 사전으로 단서를 찾고, 계정별 말뭉치로 그 계정에 어울리는 말인지 확률을 구해 함께 본다.
import type { AiContext, AiFinding, AiResult, DetectorImpl } from './types.ts';
import type { Fact } from '../../types.ts';
import { dateKo, int, josa, pct, won } from '../../format.ts';
import { curve } from './ml.ts';
import { add, employeeNames, groupBy, groupCodes, toFactors } from './util.ts';
import type { Reason } from './util.ts';

export const detectors: DetectorImpl[] = [{ id: 'AI-TXT', run }];

interface Line { entity_code: string; table: string; id: string; at: string; text: string; topic: string; amount: number; who: string | null; source: string | null; party: string | null }

interface Cue { key: string; label: string; normal: string; weight: number; words: RegExp; /** 이런 계정에서는 정상으로 쓰이는 말이다 */ fine?: RegExp }
// 라틴 문자는 악센트를 떼고 소문자로 바꾼 뒤 견준다. ERP에 악센트 없이 적는 경우가 많기 때문이다.
const CUES: Cue[] = [
  { key: 'family', label: '가족을 뜻하는 말', normal: '회사 거래에는 나오지 않는 말', weight: 0.74, fine: /복리후생|급여|상여|경조/,
    words: /자녀|(?<![가-힣])(?:아들|딸|아내|처가|장모|손주|조카)(?=\s|의|님|$)|배우자|사모님|와이프|남편|가족|부모님|장인어른|시댁|\b(my |his |her )?(wife|husband|daughter|kids?|children|family|spouse)\b|\b(my|his|her|\w+['’]s) sons?\b|\bson['’]s\b|\b(gia dinh|con trai|con gai|vo chong|bo me|chau noi|chau ngoai)\b/ },
  { key: 'personal', label: '개인 용도로 읽히는 말', normal: '업무 목적을 적은 말', weight: 0.66,
    words: /개인(?:적|\s*(?:모임|용도|사용|경조|여행|물품|선물|행사|비용|채무|대출|카드\s*대금|용무|일정|골프|차량|주택))|(?<![가-힣])(?:사적|사비)|동창회|동문회|계모임|\b(personal|private)\b|\b(ca nhan|viec rieng|rieng tu)\b/ },
  { key: 'cash', label: '현금화로 읽히는 말', normal: '거래 상대와 물건이 드러나는 말', weight: 0.8,
    words: /현금화|현금\s*(?:으로\s*)?(?:전환|교환|돌려|반환|만들)|카드깡|상품권깡|깡(?=\s|$)|되돌려\s*(?:받|줌|주)|돌려받기로|리베이트|뒷돈|비자금|\b(cash\s?out|cash\s?back to|kickback|slush)\b|\b(doi (ra )?tien mat|rut tien mat|lai qua|hoa hong ngam)\b/ },
  { key: 'split', label: '금액을 나눴다는 말', normal: '한 거래를 한 번에 처리', weight: 0.72,
    words: /쪼개|쪼갬|나눠서?\s*(?:결제|처리|발주|청구|끊|입력)|나누어\s*(?:결제|처리|발주|청구|끊)|한도\s*(?:때문|피하|안\s*넘|맞춰|이하로)|결재\s*(?:안\s*받|피하)|\bsplit (the )?(payment|invoice|bill|order|amount)|\bavoid (the )?(limit|approval)|\b(chia nho|tach hoa don|tranh han muc)\b/ },
  { key: 'hide', label: '숨기려는 듯한 말', normal: '누가 보아도 되는 설명', weight: 0.78,
    words: /비밀|비공개로|말하지\s*말|알리지\s*말|보고하지\s*말|티\s*안\s*나|모르게|덮어\s*(?:두|둘)|허위|가짜|명의만|\b(off the record|do not (tell|disclose|report)|don't tell|keep quiet|hide|fake|backdat(e|ed))\b|\b(bi mat|dung noi|khong bao cao|gia mao|khong co hoa don)\b/ },
  { key: 'vague', label: '근거를 흐리는 말', normal: '거래 내용과 근거 번호가 있는 말', weight: 0.5,
    words: /근거\s*(?:없|미비|불명)|증빙\s*(?:없|분실|미비|불가)|영수증\s*(?:없|분실)|구두\s*(?:지시|승인|합의)|내용\s*불명|용도\s*불명|일단\s*(?:처리|지급|결제|입력)|알아서\s*처리|비공식|윗선|묻지|적당히|기타\s*등등|대충|\b(no receipt|no invoice|verbal approval|per (ceo|boss)|misc adjustment|unknown purpose|as instructed)\b|\b(khong ro|chua ro|khong chung tu|theo chi dao)\b/ },
  { key: 'leisure', label: '여가나 사교를 뜻하는 말', normal: '업무 활동을 적은 말', weight: 0.36, fine: /복리후생|경조|회의|여비/,
    words: /캠프|어학연수|유학|(?<!대)학원|과외|입학|돌잔치|환갑|칠순|생일|결혼식|콘서트|관광|휴양|리조트|골프|노래방|유흥|반려|성형|피부과|명품|개인\s*모임|친목|\b(birthday|vacation|holiday trip|golf|resort|concert|wedding|summer camp|tuition)\b|\b(sinh nhat|du lich|hoc phi|dam cuoi|nghi duong)\b/ },
  // R2R-05 규칙이 이미 찾는 말이다. 이 말만 있으면 점수를 낮게 두어 같은 전표를 두 번 알리지 않는다
  { key: 'rule', label: '정리되지 않은 처리를 뜻하는 말', normal: '무엇을 고쳤는지 드러나는 말', weight: 0.3, words: /임시|차이\s*조정|맞춤|지시|대표님|원인\s*불명|추후\s*정리/ },
];
/** 단서와 글자가 겹치지만 업무에서 흔히 쓰는 말. 먼저 지운다 */
const HARMLESS = /개인\s*(?:정보|보호구|별|사업자|연금|형\s*카드|안전)|가족\s*(?:친화|수당|돌봄)|임시\s*(?:주주총회|총회|공휴일)|맞춤\s*(?:형|제작)|작업\s*지시서?|비밀\s*(?:번호|유지\s*계약)|private (label|cloud|network)|family (mart|day)|personal (protective|data)/g;

/** 악센트를 떼고 소문자로 바꾼다. 한글은 그대로 둔다 */
export const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').normalize('NFC').toLowerCase();

const STOP = new Set(['월', '일', '건', '및', '외', '분', '년', '등', 'the', 'and', 'for', 'of', 'to']);
/** 낱말. 숫자와 기호를 떼고 끝의 조사는 그대로 둔다(말뭉치 안에서 같은 꼴로 되풀이되므로 충분하다) */
const words = (s: string): string[] => [...new Set(s.replace(/[0-9]+/g, ' ').split(/[^a-z가-힣\u0100-\u1fff]+/).filter((w) => w.length >= 2 && !STOP.has(w)))];

function run(ctx: AiContext): AiResult {
  // 말뭉치는 그룹 전체에서 만든다. 법인 하나로는 계정마다 문장이 몇 개뿐이다
  const p = { codes: groupCodes(ctx.db), today: ctx.today };
  const inScope = 'IN (SELECT value FROM json_each(:codes))';
  const lines = [
    ...ctx.db.all<Line>(`SELECT j.entity_code, 'journal_entries' AS "table", j.je_no AS id, substr(coalesce(j.entry_at, j.posting_date), 1, 10) AS at, j.description AS text, coalesce(a.account_name, j.account_debit, '-') AS topic, j.amount_krw AS amount, j.created_by AS who, j.source, NULL AS party
      FROM journal_entries j LEFT JOIN accounts a ON a.account_code = j.account_debit WHERE j.entity_code ${inScope} AND j.description <> '' AND substr(coalesce(j.entry_at, j.posting_date), 1, 10) <= :today ORDER BY 1, 3`, p),
    ...ctx.db.all<Line>(`SELECT entity_code, 'card_transactions' AS "table", txn_id AS id, substr(used_at, 1, 10) AS at, memo AS text, coalesce(purpose, '미정산') AS topic, amount_krw AS amount, emp_id AS who, NULL AS source, merchant_name AS party
      FROM card_transactions WHERE entity_code ${inScope} AND memo <> '' AND coalesce(approval_status, '승인') <> '취소' AND substr(used_at, 1, 10) <= :today ORDER BY 1, 3`, p),
    ...ctx.db.all<Line>(`SELECT p.entity_code, 'payments' AS "table", p.payment_id AS id, substr(p.paid_at, 1, 10) AS at, p.memo AS text, '거래처 지급' AS topic, p.amount_krw AS amount, p.created_by AS who, NULL AS source, v.vendor_name AS party
      FROM payments p LEFT JOIN vendors v ON v.entity_code = p.entity_code AND v.vendor_id = p.vendor_id WHERE p.entity_code ${inScope} AND p.memo <> '' AND substr(p.paid_at, 1, 10) <= :today ORDER BY 1, 3`, p),
  ];
  if (!lines.length) return { findings: [], scored: 0 };
  const nameOf = employeeNames(ctx.db, p.codes);

  // 같은 글과 계정은 한 번만 읽는다. 정기 전표는 숫자만 다르므로 숫자를 뗀 모양으로 묶는다
  const shapes = new Map<string, Shape>();
  const shapeOf = lines.map((l) => {
    const k = `${l.topic}|${l.text.replace(/[0-9]+/g, '#')}`;
    let s = shapes.get(k);
    if (!s) { const f = fold(l.text); s = { topic: l.topic, folded: f, words: words(f), months: new Map() }; shapes.set(k, s); }
    const key = l.entity_code;
    s.months.set(key, (s.months.get(key) ?? new Set()).add(l.at.slice(0, 7)));
    return s;
  });
  const corpus = buildCorpus(shapes);
  const read = new Map([...shapes.values()].map((s) => [s, readShape(s, corpus)]));

  const on = new Set(ctx.entities.map((e) => e.entity_code));
  const findings: AiFinding[] = [];
  let scored = 0;
  lines.forEach((l, i) => {
    if (!on.has(l.entity_code)) return;
    scored += 1;
    const shape = shapeOf[i];
    const r = read.get(shape) as Reading;
    // 여러 달에 걸쳐 되풀이된 문구는 그 법인이 늘 쓰는 말이다
    const routine = (shape.months.get(l.entity_code)?.size ?? 0) >= 5;
    const score = curve(r.doubt * (routine ? 0.6 : 1), 0.38, 0.72);
    if (score >= 40) findings.push(finding(l, r, score, corpus, nameOf));
  });
  return { findings, scored };
}

interface Shape { topic: string; folded: string; words: string[]; months: Map<string, Set<string>> }
interface Corpus { topicWords: Map<string, Map<string, number>>; topicTotal: Map<string, number>; word: Map<string, number>; shapes: number }
interface Reading { doubt: number; reasons: Reason[]; cue: string }

/** 계정마다 어떤 낱말이 몇 종류의 문장에 나오는지 센다 */
function buildCorpus(shapes: Map<string, Shape>): Corpus {
  const c: Corpus = { topicWords: new Map(), topicTotal: new Map(), word: new Map(), shapes: shapes.size };
  for (const [topic, list] of groupBy([...shapes.values()], (s) => s.topic)) {
    const m = new Map<string, number>();
    for (const s of list) for (const w of s.words) { add(m, w); add(c.word, w); }
    c.topicWords.set(topic, m);
    c.topicTotal.set(topic, list.length);
  }
  return c;
}

function readShape(s: Shape, c: Corpus): Reading {
  const text = s.folded.replace(HARMLESS, ' ');
  const reasons: Reason[] = [];
  let miss = 1;
  for (const cue of CUES) {
    const hit = text.match(cue.words);
    if (!hit) continue;
    const w = cue.weight * (cue.fine?.test(s.topic) ? 0.35 : 1);
    miss *= 1 - w;
    reasons.push({ key: cue.key, label: cue.label, value: `'${hit[0].trim()}'`, normal: cue.normal, size: w });
  }
  // 이 계정의 다른 문장에는 없고 다른 계정에서 주로 쓰이는 낱말이 있는가
  const mine = c.topicWords.get(s.topic) as Map<string, number>;
  let odd: { word: string; share: number } | null = null;
  let unseen = 0;
  for (const w of s.words) {
    const here = (mine.get(w) ?? 1) - 1;
    const total = (c.word.get(w) ?? 1) - 1;
    if (here === 0) unseen += 1;
    if (total >= 8 && (!odd || (here + 0.2) / (total + 1) < odd.share)) odd = { word: w, share: (here + 0.2) / (total + 1) };
  }
  if (odd && odd.share < 0.04 && (c.topicTotal.get(s.topic) ?? 0) >= 10) {
    miss *= 1 - 0.3;
    reasons.push({ key: 'account', label: '계정과 어울리지 않는 말', value: `${s.topic}의 '${odd.word}'`, normal: `이 말의 ${pct(100 * (1 - odd.share), 0)}가 다른 계정에서 쓰임`, size: 0.3 });
  } else if (reasons.length && s.words.length && unseen / s.words.length >= 0.5) {
    miss *= 1 - 0.22;
    reasons.push({ key: 'unseen', label: `${s.topic} 계정에서 처음 보는 말`, value: `낱말 ${s.words.length}개 가운데 ${unseen}개`, normal: `이 계정의 문장 ${int(c.topicTotal.get(s.topic) ?? 0)}종에 나온 말`, size: 0.22 });
  }
  const only = reasons.every((r) => ['rule', 'unseen', 'account'].includes(r.key));
  return { doubt: only ? Math.min(1 - miss, 0.45) : 1 - miss, reasons, cue: reasons.length ? reasons.reduce((a, b) => (b.size > a.size ? b : a)).key : '' };
}

const KIND: Record<string, string> = { journal_entries: '전표 적요', card_transactions: '카드 정산 메모', payments: '지급 메모' };

function finding(l: Line, r: Reading, score: number, c: Corpus, nameOf: ReturnType<typeof employeeNames>): AiFinding {
  const who = nameOf(l.entity_code, l.who);
  const top = r.reasons.reduce((a, b) => (b.size > a.size ? b : a));
  const reasons = r.reasons.length > 1 ? r.reasons : [...r.reasons, { key: 'topic', label: '처리한 계정', value: l.topic, normal: `이 계정의 문장 ${int(c.topicTotal.get(l.topic) ?? 0)}종과 비교`, size: 0.1 }];
  const short = l.text.length > 40 ? `${l.text.slice(0, 40)}…` : l.text;
  const facts: Fact[] = [
    { label: KIND[l.table], value: l.text, flag: true },
    { label: l.table === 'card_transactions' ? '사용 목적' : '계정', value: l.topic, flag: r.reasons.some((x) => x.key === 'account' || x.key === 'family' || x.key === 'leisure') },
    { label: '금액', value: l.amount, format: 'krw' },
    { label: '날짜', value: l.at, format: 'date' },
    { label: l.table === 'card_transactions' ? '사용자' : '작성자', value: who },
    ...(l.party ? [{ label: l.table === 'payments' ? '거래처' : '가맹점', value: l.party }] : []),
    { label: '찾은 단서', value: r.reasons.map((x) => x.value).join(', ') },
  ];
  return {
    entity_code: l.entity_code, ref_type: l.table, ref_id: l.id, event_date: l.at, score,
    title: `${l.topic} ${l.table === 'journal_entries' ? '적요' : '메모'}에 ${josa(top.label, '이', '가')} 있음`,
    summary: `${dateKo(l.at)} ${josa(won(l.amount), '을', '를')} ${josa(l.topic, '으로', '로')} 처리한 건의 ${KIND[l.table]}에 ${josa(`"${short}"`, '이라고', '라고')} 적혀 있습니다. ${r.reasons.filter((x) => x.size >= 0.3).slice(0, 2).map((x) => x.label).join(', ') || top.label} 때문에 업무에 쓴 돈인지 확인이 필요합니다.`,
    party: l.party ?? who, amount: l.amount, facts, factors: toFactors(reasons), pattern: `topic:${l.topic}|${top.key}`,
  };
}
