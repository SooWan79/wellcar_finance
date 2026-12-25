// 문서 그림. 확대해도 이 칸 안에서만 커져 옆의 대사표를 가리지 않는다.
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { DocDetail } from '../../../core/api/contract.ts';
import { api } from '../../lib/api.ts';
import { saveFile } from '../../lib/host.ts';
import { messageOf, useAction } from '../../lib/store.ts';
import { Btn, Fold } from '../../ui/index.ts';
import { pictures } from './job.ts';
import { paperBlob } from './paper.ts';

const isImage = (mime: string): boolean => mime.startsWith('image/');
const filePath = (d: DocDetail): string => `/api/docs/${encodeURIComponent(d.id)}/file`;

/** 방금 올린 그림, 저장된 원본, 데모 문서 차례로 찾는다 */
function usePicture(d: DocDetail): { url: string | null; error: string | null; busy: boolean } {
  const can = (d.has_file && isImage(d.mime)) || !!d.sample;
  const [st, setSt] = useState<{ id: string; url: string | null; error: string | null }>({ id: d.id, url: pictures.get(d.id) ?? null, error: null });
  useEffect(() => {
    const known = pictures.get(d.id);
    setSt({ id: d.id, url: known ?? null, error: null });
    if (known || !can) return;
    let live = true;
    (d.has_file && isImage(d.mime) ? api.blob(filePath(d)) : paperBlob(d.sample!)).then(
      (b) => { const url = URL.createObjectURL(b); pictures.set(d.id, url); if (live) setSt({ id: d.id, url, error: null }); },
      (e) => { if (live) setSt({ id: d.id, url: null, error: messageOf(e) }); },
    );
    return () => { live = false; };
  }, [d.id, can]);
  return { url: st.id === d.id ? st.url : null, error: st.error, busy: can && !st.url && !st.error };
}

const STEPS = [1, 1.6, 2.4, 3.4];
export function Zoom({ url, name }: { url: string; name: string }) {
  const [k, setZoom] = useState(0);
  /** 확대해도 칸 높이가 그대로라 아래 단추가 움직이지 않는다 */
  const [tall, setTall] = useState(0);
  const setK = (n: number) => { if (!k) setTall(box.current?.offsetHeight ?? 0); setZoom(n); };
  const box = useRef<HTMLDivElement>(null);
  /** 확대한 뒤에도 보던 자리가 가운데 오게 한다. 0~1 비율 */
  const spot = useRef({ x: 0.5, y: 0.5 });
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const center = () => { const b = box.current; if (b) spot.current = { x: (b.scrollLeft + b.clientWidth / 2) / b.scrollWidth, y: (b.scrollTop + b.clientHeight / 2) / b.scrollHeight }; };
  useEffect(() => { const b = box.current; if (b) { b.scrollLeft = spot.current.x * b.scrollWidth - b.clientWidth / 2; b.scrollTop = spot.current.y * b.scrollHeight - b.clientHeight / 2; } }, [k]);
  const to = (n: number) => { center(); setK(Math.max(0, Math.min(STEPS.length - 1, n))); };
  const down = (e: PointerEvent) => { const b = box.current!; if (e.pointerType === 'mouse' && e.button === 0) { drag.current = { x: e.clientX, y: e.clientY, left: b.scrollLeft, top: b.scrollTop, moved: false }; b.setPointerCapture(e.pointerId); } };
  const move = (e: PointerEvent) => { const [d, b] = [drag.current, box.current!]; if (!d) return; if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) d.moved = true; if (d.moved) { b.scrollLeft = d.left - (e.clientX - d.x); b.scrollTop = d.top - (e.clientY - d.y); } };
  const up = (e: PointerEvent) => {
    const moved = drag.current?.moved;
    drag.current = null;
    if (moved) return;
    const r = box.current!.querySelector('img')!.getBoundingClientRect();
    spot.current = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    setK(k ? 0 : 2);
  };
  return (
    <div className="dc-zoom">
      <div className={k ? 'dc-look dc-near' : 'dc-look'} ref={box} tabIndex={0} role="group" style={k ? { height: tall } : undefined} aria-label="문서 그림. 누르면 그 자리를 확대합니다" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; }}>
        <img src={url} alt={`${name} 문서 그림`} draggable={false} style={k ? { width: `${STEPS[k] * 100}%` } : undefined} />
      </div>
      <div className="dc-tools">
        <Btn size="sm" onClick={() => to(k + 1)} disabled={k === STEPS.length - 1}>확대</Btn>
        <Btn size="sm" onClick={() => to(k - 1)} disabled={!k}>축소</Btn>
        {k > 0 && <Btn size="sm" kind="quiet" onClick={() => setK(0)}>한눈에 보기</Btn>}
      </div>
    </div>
  );
}

export function Picture({ d }: { d: DocDetail }) {
  const { url, error, busy } = usePicture(d);
  const [save, saving] = useAction(async () => {
    if (d.has_file) await saveFile(d.name, await api.blob(filePath(d)));
    else await saveFile(`${d.name.replace(/\.[^.]+$/, '')}.jpg`, await paperBlob(d.sample!));
  });
  const text = !url && !busy && !error && !!d.raw_text;
  return (
    <section className="sheet dc-pic" aria-label="문서">
      {url ? <Zoom url={url} name={d.name} />
        : busy ? <p className="none">문서 그림을 불러오고 있습니다.</p>
        : text ? <pre className="dc-text" tabIndex={0} aria-label="문서에서 읽은 글">{d.raw_text}</pre>
        : <p className="none">{error ?? (d.has_file ? '화면에서 바로 볼 수 없는 파일입니다. 원본을 받아 확인해 주세요.' : '계좌번호가 적힌 문서라 원본은 올린 사람과 개인정보를 볼 수 있는 사람만 열 수 있습니다.')}</p>}
      <div className="dc-file">
        <p><span className="clip" title={d.name}>{d.name}</span><small>{d.engine_label}.</small></p>
        {(d.has_file || d.sample) && <Btn size="sm" icon="download" busy={saving} onClick={() => void save()}>원본 받기</Btn>}
      </div>
      {!text && d.raw_text && <Fold title="문서에서 읽은 글"><pre className="dc-text" tabIndex={0} aria-label="문서에서 읽은 글">{d.raw_text}</pre></Fold>}
    </section>
  );
}
