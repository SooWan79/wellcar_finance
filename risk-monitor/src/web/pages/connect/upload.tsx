// 파일 올리기. 요청 하나의 크기에 한도가 있어 큰 파일은 여러 번에 나눠 보낸다.
import { useState } from 'react';
import type { ConnectorView } from '../../../core/api/contract.ts';
import { dec, int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { messageOf } from '../../lib/store.ts';
import { Btn, FileDrop, Icon, Notice, Progress } from '../../ui/index.ts';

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

export function useUpload(target: { entity_code: string; name: string }): { files: File[]; add: (f: File[]) => void; drop: (name: string) => void; error: string | null; done: number | null; send: () => Promise<ConnectorView | null> } {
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
      let last: ConnectorView | null = null;
      for (const [i, part] of parts.entries()) {
        const body = { ...target, files: await Promise.all(part.map(async (f) => ({ name: f.name, data: await read(f) }))) };
        last = await api.post<ConnectorView>('/api/connectors/upload', body);
        setDone((i + 1) / parts.length);
      }
      setFiles([]);
      return last;
    } catch (e) { setError(messageOf(e)); return null; } finally { setDone(null); }
  };
  return { files, add, drop: (name) => setFiles((l) => l.filter((f) => f.name !== name)), error, done, send };
}

export function UploadBox({ u }: { u: ReturnType<typeof useUpload> }) {
  const total = u.files.reduce((n, f) => n + f.size, 0);
  const parts = batches(u.files).length;
  return (
    <div className="stack-s">
      <FileDrop multiple accept=".csv,.tsv,.txt,.xlsx" disabled={u.done != null} onFiles={u.add}><strong>CSV나 엑셀 파일을 끌어다 놓거나 눌러서 고르세요</strong><span>첫 줄에 열 이름이 있어야 합니다. 엑셀은 시트마다 표 하나로 읽습니다.</span></FileDrop>
      {u.error && <Notice tone="bad">{u.error}</Notice>}
      {u.files.length > 0 && <ul className="cn-files">{u.files.map((f) => <li key={f.name}><Icon name="table" size={16} /><span className="clip">{f.name}</span><small className="num">{sizeText(f.size)}</small><Btn size="sm" kind="quiet" icon="close" aria-label={`${f.name} 빼기`} disabled={u.done != null} onClick={() => u.drop(f.name)} /></li>)}</ul>}
      {u.files.length > 1 && <p className="hint">파일 {int(u.files.length)}개, 모두 {sizeText(total)}입니다.{parts > 1 && ` 한 번에 보낼 수 있는 크기를 넘어 ${int(parts)}번에 나눠 올립니다.`}</p>}
      {u.done != null && <Progress label="올리는 중" value={parts > 1 ? u.done : undefined} />}
    </div>
  );
}
