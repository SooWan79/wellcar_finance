// 엑셀 통제기술서 올리기. 파일은 브라우저에서 읽고, 값이 맞는지는 서버가 줄마다 따진다.
import { useState } from 'react';
import type { PoolImportResult, PoolImportRow, PoolView } from '../../../core/api/contract.ts';
import { int } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { messageOf, useAction } from '../../lib/store.ts';
import { Btn, Dialog, FileDrop, Notice, Table } from '../../ui/index.ts';
import { tellChange } from './shared.tsx';

const LIMIT = 20 * 1024 * 1024;
interface Wrong { key: string; line: string; id: string; name: string; why: string }

export function ExcelDialog({ v, open, onClose }: { v: PoolView; open: boolean; onClose: () => void }) {
  const [file, setFile] = useState<{ name: string; rows: PoolImportRow[] } | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [result, setResult] = useState<PoolImportResult | null>(null);
  const names = new Map(v.items.map((x) => [x.risk.id, x.risk.name]));
  const close = () => { onClose(); setFile(null); setFail(null); setResult(null); };
  const [read, reading] = useAction(async (f: File) => {
    setFail(null); setResult(null); setFile(null);
    try {
      if (f.size > LIMIT) throw new Error('파일이 20MB보다 큽니다. 통제기술서 시트만 남겨 다시 올려 주세요.');
      if (!/\.(xlsx|csv)$/i.test(f.name)) throw new Error('엑셀(.xlsx)이나 CSV 파일을 올려 주세요. 옛 엑셀(.xls)은 .xlsx로 다시 저장해야 합니다.');
      const [{ readFiles }, { pickRcm, parseRcm }] = await Promise.all([import('../../../core/connect/files.ts'), import('../../../core/services/pool.ts')]);
      const sheets = await readFiles([{ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }]);
      const rows = parseRcm((pickRcm(sheets) ?? sheets[0] ?? { rows: [] }).rows);
      if (!rows.length) throw new Error('파일에 올릴 줄이 없습니다.');
      setFile({ name: f.name, rows });
    } catch (e) { setFail(messageOf(e)); }
  });
  const [send, sending] = useAction(async () => {
    if (!file) return;
    setFail(null);
    try {
      const r = await api.post<PoolImportResult>(`/api/pool/${encodeURIComponent(v.entity.entity_code)}/import`, { rows: file.rows });
      setResult(r);
      if (r.added || r.updated) tellChange(r.view, `엑셀에서 ${int(r.added + r.updated)}개를 반영했습니다`);
    } catch (e) { setFail(messageOf(e)); }
  });
  const wrong: Wrong[] = result ? [
    ...(result.errors ?? []).map((e) => ({ key: `e${e.row}`, line: `${int(e.row)}번째 줄`, id: e.risk_id || '비어 있음', name: names.get(e.risk_id) ?? '', why: e.message })),
    ...result.unknown.map((id) => ({ key: `u${id}`, line: `${int((file?.rows.findIndex((r) => r.risk_id.trim() === id) ?? 0) + 1)}번째 줄`, id, name: '', why: '라이브러리에 없는 번호입니다. 번호를 확인하거나 라이브러리에 먼저 만들어 주세요.' })),
  ] : [];
  const same = result?.unchanged ?? 0;
  return (
    <Dialog open={open} size={result && wrong.length ? 'lg' : 'md'} busy={sending || reading} onClose={close} title={result ? (wrong.length ? `${int(wrong.length)}줄을 반영하지 못했습니다` : '모두 반영했습니다') : '엑셀 통제기술서 올리기'} sub={result ? file?.name : `'엑셀로 받기'로 받은 파일을 고쳐서 올리면 ${v.entity.short_name} Pool에 반영합니다.`}
      foot={result ? <><Btn onClick={() => { setResult(null); setFile(null); }}>다른 파일 올리기</Btn><Btn kind="primary" onClick={close}>닫기</Btn></> : <><Btn disabled={sending} onClick={close}>그만두기</Btn><Btn kind="primary" busy={sending} disabled={!file} onClick={() => void send()}>{file ? `${int(file.rows.length)}줄 반영하기` : '반영하기'}</Btn></>}>
      {fail && <Notice tone="bad">{fail}</Notice>}
      {result ? (
        <>
          <p>{[result.added && `${int(result.added)}개를 새로 담고`, result.updated && `${int(result.updated)}개를 고쳤고`, same && `${int(same)}개는 파일과 같아 그대로 두었고`].filter(Boolean).join(', ').replace(/담고$/, '담았습니다').replace(/고쳤고$/, '고쳤습니다').replace(/두었고$/, '두었습니다') || '반영한 줄이 없습니다'}.</p>
          {wrong.length > 0 && <><p className="muted">아래 줄을 엑셀에서 고쳐 다시 올려 주세요. 줄 번호는 열 이름 아래부터 셉니다. 이미 반영한 줄은 다시 올려도 두 번 담기지 않습니다.</p>
            <Table label="반영하지 못한 줄" dense rows={wrong} rowKey={(w) => w.key} cols={[{ key: 'line', label: '줄', render: (w) => w.line, phone: 'side' }, { key: 'id', label: '리스크', phone: 'title', render: (w) => <span className="pl-two"><strong>{w.name || w.id}</strong>{w.name && <small>{w.id}</small>}</span> }, { key: 'why', label: '반영하지 못한 까닭', wrap: true, render: (w) => w.why }]} /></>}
        </>
      ) : (
        <>
          <FileDrop accept=".xlsx,.csv" disabled={reading || sending} onFiles={(f) => void read(f[0])}><strong>{reading ? '파일을 읽고 있습니다' : file ? `${file.name}에서 ${int(file.rows.length)}줄을 읽었습니다` : '파일을 끌어다 놓거나 눌러서 고르세요'}</strong><span>{file ? '다른 파일로 바꾸려면 다시 고르세요.' : '엑셀(.xlsx)이나 CSV 파일'}</span></FileDrop>
          <ul className="pl-lines muted"><li>발생가능성, 영향도, 적용 여부, 메모만 읽습니다. 빈 칸은 바꾸지 않습니다.</li><li>새 줄에 라이브러리의 리스크 번호를 적으면 새로 담습니다.</li><li>파일에서 줄을 지워도 Pool에서 빠지지 않습니다.</li></ul>
        </>
      )}
    </Dialog>
  );
}
