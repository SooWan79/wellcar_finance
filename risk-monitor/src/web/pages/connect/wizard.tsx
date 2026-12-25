// 새 연결. 종류를 고르고, 접속해 보고, 저장하면 표 맞추기로 이어진다. 저장한 뒤에는 닫아도 연결이 남는다.
import { useState } from 'react';
import type { ConnectorKindMeta, ConnectorView } from '../../../core/api/contract.ts';
import { CONNECTOR_KINDS, KIND } from '../../../core/connect/kinds.ts';
import type { ConnectorKind } from '../../../core/connect/types.ts';
import { api } from '../../lib/api.ts';
import { go, href, patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction } from '../../lib/store.ts';
import { entityOptions } from '../../shell/scope.tsx';
import { Btn, Empty, Field, Icon, Input, LinkBtn, Notice, PageHead, Select, Sheet, Tag, ToFix, cx, toFirstError } from '../../ui/index.ts';
import { emptyTest } from './data.ts';
import { ConnFields, ScheduleField, TestResult, firstDraft, missingOf, useTest } from './fields.tsx';
import type { ConnDraft } from './fields.tsx';
import { UploadBox, useUpload } from './upload.tsx';

/** 어디까지 왔는지. 표 맞추기 화면도 처음이면 이 줄을 보인다 */
export function Steps({ now, file }: { now: 0 | 1 | 2 | 3; file?: boolean }) {
  return <ol className="cn-steps" aria-label="새 연결 순서">{['종류 고르기', file ? '파일 올리기' : '접속 확인', '표와 열 맞추기', '첫 수집'].map((s, i) => <li key={s} className={cx(i < now && 'done', i === now && 'now')} aria-current={i === now ? 'step' : undefined}>{i < now && <Icon name="check" size={14} />}{s}</li>)}</ol>;
}

const GROUPS: { title: string; kinds: ConnectorKind[] }[] = [
  { title: '파일로 받기', kinds: ['file'] },
  { title: 'DB에 바로 접속하기', kinds: ['postgres', 'mysql', 'mssql', 'oracle', 'sqlite'] },
  { title: '웹 주소로 받기', kinds: ['rest'] },
  { title: '연습하기', kinds: ['sample'] },
];
function Kinds({ onPick }: { onPick: (k: ConnectorKind) => void }) {
  const { session } = useSession();
  const known = CONNECTOR_KINDS.filter((k) => session.demoData || k.kind !== 'sample');
  return (
    <div className="cn-kinds">{GROUPS.map((g) => { const list = g.kinds.map((k) => known.find((x) => x.kind === k)).filter((x): x is ConnectorKindMeta => !!x); return list.length > 0 && (
      <section key={g.title}><h3>{g.title}</h3><ul>{list.map((k) => (
        <li key={k.kind}><button type="button" onClick={() => onPick(k.kind)}><span><strong>{k.label}{session.mode === 'demo' && !k.demo && <Tag>설치판 전용</Tag>}</strong><small>{k.desc}</small></span><Icon name="right" size={18} /></button></li>
      ))}</ul></section>
    ); })}</div>
  );
}

function Setup({ kind, entity }: { kind: ConnectorKindMeta; entity: string }) {
  const { entity: node } = useSession();
  const file = kind.kind === 'file';
  const [name, setName] = useState(kind.kind === 'sample' ? node(entity)?.erp_system ?? kind.label : file ? '올린 파일' : '');
  const [d, setD] = useState<ConnDraft>(() => firstDraft(kind));
  const [schedule, setSchedule] = useState<string | null>(file ? null : '매일 05:00');
  const [tried, setTried] = useState(false);
  const up = useUpload({ entity_code: entity, name: name.trim() });
  const test = useTest(() => ({ entity_code: entity, kind: kind.kind, config: d.config, secret: d.secret || null }));
  const noName = tried && !name.trim() ? '나중에 알아볼 이름을 적어 주세요. 예: 회계와 구매' : null;
  const wrong = (name.trim() ? 0 : 1) + missingOf(kind, d).length;
  const ready = () => { setTried(true); if (wrong) toFirstError(); return !wrong; };
  const next = (c: ConnectorView) => { refreshAll(); go('connect', { view: 'map', first: 1 }, c.id); };
  const [save, saving] = useAction(async () => {
    if (!ready()) return;
    const c = await api.post<ConnectorView>('/api/connectors', { entity_code: entity, name: name.trim(), kind: kind.kind, config: d.config, secret: d.secret || null, schedule });
    toast('연결을 저장했습니다. 이제 표를 맞춥니다.');
    next(c);
  });
  const [upload, sending] = useAction(async () => {
    if (!ready() || !up.files.length) return;
    const c = await up.send();
    if (!c) return;
    // 회사 코드는 올리기가 받지 않아 만든 뒤에 따로 저장한다
    if (d.config.company) await api.put(`/api/connectors/${c.id}`, { name: c.name, config: d.config, schedule: c.schedule });
    toast('파일을 올렸습니다. 이제 표를 맞춥니다.');
    next(c);
  });
  const change = (x: ConnDraft) => { setD(x); test.clear(); };
  const good = test.result?.ok;
  return (
    <Sheet className="cn-narrow">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (file) void upload(); else if (good) void save(); else if (ready()) void test.run(); }}>
        {!file && kind.kind !== 'sample' && <Notice>자료를 읽기만 하고 원천은 바꾸지 않습니다. <strong>읽기 권한만 있는 계정</strong>을 따로 만들어 쓰시기를 권합니다.</Notice>}
        <Field label="연결 이름" error={noName} hint="목록에서 알아볼 이름입니다."><Input value={name} maxLength={100} placeholder="예: 회계와 구매" onChange={(e) => setName(e.target.value)} /></Field>
        {file && <UploadBox u={up} />}
        <ConnFields kind={kind} d={d} onChange={change} tried={tried} />
        {!file && <ScheduleField value={schedule} onChange={setSchedule} />}
        {test.result && <TestResult r={test.result} />}
        <div className="row cn-go">
          <ToFix n={tried ? wrong : 0} to={file ? '올릴' : good ? '저장할' : '접속해 볼'} />
          {file ? <Btn kind="primary" type="submit" busy={sending} disabled={!up.files.length}>올리고 표 맞추기</Btn>
            : good ? <><Btn kind="primary" type="submit" busy={saving} disabled={emptyTest(test.result!.message) && kind.kind === 'sample'}>저장하고 표 맞추기</Btn><Btn busy={test.busy} onClick={() => void test.run()}>다시 시험</Btn></>
            : <><Btn kind="primary" type="submit" busy={test.busy}>{test.result ? '다시 시험' : '접속 시험'}</Btn>{test.result && <Btn busy={saving} onClick={() => void save()}>접속은 나중에 하고 저장</Btn>}</>}
        </div>
      </form>
    </Sheet>
  );
}

export function Wizard() {
  const { session, scope, can } = useSession();
  const { q } = useRoute();
  const wanted = q.get('entity') ?? scope;
  const entity = session.entities.find((e) => e.entity_code === wanted)?.entity_code ?? session.entities[0]?.entity_code ?? '';
  const kind = KIND[q.get('kind') as ConnectorKind] as ConnectorKindMeta | undefined;
  if (!entity) {
    return (
      <>
        <PageHead title="법인을 먼저 등록해 주세요" back={{ href: href('connect'), label: '데이터 연결' }} />
        <Sheet><Empty icon="plug" title="자료를 받을 법인이 없습니다" action={can('entity.edit') && <LinkBtn kind="primary" icon="plus" href={href('entities', { new: 1 })}>법인 등록하기</LinkBtn>}>받은 자료는 법인마다 나누어 담습니다. 법인을 하나 등록하면 바로 연결할 수 있습니다.</Empty></Sheet>
      </>
    );
  }
  return (
    <>
      <PageHead title={kind ? (kind.kind === 'file' ? '파일을 올려 주세요' : `${kind.label} 접속 정보를 적어 주세요`) : '어디에서 자료를 받을까요?'} back={kind ? { href: href('connect', { new: 1, entity }), label: '종류 다시 고르기' } : { href: href('connect'), label: '데이터 연결' }} />
      <div className="stack">
        <Steps now={kind ? 1 : 0} file={kind?.kind === 'file'} />
        <Sheet className="cn-narrow"><Field label="자료를 받을 법인"><Select value={entity} onPick={(v) => patchQuery({ entity: v })} options={entityOptions(session.entities)} /></Field></Sheet>
        {kind ? <Setup key={`${kind.kind}${entity}`} kind={kind} entity={entity} /> : <Kinds onPick={(k) => go('connect', { new: 1, entity, kind: k })} />}
      </div>
    </>
  );
}
