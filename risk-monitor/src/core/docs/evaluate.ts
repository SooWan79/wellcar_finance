// 읽은 항목 하나를 원장과 대사한 결과로 바꾼다. 처음 올릴 때, 사람이 고친 뒤, 데모 자료를 만들 때 모두 이 길을 지난다.
import type { DocCompare, DocCandidate, DocKind, DocLine, DocStatus } from '../api/contract.ts';
import { dateKo, int, josa } from '../format.ts';
import { descendants } from '../scope.ts';
import { userNames } from '../services/users.ts';
import { compareRows, docFindings, ledgerFindings, mismatchCount, summaryOf } from './compare.ts';
import type { CompareEnv, Finding } from './compare.ts';
import type { FieldValue } from './extract.ts';
import { DATE_KEY, PARTY_KEY, TOTAL_KEY, kindLabel } from './kinds.ts';
import { docKrw, findMatches, findRef, scoreOf } from './match.ts';
import type { DocValues, Ledger } from './match.ts';
import { nameKey, plain } from './values.ts';

export interface DocState {
  kind: DocKind;
  values: Record<string, FieldValue>;
  alts: Record<string, string[]>;
  confidence: Record<string, number>;
  lines: DocLine[];
}
export interface MatchResult { ref_type: string; ref_id: string; entity_code: string; title: string; score: number; rows: DocCompare[]; summary: string }
export interface Evaluation {
  /** 날짜를 원장에 맞춰 고른 뒤의 값 */
  values: DocState['values'];
  alts: DocState['alts'];
  status: Extract<DocStatus, '일치' | '불일치' | '확인 필요' | '원장 없음' | '실패'>;
  entity_code: string | null;
  match: MatchResult | null;
  candidates: DocCandidate[];
  findings: Finding[];
  mismatches: number;
  party: string | null;
  amount_krw: number | null;
  /** 문서나 원장의 거래일 */
  date: string | null;
  /** 원장과 이어지지 않아도 같은 영수증을 알아보는 열쇠 */
  twin: string | null;
}
export interface Target { ref_type: string; ref_id: string; entity_code: string }
export interface EvaluateOptions {
  /** 이 사람이 볼 수 있는 법인. 이 밖의 거래는 후보에도 나오지 않는다 */
  codes: string[];
  /** 올린 사람이 고른 법인 */
  home?: string | null;
  /** 사람이 고른 원장 건 */
  chosen?: Target | null;
  /** 겹친 증빙을 찾을 때 자기 자신과 나중에 올린 것을 뺀다. 아직 저장하지 않았으면 비운다 */
  id?: string | null;
  by: string;
}

const NONE: Partial<Record<DocKind, string>> = {
  receipt: '법인카드 사용 내역에서 같은 거래를 찾지 못했습니다. 개인 카드나 현금으로 냈거나, 카드사 자료가 아직 들어오지 않았을 수 있습니다.',
  tax_invoice: '매입 송장에서 같은 세금계산서를 찾지 못했습니다. 아직 전표를 올리지 않았는지 확인해 주세요.',
  invoice: '매입 송장에서 같은 인보이스를 찾지 못했습니다. 전표를 올리기 전이라면 발주와 거래처부터 확인해 주세요.',
  statement: '입고와 발주 기록에서 같은 거래를 찾지 못했습니다. 발주 없이 받은 물건인지 확인해 주세요.',
  contract: '계약 대장에서 같은 계약을 찾지 못했습니다. 계약을 등록했는지 확인해 주세요.',
  bankbook: '거래처 등록 정보에서 같은 계좌나 예금주를 찾지 못했습니다. 새 거래처이거나 계좌를 아직 등록하지 않았을 수 있습니다.',
  bl: '매출 전표에서 같은 선하증권 번호를 찾지 못했습니다. 번호를 전표에 적었는지 확인해 주세요.',
};

const docValues = (s: DocState): DocValues => ({ kind: s.kind, values: s.values, alts: s.alts, currency: typeof s.values.currency === 'string' ? s.values.currency : null });
const hasValues = (s: DocState): boolean => Object.entries(s.values).some(([k, v]) => k !== 'currency' && v != null);

export function evaluate(env: CompareEnv, s: DocState, o: EvaluateOptions): Evaluation {
  const d = docValues(s);
  const str = (key?: string): string | null => (key && s.values[key] != null ? String(s.values[key]) : null);
  const out: Evaluation = { values: s.values, alts: s.alts, status: '실패', entity_code: o.home ?? null, match: null, candidates: [], findings: [], mismatches: 0, party: str(PARTY_KEY[s.kind]), amount_krw: null, date: str(DATE_KEY[s.kind])?.slice(0, 10) ?? null, twin: null };
  if (s.kind === 'unknown' || !hasValues(s)) return out;

  const near = o.home ? descendants(env.tree, o.home).filter((c) => o.codes.includes(c)) : o.codes;
  const found = findMatches(env.mart, d, near, env.today);
  const picked = o.chosen ? findRef(env.mart, o.chosen.ref_type, o.chosen.ref_id, o.codes.filter((c) => c === o.chosen!.entity_code), env.today)[0] : undefined;
  const ledger: Ledger | null = picked ?? found.best;
  out.candidates = found.candidates;
  if (!ledger && o.home && !found.candidates.length) {
    out.candidates = findMatches(env.mart, d, o.codes.filter((c) => !near.includes(c)), env.today).candidates;
    if (out.candidates.length) out.findings.push({ level: 1, text: '고른 법인에는 없지만 다른 법인에 비슷한 거래가 있습니다. 어느 법인의 문서인지 확인해 주세요.' });
  }

  const lines = s.lines.map((l) => l.amount).filter((x): x is number => x != null);
  const lineTotal = lines.length ? Math.abs(lines.reduce((a, b) => a + b, 0)) : null;
  const day = String(ledger?.values.issue_date ?? ledger?.values.used_at ?? out.date ?? env.today).slice(0, 10);
  out.amount_krw = docKrw(env.mart, d, TOTAL_KEY[s.kind], ledger, day);
  if (s.kind === 'receipt' && out.party && out.date) out.twin = `${nameKey(out.party)}|${s.values.total ?? ''}|${str('used_at')}`;

  if (ledger) {
    const { rows, picked: dates } = compareRows(env, d, ledger, s.confidence);
    for (const [k, v] of Object.entries(dates)) {
      out.alts = { ...out.alts, [k]: [String(s.values[k]), ...(s.alts[k] ?? []).filter((x) => x !== v)] };
      out.values = { ...out.values, [k]: v };
      if (k === DATE_KEY[s.kind]) out.date = v.slice(0, 10);
    }
    const extra = [...ledgerFindings(env, d, ledger, rows), ...docFindings(env, { ...d, values: out.values }, ledger, lineTotal, o.codes)];
    out.entity_code = ledger.entity_code;
    // 상호를 못 읽은 문서도 목록에서 알아보게 이어진 거래의 이름으로 부른다
    out.party ??= (ledger.values[PARTY_KEY[s.kind]!] as string | null) ?? null;
    out.findings.push(...extra, ...reuse(env, s.kind, out, ledger, o));
    out.findings.sort((a, b) => b.level - a.level);
    out.match = { ref_type: ledger.ref_type, ref_id: ledger.ref_id, entity_code: ledger.entity_code, title: ledger.title, score: picked ? scoreOf(d, picked) : found.bestScore, rows, summary: summaryOf(ledger, rows, out.findings) };
    out.mismatches = mismatchCount(rows, out.findings);
    out.status = rows.some((r) => r.verdict === '불일치') ? '불일치' : out.mismatches ? '확인 필요' : '일치';
    out.amount_krw ??= ledger.amount_krw;
    return out;
  }

  out.entity_code ??= o.codes.length === 1 ? o.codes[0] : null;
  if (found.candidates.length) out.findings.push({ level: 1, text: found.candidates.length === 1 ? '비슷한 거래가 1건 있습니다. 이 거래가 맞는지 확인해 주세요.' : `비슷한 거래가 ${int(found.candidates.length)}건 있지만 어느 것인지 확실하지 않습니다. 맞는 것을 골라 주세요.` });
  else out.findings.push({ level: 2, text: NONE[s.kind]! });
  out.findings.push(...docFindings(env, d, null, lineTotal, o.codes), ...reuse(env, s.kind, out, null, o));
  out.findings.sort((a, b) => b.level - a.level);
  out.mismatches = out.findings.filter((f) => f.level >= 2 && f.text !== NONE[s.kind]).length;
  out.status = '원장 없음';
  return out;
}

/** 같은 증빙을 이미 다른 데 썼는지. 볼 수 없는 문서가 있다는 것을 알리지 않도록 같은 법인이나 자기가 올린 것만 본다. 취소 전표는 원래 영수증과 승인번호가 같아 금액의 부호가 같은 것끼리만 견준다 */
function reuse(env: CompareEnv, kind: DocKind, e: Evaluation, l: Ledger | null, o: EvaluateOptions): Finding[] {
  if (!['receipt', 'tax_invoice', 'invoice'].includes(kind)) return [];
  const no = kind === 'invoice' ? null : e.values.approval_no;
  const r = env.sys.get<{ name: string; uploaded_at: string; uploaded_by: string; same_ref: number }>(`SELECT name, uploaded_at, uploaded_by, (ref_type IS :rt AND ref_id IS :ref AND :ref IS NOT NULL) AS same_ref FROM docs
    WHERE kind = :kind AND (coalesce(json_extract(payload, '$.values.total'), 0) < 0) = :back AND (entity_code = :e OR (entity_code IS NULL AND uploaded_by = :by)) AND status <> '실패' AND id IS NOT :id AND (:id IS NULL OR rowid < (SELECT rowid FROM docs WHERE id = :id))
      AND ((:ref IS NOT NULL AND ref_type = :rt AND ref_id = :ref) OR (:no IS NOT NULL AND json_extract(payload, '$.plainNo') = :no) OR (:twin IS NOT NULL AND json_extract(payload, '$.twin') = :twin))
    ORDER BY same_ref DESC, uploaded_at LIMIT 1`, { kind, back: Number(e.values.total) < 0 ? 1 : 0, e: e.entity_code, by: o.by, id: o.id ?? null, rt: l?.ref_type ?? null, ref: l?.ref_id ?? null, no: no ? plain(no) : null, twin: e.twin });
  if (!r) return [];
  const who = userNames(env.sys).get(r.uploaded_by);
  const doc = `${dateKo(r.uploaded_at, env.today)}에 ${who ? `${who} 님이 ` : ''}올린 ${kindLabel(kind)}(${r.name})`;
  return [{ level: 2, text: r.same_ref ? `${doc}에서 이미 같은 거래를 증빙했습니다. 같은 증빙을 두 번 쓴 것인지 확인해 주세요.` : `${josa(doc, '과', '와')} ${no ? '승인번호가' : '내용이'} 같습니다. 같은 증빙을 두 번 쓴 것인지 확인해 주세요.` }];
}
export const plainNo = (s: DocState): string | null => (s.values.approval_no ? plain(s.values.approval_no) : null);
