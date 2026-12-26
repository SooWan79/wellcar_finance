// 올리고 읽는 일. 화면을 옮겨도 이어지도록 화면 밖에 둔다. 서버는 화면이 닫혀도 끝까지 읽는다.
import type { DocDetail, DocEvent, DocKind, DocSample } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { currentRoute, go } from '../../lib/router.ts';
import { messageOf, onStartOver, refreshAll, store, toast } from '../../lib/store.ts';
import { paperBlob } from './paper.ts';
import { headline, plainHeadline } from './text.ts';

export interface Job {
  name: string;
  /** 여러 개를 올릴 때 몇 번째인지 */
  at: number; of: number;
  /** 올리는 그림. 사진이 아닌 파일은 null */
  picture: string | null;
  stages: string[];
  error: string | null;
  /** 기다리지 않고 목록을 볼 때 */
  hidden: boolean;
}
export const job = store<Job | null>(null);
/** 방금 올린 문서. 상세로 넘어갈 때 그림과 결과를 다시 받지 않게 한다 */
export const fresh = new Map<string, DocDetail>();
export const pictures = new Map<string, string>();
/** 사람이 바뀌거나 처음 상태로 되돌리면 앞 사람이 올린 것을 이어 보이지 않는다. 서버는 끝까지 읽어 둔다 */
let ac = new AbortController();
onStartOver(() => { ac.abort(); ac = new AbortController(); fresh.clear(); pictures.clear(); });

interface Source { name: string; blob: () => Promise<Blob>; sampleId?: string; kind?: DocKind; entity?: string }
const LIMIT = 20 * 1024 * 1024;
/** 너무 빨리 끝나면 화면이 번쩍이기만 해 무엇을 했는지 알 수 없다 */
const LEAST_MS = 1000;

const base64 = (b: Blob): Promise<string> => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] ?? '');
  r.onerror = () => no(new Error('파일을 읽지 못했습니다. 파일이 지워졌거나 잠겨 있는지 확인해 주세요.'));
  r.readAsDataURL(b);
});
const patch = (p: Partial<Job>): void => { const j = job.get(); if (j) job.set({ ...j, ...p }); };
const say = (text: string): void => { const j = job.get(); if (j) job.set({ ...j, stages: [...j.stages, text] }); };

async function one(s: Source, at: number, of: number, signal: AbortSignal): Promise<DocDetail> {
  const began = Date.now();
  job.set({ name: s.name, at, of, picture: null, stages: [s.sampleId ? '데모 문서를 사진으로 만들고 있습니다.' : '파일을 올리고 있습니다.'], error: null, hidden: job.get()?.hidden ?? false });
  const blob = await s.blob();
  if (blob.size > LIMIT) throw new Error('파일이 20MB보다 큽니다. 사진 크기를 줄이거나 쪽을 나눠 올려 주세요.');
  const picture = /^image\/(png|jpe?g|webp|gif)$/.test(blob.type) ? URL.createObjectURL(blob) : null;
  patch({ picture });
  let doc: DocDetail | null = null;
  try {
    await api.stream<DocEvent>('/api/docs', { name: s.name, mime: blob.type, data: await base64(blob), sampleId: s.sampleId, kind: s.kind, entity_code: s.entity }, (e) => {
      if (e.t === 'stage') say(e.text);
      if (e.t === 'done') doc = e.doc;
      if (e.t === 'error') throw new Error(e.message);
    }, signal);
    if (!doc) throw new Error('읽는 도중 연결이 끊겼습니다. 잠시 뒤 목록에 올라와 있는지 확인하고, 없으면 다시 올려 주세요.');
  } catch (e) { if (picture) URL.revokeObjectURL(picture); patch({ picture: null }); throw e; }
  const d = doc as DocDetail;
  if (picture) pictures.set(d.id, picture);
  fresh.set(d.id, d);
  await new Promise((r) => setTimeout(r, Math.max(0, LEAST_MS - (Date.now() - began))));
  return d;
}

const here = (): boolean => ['docs', 'doc'].includes(currentRoute().page) && !job.get()?.hidden;

async function run(list: Source[]): Promise<void> {
  if (job.get() && !job.get()!.error) { toast('앞에 올린 문서를 아직 읽고 있습니다. 끝나면 다시 올려 주세요.', 'info'); return; }
  job.set(null);
  const done: DocDetail[] = [];
  const failed: string[] = [];
  const { signal } = ac;
  for (const [i, s] of list.entries()) {
    const d = await one(s, i + 1, list.length, signal).catch((e: unknown) => messageOf(e));
    if (signal.aborted) return;
    if (typeof d !== 'string') done.push(d);
    else if (list.length > 1) failed.push(`${s.name}: ${d}`);
    else { if (here()) patch({ error: d }); else { toast(`${s.name}: ${d}`, 'bad'); job.set(null); } return; }
  }
  const stay = here();
  job.set(null);
  refreshAll();
  for (const f of failed) toast(f, 'bad');
  if (!done.length) return;
  if (done.length === 1) {
    const d = done[0];
    if (stay) go('doc', {}, d.id);
    else toast(`${d.name} 파일을 읽었습니다. ${plainHeadline(headline(d))}.`, 'ok', { label: '결과 보기', run: () => go('doc', {}, d.id) });
    return;
  }
  const off = done.filter((d) => d.status !== '일치' && d.status !== '확인 완료').length;
  toast(off ? `증빙 ${int(done.length)}건을 읽었습니다. ${off === done.length ? '모두' : `그중 ${int(off)}건은`} 확인이 필요합니다.` : `증빙 ${int(done.length)}건을 읽었고 모두 원장과 맞습니다.`);
  if (stay && currentRoute().page === 'doc') go('docs');
}


export const uploadFiles = (files: File[], o: { kind?: DocKind; entity?: string } = {}): void => { void run(files.map((f) => ({ name: f.name, blob: async () => f, ...o }))); };
export const uploadSample = (s: DocSample): void => { void run([{ name: `${s.title}.jpg`, blob: () => paperBlob(s), sampleId: s.id }]); };
