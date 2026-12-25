// 올린 문서를 읽어 항목으로 바꾼다. 모델이 있으면 모델이, 없으면 글자 인식과 해석기가 읽는다.
// 읽을 방법이 없으면 빈 항목으로 돌려주어 사람이 직접 채울 수 있게 한다.
import type { DocDetail, DocKind, DocSample } from '../api/contract.ts';
import { ApiError } from '../context.ts';
import type { AppContext } from '../context.ts';
import { josa } from '../format.ts';
import { LlmError } from '../llm/types.ts';
import type { LlmFile, LlmProvider } from '../llm/types.ts';
import { activeLlm, llmSetting, withLlm } from '../llm/use.ts';
import { decodeText } from '../connect/files.ts';
import type { Finding } from './compare.ts';
import { extractText } from './extract.ts';
import type { Extracted } from './extract.ts';
import { FILE, checkImage, isImage, sniff } from './files.ts';
import type { FileType } from './files.ts';
import { KINDS, kindLabel } from './kinds.ts';
import { readMail } from './mail.ts';
import { readByModel } from './model.ts';
import { paperOf, paperText } from './paper.ts';
import { csvText, htmlText, xlsxText } from './plaintext.ts';
import { readTaxXml, xmlText } from './taxxml.ts';

export interface Upload { name: string; type: FileType; data: Uint8Array; kind: DocKind | null; sample: DocSample | null }
export interface Reading extends Extracted {
  engine: DocDetail['engine']; engine_label: string; raw_text: string | null;
  /** 읽으면서 사용자가 알아야 할 것 */
  notes: Finding[];
}

const MAX_PAGES = 10;
/** 스캔본은 앞의 세 쪽만 읽는다. 금액과 상대는 첫 쪽에 있고, 쪽마다 몇 초씩 걸린다 */
const SCAN_PAGES = 3;
const MAX_RAW = 20_000;
const FILL_IN = '문서 종류를 고르고 항목을 직접 적으면 원장과 견줄 수 있습니다.';

type Stage = (text: string) => void;
const say = (text: string, level: Finding['level'] = 1): Finding => ({ level, text });
const blank = (kind: DocKind | null, note: string, raw: string | null = null): Reading => ({ kind: kind ?? 'unknown', values: {}, confidence: {}, alts: {}, lines: [], engine: 'text', engine_label: '자동으로 읽지 못해 직접 적습니다', raw_text: raw, notes: [say(note)] });
const count = (x: Extracted): number => Object.keys(x.values).filter((k) => k !== 'currency').length;

/** 문서 내용을 모델에 보내도 되는지. '조회 결과를 보내지 않음'으로 해 두었으면 문서도 보내지 않는다 */
const modelFor = (ctx: AppContext): LlmProvider | null => (llmSetting(ctx).sendRows ? activeLlm(ctx) : null);

/** 모델이 읽다가 실패하면 까닭을 적고 내장 엔진으로 넘긴다. 거절이나 너무 큰 파일도 문서를 못 올릴 까닭은 아니다 */
async function modelFirst(ctx: AppContext, ok: boolean, use: (llm: LlmProvider) => Promise<Extracted>, raw: string | null, builtin: () => Promise<Reading>): Promise<Reading> {
  if (!ok) return builtin();
  const instead = async (note: string | null): Promise<Reading> => { const r = await builtin(); return note ? { ...r, notes: [say(note), ...r.notes] } : r; };
  try {
    return await withLlm(ctx, async (llm): Promise<Reading> => ({ ...(await use(llm)), engine: 'claude', engine_label: `${josa(llm.label, '이', '가')} 읽었습니다`, raw_text: raw, notes: [] }), instead);
  } catch (e) {
    if (e instanceof LlmError && e.code !== 'cancelled') return instead(e.message);
    throw e;
  }
}

function fromText(text: string, kind: DocKind | null, engine: 'text' | 'ocr', label: string, confidence?: number): Reading {
  const x = extractText(text, kind, confidence);
  const note = x.kind === 'unknown' ? [say(`어떤 문서인지 알아보지 못했습니다. ${FILL_IN}`)] : count(x) ? [] : [say(`${kindLabel(x.kind)}에서 항목을 찾지 못했습니다. 원본을 보고 항목을 직접 적어 주세요.`)];
  return { ...x, engine, engine_label: label, raw_text: text.slice(0, MAX_RAW), notes: note };
}

const readText = (ctx: AppContext, text: string, kind: DocKind | null, what: string): Promise<Reading> =>
  modelFirst(ctx, !!modelFor(ctx), (llm) => readByModel(llm, { text, kind }), text.slice(0, MAX_RAW), async () => fromText(text, kind, 'text', `${what}에 든 글자를 읽었습니다`));

async function readImages(ctx: AppContext, u: Upload, pages: LlmFile[], stage: Stage): Promise<Reading> {
  const llm = modelFor(ctx);
  const what = u.type === 'pdf' ? '스캔한 PDF에서 글자를 읽고 있습니다.' : '사진에서 글자를 읽고 있습니다.';
  if (llm?.images || ctx.ocr) stage(what);
  // 줄이지 못하면 원본으로 읽는다
  const fit = await Promise.all(pages.map((p) => ctx.fitImage?.(p.data, p.mime).catch(() => p) ?? p));
  return modelFirst(ctx, !!llm?.images, (m) => readByModel(m, { files: fit, kind: u.kind }), null, async () => {
    if (ctx.ocr) {
      try {
        if (ctx.ocr.cold?.()) stage('글자를 읽는 도구를 받고 있습니다. 처음 한 번만 걸립니다.');
        const read: { text: string; confidence: number }[] = [];
        for (const p of fit) { read.push(await ctx.ocr.read(p.data, p.mime)); stage(what); }
        const sure = Math.round(read.reduce((t, r) => t + r.confidence, 0) / read.length);
        const r = fromText(read.map((x) => x.text).join('\n'), u.kind, 'ocr', `${josa(ctx.ocr.label, '으로', '로')} 읽었습니다`, sure);
        return sure < 60 && r.kind !== 'unknown' ? { ...r, notes: [say('사진이 흐리거나 기울어 글자를 잘못 읽었을 수 있습니다. 읽은 값을 원본과 견줘 주세요.'), ...r.notes] } : r;
      } catch (e) {
        console.error('글자 인식 오류', e);
        if (!u.sample) return blank(u.kind, `${e instanceof ApiError ? e.message : '사진에서 글자를 읽지 못했습니다. 밝은 곳에서 반듯하게 다시 찍어 올리거나, 아래에서 직접 적어 주세요.'} ${FILL_IN}`);
      }
    }
    if (u.sample) return fromSample(u.sample);
    return blank(u.kind, `지금은 사진을 읽어 줄 도구가 연결돼 있지 않습니다. 글자가 든 PDF, 엑셀, 전자세금계산서 XML은 바로 읽을 수 있습니다. ${FILL_IN}`);
  });
}

/** 데모 문서에 우리가 적어 둔 값. 그림을 읽을 도구가 없을 때만 쓴다 */
export function fromSample(s: DocSample): Reading {
  const values: Extracted['values'] = {};
  for (const f of [...KINDS[s.kind].fields.map((x) => x.key), 'currency']) { const v = s.data[f]; if (v != null && v !== '' && !Array.isArray(v)) values[f] = v; }
  values.currency ??= 'KRW';
  return {
    kind: s.kind, values, alts: {}, confidence: Object.fromEntries(Object.keys(values).map((k) => [k, 100])), lines: Array.isArray(s.data.lines) ? s.data.lines : [],
    engine: 'sample', engine_label: '데모 문서라서 미리 읽어 둔 값을 썼습니다', raw_text: paperText(paperOf(s)), notes: [],
  };
}

async function readPdf(ctx: AppContext, u: Upload, stage: Stage): Promise<Reading> {
  const llm = modelFor(ctx);
  if (!ctx.pdf) {
    if (llm?.pdf) { stage('PDF를 읽고 있습니다.'); return modelFirst(ctx, true, (m) => readByModel(m, { files: [{ mime: FILE.pdf.mime, data: u.data }], kind: u.kind }), null, async () => blank(u.kind, `PDF를 읽지 못했습니다. ${FILL_IN}`)); }
    return blank(u.kind, `지금은 PDF를 읽어 줄 도구가 연결돼 있지 않습니다. ${FILL_IN}`);
  }
  stage('PDF를 열고 있습니다.');
  const text = (await ctx.pdf.text(u.data, MAX_PAGES)).join('\n');
  if (text.replace(/\s/g, '').length >= 40) return readText(ctx, text, u.kind, 'PDF');
  if (!llm?.images && !ctx.ocr) return blank(u.kind, `스캔한 PDF라 글자가 들어 있지 않고, 그림에서 글자를 읽어 줄 도구가 연결돼 있지 않습니다. ${FILL_IN}`);
  const pages = await ctx.pdf.images(u.data, SCAN_PAGES);
  const r = await readImages(ctx, u, pages, stage);
  return pages.length < SCAN_PAGES ? r : { ...r, notes: [...r.notes, say(`스캔한 PDF는 앞의 ${SCAN_PAGES}쪽까지만 읽습니다. 뒤쪽에 다른 문서가 있으면 나눠서 올려 주세요.`, 0)] };
}

async function readEmail(ctx: AppContext, u: Upload, stage: Stage): Promise<Reading> {
  stage('메일을 열고 있습니다.');
  const m = readMail(u.data);
  const head = [m.from && `보낸 사람: ${m.from}`, m.subject && `제목: ${m.subject}`, m.date && `보낸 날: ${m.date}`].filter(Boolean).join('\n');
  const files = m.files.flatMap((f) => { try { const type = sniff(f.data, f.name); return type === 'eml' ? [] : [{ ...f, type }]; } catch { return []; } });
  if (files.length) {
    const f = files[0];
    stage(`첨부 파일 ${josa(f.name, '을', '를')} 읽고 있습니다.`);
    try {
      const r = await readDocument(ctx, { ...u, name: f.name, type: f.type, data: f.data }, stage);
      const note = `메일에 붙은 ${josa(f.name, '을', '를')} 읽었습니다.${files.length > 1 ? ` 다른 첨부 ${files.length - 1}개는 읽지 않았으니 필요하면 따로 올려 주세요.` : ''}`;
      if (count(r)) return { ...r, raw_text: `${head}\n\n${m.text.slice(0, 5000)}\n\n[첨부: ${f.name}]\n${r.raw_text ?? ''}`.slice(0, MAX_RAW), notes: [say(note, 0), ...r.notes] };
    } catch (e) { if (!(e instanceof ApiError)) throw e; }
  }
  if (!m.text.trim()) return blank(u.kind, `메일에 읽을 만한 본문이나 첨부가 없습니다. 증빙 파일을 메일에서 꺼내 따로 올려 주세요.`, head);
  // 보낸 날은 문서의 날짜가 아니므로 해석기에 넘기지 않는다
  const r = await readText(ctx, m.text, u.kind, '메일 본문');
  return { ...r, raw_text: `${head}\n\n${m.text}`.slice(0, MAX_RAW) };
}

export async function readDocument(ctx: AppContext, u: Upload, stage: Stage): Promise<Reading> {
  if (isImage(u.type)) { checkImage(u.type, u.data); return readImages(ctx, u, [{ mime: FILE[u.type].mime, data: u.data }], stage); }
  switch (u.type) {
    case 'pdf': return readPdf(ctx, u, stage);
    case 'eml': return readEmail(ctx, u, stage);
    case 'xml': {
      stage('전자세금계산서 파일을 읽고 있습니다.');
      const text = xmlText(u.data);
      const x = readTaxXml(text);
      if (x) return { ...x, engine: 'text', engine_label: '전자세금계산서 파일의 값을 그대로 읽었습니다', raw_text: htmlText(text).slice(0, MAX_RAW), notes: [] };
      return readText(ctx, htmlText(text), u.kind, 'XML 파일');
    }
    case 'xlsx': stage('엑셀을 읽고 있습니다.'); return readText(ctx, await xlsxText(u.data), u.kind, '엑셀');
    case 'csv': stage('CSV를 읽고 있습니다.'); return readText(ctx, csvText(u.data), u.kind, 'CSV');
    case 'html': stage('HTML 문서를 읽고 있습니다.'); return readText(ctx, htmlText(decodeText(u.data)), u.kind, 'HTML 문서');
    default: stage('글자 파일을 읽고 있습니다.'); return readText(ctx, decodeText(u.data), u.kind, '글자 파일');
  }
}
