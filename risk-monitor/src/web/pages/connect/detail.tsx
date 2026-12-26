// 연결 하나. 지금 자료가 잘 들어오는지, 마지막으로 무엇이 얼마나 들어왔는지, 언제 또 받는지
import { useEffect, useRef, useState } from 'react';
import type { ConnectorDetail, FreshSheet } from '../../../core/api/contract.ts';
import { KIND } from '../../../core/connect/kinds.ts';
import { dateTimeKo, int, josa, whenKo } from '../../../core/format.ts';
import { api } from '../../lib/api.ts';
import { go, href, patchQuery, useRoute } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { refreshAll, toast, useAction, usePhone } from '../../lib/store.ts';
import { Btn, Dialog, Kv, LinkBtn, Menu, Notice, PageHead, Sheet, ask } from '../../ui/index.ts';
import { StartButton, useNext } from '../entities/start.tsx';
import { quoted, scheduleText } from './data.ts';
import { TestResult, useTest } from './fields.tsx';
import { History, RunSheet } from './run.tsx';
import { SettingsDialog } from './settings.tsx';
import { FlowView, useSync } from './sync.tsx';
import { FileList, FreshDialog, UploadBox, useUpload } from './upload.tsx';

function UploadDialog({ d, onClose, onDone }: { d: ConnectorDetail; onClose: () => void; onDone: (fresh: FreshSheet[]) => void }) {
  const u = useUpload({ entity_code: d.connector.entity_code, name: d.connector.name });
  const [send, busy] = useAction(async () => { const r = await u.send(); if (!r) return; refreshAll(); if (!r.fresh.length) toast('파일을 올렸습니다. 수집하면 새 파일의 자료로 바뀝니다.'); onDone(r.fresh); });
  return <Dialog open onClose={onClose} busy={busy} title="파일 올리기" sub="이름이 같은 파일은 새것으로 바뀝니다. 이름이 다르거나 다른 달의 자료면 앞의 파일을 지우지 않고, 어디에 쓸지 이어서 여쭙니다." foot={<><Btn onClick={onClose} disabled={busy}>그만두기</Btn><Btn kind="primary" busy={busy} disabled={!u.files.length} onClick={() => void send()}>올리기</Btn></>}><UploadBox u={u} /></Dialog>;
}

export function Detail({ d, reload }: { d: ConnectorDetail; reload: () => void }) {
  const c = d.connector;
  const { session, can, entity } = useSession();
  const { q } = useRoute();
  // 휴대폰에서는 단추가 왼쪽 끝에 있어 메뉴를 오른쪽으로 편다
  const phone = usePhone();
  const { flow, error, start } = useSync(c.id, c.name);
  const [box, setBox] = useState<'set' | 'file' | null>(null);
  const [fresh, setFresh] = useState<FreshSheet[]>([]);
  const [edit, sync] = [can('connector.edit'), can('connector.sync')];
  const kind = KIND[c.kind];
  const test = useTest(() => ({ id: c.id, kind: c.kind, config: c.config }));
  const [retest] = useAction(async () => { await test.run(); refreshAll(); });
  const on = d.mappings.filter((m) => m.enabled);

  // 다른 화면에서 '다시 수집'을 눌러 왔으면 바로 시작한다. 새로 고쳐도 또 돌지 않게 주소에서 지운다
  const asked = q.get('sync') === '1';
  const once = useRef(false);
  useEffect(() => { if (asked && !once.current && sync && on.length) { once.current = true; patchQuery({ sync: null }); void start(); } }, [asked, on.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // 예약이나 다른 사람이 돌린 수집이 끝나면 저절로 새로 보인다
  const elsewhere = c.status === '수집중' && !flow;
  useEffect(() => { if (!elsewhere) return; const t = setInterval(reload, 2500); return () => clearInterval(t); }, [elsewhere, reload]);

  const last = d.runs[0];
  // 자료가 크게 줄어 멈춘 것은 사람이 맞다고 하면 넣을 수 있다
  const drops = last?.status === '실패' ? last.checks.filter((x) => x.ask === 'drop') : [];
  const shrink = async () => { if (await ask({ title: '줄어든 자료로 바꿀까요?', text: `${drops.map((x) => x.label).join(', ')} 자료가 크게 줄었습니다. 바꾸면 빠진 자료로 만든 알림은 원장에서 자료가 없어졌다고 적고 닫습니다. 원천에서 자료를 정리한 것이 맞을 때만 바꿔 주세요.`, ok: '줄어든 자료로 바꾸기', danger: true })) { patchQuery({ run: null }); void start({ allowDrop: true }); } };
  // 새것만 더하는 표에서 놓친 자료가 있으면 처음부터 다시 받을 수 있다
  const gaps = last && last.status !== '실패' ? last.checks.filter((x) => x.ask === 'full') : [];
  const refill = async () => { if (await ask({ title: '처음부터 다시 받을까요?', text: `새것만 더하던 표도 이번에는 원천에 있는 것을 모두 읽습니다. 읽은 기간의 자료는 새로 읽은 것으로 바꾸고, 그보다 앞 기간의 자료는 그대로 둡니다. 자료가 많으면 오래 걸릴 수 있습니다.`, ok: '처음부터 다시 받기' })) { patchQuery({ run: null }); void start({ full: true }); } };
  const picked = d.runs.find((r) => r.id === q.get('run'));
  const good = d.runs.find((r) => r.tables.length > 0) ?? null;
  const shown = picked ?? good;
  const failed = c.status === '오류';
  const [remove] = useAction(async () => {
    if (!(await ask({ title: `${quoted(c.name, '을', '를')} 지울까요?`, text: '접속 정보, 맞춘 표, 수집 이력이 지워집니다. 이미 받은 자료와 알림은 남지만 더는 새로 받지 않습니다. 같은 표를 채우는 다른 연결이 있으면, 그 연결이 다음에 수집할 때 이 연결이 넣은 자료는 지워집니다.', ok: '연결 지우기', danger: true }))) return;
    await api.del(`/api/connectors/${c.id}`);
    go('connect');
    refreshAll();
    toast('연결을 지웠습니다.');
  });
  const title = flow || elsewhere ? `${josa(c.name, '이', '가')} 자료를 받고 있습니다` : failed ? `${josa(c.name, '이', '가')} 자료를 받지 못하고 있습니다` : !on.length ? `${c.name}에서 받을 표를 아직 정하지 않았습니다` : !c.last_sync_at ? `${josa(c.name, '은', '는')} 첫 수집을 기다리고 있습니다` : `${c.name}에서 ${dateTimeKo(c.last_sync_at, session.today)}에 자료를 받았습니다`;
  const files = c.kind === 'file' && edit;
  // 자료가 들어와도 준비 중인 법인은 점검하지 않는다. 모르고 알림을 기다리지 않게 알린다
  const next = useNext(c.entity_code);
  const waiting = !flow && !!c.last_sync_at;
  return (
    <>
      <PageHead back={{ href: href('connect'), label: '데이터 연결' }} title={title} sub={`${entity(c.entity_code)?.entity_name ?? c.short_name}, ${c.kind_label}${on.length ? `, 받는 표 ${int(on.length)}개` : ''}`}
        actions={<>
          {edit && <Menu items={[{ label: '연결 설정 고치기', icon: 'edit', run: () => setBox('set') }, sync && !!c.last_sync_at && on.some((m) => m.mode === 'append') && !flow && !elsewhere && { label: '처음부터 다시 받기', icon: 'refresh', run: () => void refill() }, files && { label: '파일 올리기', icon: 'upload', run: () => setBox('file') }, { label: '연결 지우기', icon: 'trash', danger: true, run: () => void remove() }]} label="연결 다루기" kind="plain" align={phone ? 'left' : 'right'} />}
          {on.length > 0 ? sync && <Btn kind="primary" icon="refresh" busy={!!flow || elsewhere} onClick={() => { patchQuery({ run: null }); void start(); }}>{flow || elsewhere ? '받는 중' : c.last_sync_at ? '지금 수집' : '첫 수집'}</Btn> : edit && <LinkBtn kind="primary" icon="table" href={href('connect', { view: 'map' }, c.id)}>표 맞추기</LinkBtn>}
        </>} />
      <div className="stack">
        {error && <Notice tone="bad">{error}</Notice>}
        {!flow && failed && <Notice tone="bad" action={drops.length && sync ? <Btn size="sm" onClick={() => void shrink()}>줄어든 자료로 바꾸기</Btn> : edit && !test.result && !last?.checks.length ? <Btn size="sm" busy={test.busy} onClick={() => void retest()}>접속 시험</Btn> : undefined}><strong>{c.message}</strong> {c.last_sync_at ? `지금 화면들은 ${dateTimeKo(c.last_sync_at, session.today)}에 받은 자료로 점검합니다.` : ''} {sync ? (last?.checks.length ? '점검 결과를 보고 고친 뒤 다시 수집해 주세요.' : '원천이 켜져 있는지 확인하고 다시 수집해 주세요.') : '그룹 리스크관리실에 알려 주세요.'}</Notice>}
        {!flow && gaps.length > 0 && <Notice tone="warn" action={sync ? <Btn size="sm" onClick={() => void refill()}>처음부터 다시 받기</Btn> : undefined}><strong>{gaps.map((x) => x.label).join(', ')}에서 받지 못한 자료가 있습니다.</strong> 앞서 받은 것보다 앞 날짜로 늦게 들어온 자료입니다. 자세한 건수는 점검 결과에 있습니다.</Notice>}
        {!flow && c.waiting > 0 && <Notice tone="warn" action={sync ? <Btn size="sm" onClick={() => { patchQuery({ run: null }); void start(); }}>지금 수집</Btn> : undefined}>{c.message}</Notice>}
        {test.result && <TestResult r={test.result} />}
        {waiting && next && <Notice action={next.step === 'start' && can('entity.edit') ? <StartButton e={c} size="sm" kind="plain" /> : <LinkBtn size="sm" href={next.href}>{next.label}</LinkBtn>}>{josa(c.short_name, '은', '는')} 아직 준비 중입니다. {next.text}</Notice>}
        {flow && <FlowView flow={flow} mappings={d.mappings} />}
        <div className="split">
          <div className="stack">
            {!flow && (on.length > 0 || shown) && <RunSheet key={shown?.id ?? 'none'} run={shown} mappings={d.mappings} onMap={sync ? (target) => go('connect', { view: 'map', table: target }, c.id) : undefined} actions={sync && <LinkBtn size="sm" href={href('connect', { view: 'map' }, c.id)}>{edit ? '맞춘 표 고치기' : '맞춘 표 보기'}</LinkBtn>} />}
            {!on.length && !shown && <Sheet><p className="muted">받을 표를 고르고 열을 맞추면 수집을 시작할 수 있습니다. 표 이름과 열 이름을 보고 먼저 자동으로 맞춰 드립니다.</p></Sheet>}
          </div>
          <div className="stack">
            <Sheet title="예약과 접속" actions={edit && <Btn size="sm" onClick={() => setBox('set')}>고치기</Btn>}>
              <Kv className="cn-kv" items={[
                { label: '받는 때', value: scheduleText(c.schedule) },
                ...(c.next_sync_at ? [{ label: '다음 예정', value: whenKo(c.next_sync_at, session.today) }] : []),
                ...(sync ? [...(c.kind === 'file' ? [] : [{ label: '주소', value: c.endpoint || '-' }]), ...kind.fields.filter((f) => ['user', 'schema', 'company'].includes(f.key) && c.config[f.key]).map((f) => ({ label: f.label, value: String(c.config[f.key]) })), ...(c.has_secret ? [{ label: '비밀번호', value: '저장해 둠' }] : [])] : []),
                { label: '마지막 접속 시험', value: c.last_test_at ? dateTimeKo(c.last_test_at, session.today) : '한 적 없음' },
              ]} />
            </Sheet>
            {!!d.files?.length && <FileList d={d} edit={edit} />}
            <History runs={d.runs} now={shown?.id ?? null} onPick={(id) => patchQuery({ run: id })} />
          </div>
        </div>
      </div>
      {box === 'set' && <SettingsDialog c={c} onClose={() => setBox(null)} />}
      {box === 'file' && <UploadDialog d={d} onClose={() => setBox(null)} onDone={(list) => { setBox(null); setFresh(list); }} />}
      {fresh.length > 0 && <FreshDialog d={d} fresh={fresh} onClose={() => setFresh([])} />}
    </>
  );
}
