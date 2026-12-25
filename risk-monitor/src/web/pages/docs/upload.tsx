// 올리는 자리와 읽는 중인 화면
import { useEffect, useRef, useState } from 'react';
import type { DocKind, DocSample } from '../../../core/api/contract.ts';
import { DOC_KINDS, kindLabel } from '../../../core/docs/kinds.ts';
import { patchQuery, useRoute } from '../../lib/router.ts';
import { useScoped, useSession } from '../../lib/session.tsx';
import { useMedia, usePhone } from '../../lib/store.ts';
import { Btn, Field, FileDrop, Fold, Icon, Notice, PageHead, PencilMark, Select, Sheet, Skeleton } from '../../ui/index.ts';
import { job, uploadFiles, uploadSample } from './job.ts';
import type { Job } from './job.ts';
import { drawPaper, paperSize } from './paper.ts';

const ACCEPT = 'image/*,.pdf,.xlsx,.csv,.txt,.eml,.xml,.html';
export const kindOptions = DOC_KINDS.filter((k) => k !== 'unknown').map((k) => ({ value: k as string, label: kindLabel(k) }));

/** 종이의 윗부분이 보이는 작은 그림 */
function Thumb({ s }: { s: DocSample }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { w, h } = paperSize(s);
  const width = s.layout === 'receipt' ? 112 : w > h ? 164 : 132;
  useEffect(() => { if (ref.current) void drawPaper(ref.current, s, { width: width * Math.max(2, Math.ceil(devicePixelRatio)) }); }, [s]);
  return <canvas ref={ref} aria-hidden="true" style={{ width, height: width * (h / w) }} />;
}

/** 처음에 보이는 두 줄 */
const FIRST = 8;
function Samples({ list }: { list: DocSample[] }) {
  const phone = usePhone();
  const [all, setAll] = useState(false);
  const shown = phone || all ? list : list.slice(0, FIRST);
  return (
    <div className="dc-samples">
      <div className="dc-samples-head"><h2>데모 문서로 해 보기</h2>{!phone && list.length > FIRST && <Btn size="sm" kind="quiet" onClick={() => setAll(!all)}>{all ? '접기' : `문서 ${list.length - FIRST}개 더 보기`}</Btn>}</div>
      <ul>{shown.map((s) => (
        <li key={s.id}><button type="button" onClick={() => { uploadSample(s); window.scrollTo(0, 0); }}><span className="dc-desk"><Thumb s={s} /></span><strong title={s.title}>{s.title}</strong><small>{s.hint}</small></button></li>
      ))}</ul>
    </div>
  );
}

export function UploadArea() {
  const { q } = useRoute();
  const { session } = useSession();
  const phone = usePhone();
  const touch = useMedia('(pointer: coarse)');
  const samples = useScoped<DocSample[]>('/api/docs/samples');
  const [kind, setKind] = useState('');
  const [entity, setEntity] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const take = (f: File[]) => { uploadFiles(f, { kind: (kind || undefined) as DocKind | undefined, entity: entity || undefined }); window.scrollTo(0, 0); };

  // 아래쪽 '증빙 촬영'을 누르고 들어오면 바로 카메라를 연다. 브라우저는 방금 누른 뒤에만 열어 준다
  const shoot = q.get('shoot');
  useEffect(() => {
    if (!shoot) return;
    patchQuery({ shoot: null });
    const input = box.current?.querySelector<HTMLInputElement>('input[type=file]');
    if (navigator.userActivation?.isActive !== false) input?.click();
    input?.focus();
  }, [shoot]);

  const choices = (
    <Fold title="종류와 법인을 직접 고르기">
      <div className="stack-s">
        <Field label="문서 종류"><Select value={kind} onPick={setKind} options={[{ value: '', label: '자동으로 알아보기' }, ...kindOptions]} /></Field>
        {session.entities.length > 1 && <Field label="법인"><Select value={entity} onPick={setEntity} options={[{ value: '', label: '자동으로 알아보기' }, ...session.entities.map((e) => ({ value: e.entity_code, label: e.entity_name }))]} /></Field>}
      </div>
    </Fold>
  );
  const list = samples.data ?? [];
  if (phone) return (
    <>
      <div className="dc-shoot" ref={box}>
        <FileDrop accept="image/*" capture={touch} onFiles={take}><Icon name="camera" size={22} /><strong>영수증 찍기</strong></FileDrop>
        <FileDrop accept={ACCEPT} multiple onFiles={take}><Icon name="upload" size={20} /><strong>파일 고르기</strong></FileDrop>
      </div>
      {list.length > 0 && <Sheet className="dc-up"><Samples list={list} /></Sheet>}
    </>
  );
  return (
    <Sheet className={list.length ? 'dc-up dc-up-two' : 'dc-up'}>
      <div className="dc-put" ref={box}>
        <FileDrop accept={ACCEPT} multiple onFiles={take}><Icon name="upload" size={26} /><strong>영수증이나 송장을 여기에 놓아 주세요</strong><span>눌러서 파일을 고를 수도 있습니다</span><small>사진, PDF, 엑셀, 메일, 전자세금계산서 XML. 20MB까지</small></FileDrop>
        {choices}
      </div>
      {list.length > 0 && <Samples list={list} />}
    </Sheet>
  );
}

const SLOW_MS = 6000;
/** 읽는 동안. 끝나면 같은 자리에 그림이 그대로 있고 오른쪽만 결과로 바뀐다 */
export function Reading({ j }: { j: Job }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { setSlow(false); const t = setTimeout(() => setSlow(true), SLOW_MS); return () => clearTimeout(t); }, [j.at]);
  if (j.error) return (
    <>
      <PageHead title="올린 파일을 읽지 못했습니다" sub={j.name} />
      <Sheet><Notice tone="bad">{j.error}</Notice><Btn kind="primary" onClick={() => job.set(null)}>다른 파일 올리기</Btn></Sheet>
    </>
  );
  return (
    <>
      <PageHead title={j.of > 1 ? `증빙 ${j.of}건 가운데 ${j.at}번째를 읽고 있습니다` : '올린 증빙을 읽고 있습니다'} sub={j.name} />
      <div className="dc-view">
        <section className="sheet dc-pic dc-reading" aria-label="읽는 중인 문서">
          <div className="dc-look">{j.picture ? <img src={j.picture} alt="올린 문서" /> : <span className="dc-blank"><Icon name="receipt" size={44} /></span>}</div>
          <div className="dc-stage" aria-live="polite">
            <ol>{j.stages.map((s, i) => <li key={i} className={i < j.stages.length - 1 ? 'done' : undefined}>{i < j.stages.length - 1 ? <PencilMark ok /> : <span className="spin" />}{s}</li>)}</ol>
            {slow && <p>글자가 많거나 사진이 크면 10초 넘게 걸리기도 합니다. 다른 화면으로 가도 끝까지 읽어 목록에 남깁니다.</p>}
          </div>
        </section>
        <Sheet className="dc-wait" title="읽은 값과 원장 값을 여기에서 견줍니다" actions={<Btn size="sm" kind="quiet" onClick={() => job.set({ ...j, hidden: true })}>기다리지 않고 목록 보기</Btn>}><Skeleton lines={7} /></Sheet>
      </div>
    </>
  );
}
