// 파일 올리기. 요청 하나의 크기에 한도가 있어 큰 파일은 여러 번에 나눠 보낸다.
import { useState } from 'react';
import type { ConnectorDetail, ConnectorView, FreshSheet, SourceFile, TableMapping } from '../../../core/api/contract.ts';
import { joinSheets } from '../../../core/connect/heads.ts';
import { dateTimeKo, dec, int, josa } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { go } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { messageOf, refreshAll, toast, useAction } from '../../lib/store.ts';
import { Btn, Dialog, Field, FileDrop, Icon, Notice, Progress, Select, Sheet, ask } from '../../ui/index.ts';
import { kinText, quoted, targetOf } from './data.ts';

const MB = 1024 * 1024;
/** 파일 하나의 한도와, base64로 부풀어도 60MB를 넘지 않는 한 번의 양 */
const ONE = 20 * MB;
const BATCH = 40 * MB;
const TYPES = ['csv', 'tsv', 'txt', 'xlsx'];

const read = (f: File): Promise<string> => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, '')); r.onerror = () => no(new Error(`${f.name} 파일을 읽지 못했습니다. 다른 프로그램에서 열려 있지 않은지 확인해 주세요.`)); r.readAsDataURL(f); });
function batches(files: File[]): File[][] {
  const out: File[][] = [];
  let size = 0;
  for (const f of files) { if (!out.length || size + f.size > BATCH || out.at(-1)!.length >= 20) { out.push([]); size = 0; } out.at(-1)!.push(f); size += f.size; }
  return out;
}
const sizeText = (n: number): string => (n >= MB ? `${dec(n / MB)}MB` : `${int(Math.max(1, n / 1024))}KB`);

type Uploaded = ConnectorView & { fresh: FreshSheet[]; hidden: string[] };

export function useUpload(target: { entity_code: string; name: string }): { files: File[]; add: (f: File[]) => void; drop: (name: string) => void; error: string | null; done: number | null; send: () => Promise<Uploaded | null> } {
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const add = (list: File[]) => {
    const bad = list.find((f) => !TYPES.includes(f.name.split('.').pop()!.toLowerCase()));
    const big = list.find((f) => f.size > ONE);
    setError(bad ? `${bad.name}: CSV, TSV, TXT, XLSX 파일만 올릴 수 있습니다. 옛 엑셀 파일은 xlsx로 저장해 주세요.` : big ? `${big.name}: 파일 하나는 20MB까지 올릴 수 있습니다. 기간을 나눠 저장해 주세요.` : null);
    const good = list.filter((f) => f !== bad && f.size <= ONE && TYPES.includes(f.name.split('.').pop()!.toLowerCase()));
    setFiles((old) => [...old.filter((o) => !good.some((g) => g.name === o.name)), ...good]);
  };
  const send = async () => {
    setError(null); setDone(0);
    try {
      const parts = batches(files);
      let last: Uploaded | null = null;
      const fresh = new Map<string, FreshSheet>();
      const hidden: string[] = [];
      for (const [i, part] of parts.entries()) {
        const body = { ...target, files: await Promise.all(part.map(async (f) => ({ name: f.name, data: await read(f) }))) };
        last = await api.post<Uploaded>('/api/connectors/upload', body);
        for (const x of last.fresh) fresh.set(x.table, x);
        hidden.push(...last.hidden);
        setDone((i + 1) / parts.length);
      }
      setFiles([]);
      if (hidden.length) toast(`숨긴 시트 ${int(hidden.length)}개는 읽지 않았습니다(${hidden.slice(0, 3).join(', ')}${hidden.length > 3 ? ' 등' : ''}). 필요하면 엑셀에서 숨기기를 풀고 다시 올려 주세요.`);
      return last && { ...(last as Uploaded), fresh: [...fresh.values()] };
    } catch (e) { setError(messageOf(e)); return null; } finally { setDone(null); }
  };
  return { files, add, drop: (name) => setFiles((l) => l.filter((f) => f.name !== name)), error, done, send };
}

type Use = 'swap' | 'add' | 'none';
/** 고른 대로 매핑을 고친다. 같은 자리에 바꿀 시트가 여럿이면 첫 시트로 바꾸고 나머지는 이어 읽는다 */
function place(mappings: TableMapping[], fresh: FreshSheet[], use: Record<string, Use>): TableMapping[] {
  return mappings.map((m) => [m.source, ...(m.lookups ?? []).map((l) => l.source)].reduce((to, source) => {
    const of = (u: Use) => fresh.filter((f) => use[f.table] === u && f.same.some((s) => s.target === m.target && s.source === source)).map((f) => f.table);
    const [swap, add] = [of('swap'), of('add')];
    return joinSheets(to, source, [...swap, ...add], swap.length > 0);
  }, m));
}

/** 올린 시트가 아직 어느 표에도 쓰이지 않을 때, 어디에 쓸지 묻는다 */
export function FreshDialog({ d, fresh, onClose }: { d: ConnectorDetail; fresh: FreshSheet[]; onClose: () => void }) {
  const known = fresh.filter((f) => f.same.length);
  const strange = fresh.filter((f) => !f.same.length);
  // 같은 자료인데 열이 모자란 파일과 이름이 다른 회사인 시트는 열 맞추기에서 할 일이 없다
  const other = strange.filter((f) => !f.like && !f.away);
  const [use, setUse] = useState<Record<string, Use>>(() => Object.fromEntries(known.map((f) => [f.table, 'add'])));
  const map = () => { onClose(); go('connect', { view: 'map' }, d.connector.id); };
  const label = (target: string) => targetOf({ target } as TableMapping).label;
  // 이름이 같은 앞 파일을 지우지 않은 까닭
  const apart = (f: FreshSheet) => (f.apart ? ` 앞서 올린 ${josa(f.apart.file, '은', '는')} ${f.apart.was}, 이 파일은 ${f.apart.now}의 자료라 지우지 않고 함께 두었습니다.` : '');
  const [save, busy] = useAction(async () => {
    const none = known.filter((f) => use[f.table] === 'none').map((f) => f.table);
    if (none.length) await api.post(`/api/connectors/${d.connector.id}/unused`, { sheets: none, off: true });
    const next = place(d.mappings, known, use);
    if (JSON.stringify(next) !== JSON.stringify(d.mappings)) {
      await api.put(`/api/connectors/${d.connector.id}/mappings`, { mappings: next });
      refreshAll();
      toast('올린 시트를 받을 곳을 정했습니다. 수집하면 새 자료가 들어옵니다.');
    }
    if (other.length) map(); else onClose();
  });
  const fresher = () => { onClose(); go('connect', { new: 1, entity: d.connector.entity_code, kind: 'file' }); };
  return (
    <Dialog open onClose={onClose} busy={busy} title="올린 시트를 어디에 쓸까요?" sub="파일은 올렸지만, 정하기 전에는 수집해도 이 시트를 읽지 않습니다."
      foot={<><Btn onClick={onClose} disabled={busy}>나중에 정하기</Btn>{known.length ? <Btn kind="primary" busy={busy} onClick={() => void save()}>{other.length ? '정하고 열 맞추기로 가기' : '이대로 정하기'}</Btn> : other.length ? <Btn kind="primary" onClick={map}>열 맞추기로 가기</Btn> : strange.some((f) => f.like) ? <Btn kind="primary" onClick={fresher}>새 연결 만들기</Btn> : null}</>}>
      <ul className="cn-fresh">
        {known.map((f) => <li key={f.table}><Field label={`${f.table} (${int(f.rows)}행)`} hint={`지금 ${f.same.map((s) => label(s.target)).join(', ')}에 받는 ${kinText(f)}${apart(f)}`}><Select value={use[f.table]} onPick={(v) => setUse({ ...use, [f.table]: v as Use })} options={[{ value: 'add', label: '이어 붙이기. 지금 받는 자료와 함께 받습니다' }, { value: 'swap', label: '바꾸기. 앞으로는 이 시트만 받습니다' }, { value: 'none', label: '쓰지 않기' }]} /></Field></li>)}
        {strange.map((f) => <li key={f.table}><strong className="cn-strong">{f.table} ({int(f.rows)}행)</strong><p className="hint">{f.away ? '이름을 보면 다른 회사의 시트라 읽지 않습니다. 이 법인의 자료면 열 맞추기에서 넣을 곳을 정해 주세요.' : f.like ? `지금 ${label(f.like.target)}에 받는 ${kinText(f)}` : '지금 받는 표와 열 이름이 달라 열 맞추기에서 넣을 곳을 정해야 합니다.'}{apart(f)}</p></li>)}
      </ul>
    </Dialog>
  );
}

/** 파일 연결에 올려 둔 파일과 그 쓰임. 달마다 올리면 쌓이므로 여기에서 지운다 */
export function FileList({ d, edit }: { d: ConnectorDetail; edit: boolean }) {
  const { session } = useSession();
  const files = d.files ?? [];
  const labels = (f: SourceFile) => f.used.map((t) => targetOf({ target: t } as TableMapping).label).join(', ');
  const [drop, busy] = useAction(async (f: SourceFile) => {
    if (!(await ask({ title: `${quoted(f.name, '을', '를')} 지울까요?`, text: f.used.length ? `다음 수집부터 ${labels(f)}에서 이 파일의 자료가 빠집니다. 그 거래로 만든 알림 가운데 아무도 처리하지 않은 것은 닫힙니다.` : '어느 표에도 받지 않는 파일이라 지워도 받은 자료는 그대로입니다.', ok: '파일 지우기', danger: true }))) return;
    await api.del(`/api/connectors/${d.connector.id}/files?name=${encodeURIComponent(f.name)}`);
    refreshAll();
    toast('파일을 지웠습니다.');
  });
  return (
    <Sheet title={`올린 파일 ${int(files.length)}개`}>
      <ul className="cn-unused cn-kept">{files.map((f) => <li key={f.name}><span><strong className="cn-strong">{f.name}</strong><small className="cn-under">{f.used.length ? `${labels(f)}에 받음` : '받지 않음'}, {sizeText(f.size)}, {dateTimeKo(f.uploaded_at, session.today)}에 올림</small></span>{edit && files.length > 1 && <Btn size="sm" kind="quiet" icon="trash" aria-label={`${f.name} 지우기`} disabled={busy} onClick={() => void drop(f)} />}</li>)}</ul>
    </Sheet>
  );
}

export function UploadBox({ u }: { u: ReturnType<typeof useUpload> }) {
  const total = u.files.reduce((n, f) => n + f.size, 0);
  const parts = batches(u.files).length;
  return (
    <div className="stack-s">
      <FileDrop multiple accept=".csv,.tsv,.txt,.xlsx" disabled={u.done != null} onFiles={u.add}><strong>CSV나 엑셀 파일을 끌어다 놓거나 눌러서 고르세요</strong><span>열 이름이 적힌 줄이 있어야 합니다. 그 위에 있는 제목은 건너뜁니다. 엑셀은 시트마다 표 하나로 읽습니다.</span></FileDrop>
      {u.error && <Notice tone="bad">{u.error}</Notice>}
      {u.files.length > 0 && <ul className="cn-files">{u.files.map((f) => <li key={f.name}><Icon name="table" size={16} /><span className="clip">{f.name}</span><small className="num">{sizeText(f.size)}</small><Btn size="sm" kind="quiet" icon="close" aria-label={`${f.name} 빼기`} disabled={u.done != null} onClick={() => u.drop(f.name)} /></li>)}</ul>}
      {u.files.length > 1 && <p className="hint">파일 {int(u.files.length)}개, 모두 {sizeText(total)}입니다.{parts > 1 && ` 한 번에 보낼 수 있는 크기를 넘어 ${int(parts)}번에 나눠 올립니다.`}</p>}
      {u.done != null && <Progress label="올리는 중" value={parts > 1 ? u.done : undefined} />}
    </div>
  );
}
