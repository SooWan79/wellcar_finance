// 거르기. 넓은 화면은 조건마다 펼침 칸, 휴대폰은 버튼 하나에 모은다. 고른 조건은 지울 수 있는 조각으로 보인다.
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { AlertFacets } from '../../../core/api/contract.ts';
import { dateKo, int, josa } from '../../../core/format.ts';
import { PROCESSES } from '../../../core/library/axes.ts';
import { SEVERITY_LABEL, SOURCE_LABEL } from '../../../core/types.ts';
import type { AlertSource, ProcessCode, Severity } from '../../../core/types.ts';
import { useSession } from '../../lib/session.tsx';
import { usePhone } from '../../lib/store.ts';
import { Btn, Check, Chips, Dialog, Icon, Popover, SearchBox, Select, cx } from '../../ui/index.ts';
import { clearAll, narrow, useSearch } from './data.ts';
import type { Conditions, Key, ListKey } from './data.ts';
import { processLong, processShort } from './text.ts';

interface Opt { value: string; label: string; count: number }
const NAME: Record<ListKey, string> = { severity: '심각도', source: '찾은 방법', process: '업무', entity: '법인', indicator: '지표' };
const ORDER: ListKey[] = ['severity', 'source', 'process', 'entity', 'indicator'];

function useOptions(f: AlertFacets, c: Conditions): Record<ListKey, Opt[]> {
  const { nameOf } = useSession();
  // 고른 값은 건수가 0이 되어도 목록에 남아야 풀 수 있다
  const keep = (k: ListKey, list: Opt[], label: (v: string) => string): Opt[] => [...list, ...c.list(k).filter((v) => !list.some((o) => o.value === v)).map((v) => ({ value: v, label: label(v), count: 0 }))];
  return {
    severity: ([4, 3, 2, 1] as Severity[]).map((s) => ({ value: String(s), label: SEVERITY_LABEL[s], count: f.severity[s] ?? 0 })),
    source: (Object.keys(SOURCE_LABEL) as AlertSource[]).map((s) => ({ value: s, label: SOURCE_LABEL[s], count: f.source[s] ?? 0 })),
    process: PROCESSES.map((p) => ({ value: p.code, label: processLong(p.code), count: f.process[p.code] ?? 0 })).filter((o) => o.count > 0 || c.list('process').includes(o.value)),
    entity: keep('entity', f.entity.map((e) => ({ value: e.entity_code, label: e.short_name, count: e.count })), nameOf),
    indicator: keep('indicator', f.indicator.map((i) => ({ value: i.id, label: i.name, count: i.count })), () => '고른 지표'),
  };
}

/** 여러 개를 고르는 목록. 많으면 이름으로 찾는다 */
function MultiList({ name, options, value, onChange, short }: { name: string; options: Opt[]; value: string[]; onChange: (v: string[]) => void; /** 처음에 보일 수 */ short?: number }) {
  const [text, setText] = useState('');
  const t = text.trim().toLowerCase();
  const found = options.filter((o) => !t || o.label.toLowerCase().includes(t));
  const shown = short && !t ? found.filter((o, i) => i < short || value.includes(o.value)) : found;
  return (
    <div className="al-multi" role="group" aria-label={name}>
      {options.length > 12 && <SearchBox value={text} onChange={setText} placeholder={`${name} 이름으로 찾기`} />}
      <ul>{shown.map((o) => <li key={o.value}><Check checked={value.includes(o.value)} onToggle={(on) => onChange(on ? [...value, o.value] : value.filter((v) => v !== o.value))}><span>{o.label}</span><b>{int(o.count)}</b></Check></li>)}</ul>
      {!shown.length && <p className="none">{t ? '찾는 이름이 없습니다.' : '고를 것이 없습니다.'}</p>}
      {shown.length < found.length && <p className="hint">건수가 많은 {int(shown.length)}개입니다. 나머지는 이름으로 찾아 주세요.</p>}
    </div>
  );
}

/** 담당자 조건만 뺀 건을 담당자별로 센 것 */
function People({ f, c, onPick }: { f: AlertFacets; c: Conditions; onPick: (v: string | null) => void }) {
  const { session, can } = useSession();
  const me = session.user!;
  const now = c.get('assignee');
  const of = (id: string | null) => f.assignee.find((p) => p.id === id)?.count ?? 0;
  const row = (v: string | null, label: ReactNode, count: number) => <button key={v ?? 'any'} type="button" role="radio" aria-checked={(now ?? null) === v || (v === 'me' && now === me.id)} onClick={() => onPick(v)}><span>{label}</span><b>{int(count)}</b></button>;
  return (
    <div className="al-people" role="radiogroup" aria-label="담당자">
      {row(null, '모든 담당자', f.assignee.reduce((n, p) => n + p.count, 0))}
      {can('alert.act') && row('me', `나 (${me.name})`, of(me.id))}
      {row('none', '담당자 없음', of(null))}
      {f.assignee.filter((p) => p.id && !(p.id === me.id && can('alert.act'))).map((p) => row(p.id, p.name ?? '이름 없는 사용자', p.count))}
    </div>
  );
}

const SORTS = [{ value: 'priority', label: '먼저 볼 순서' }, { value: 'recent', label: '최근 순서' }, { value: 'amount', label: '금액이 큰 순서' }];

export function FilterBar({ f, c, total }: { f: AlertFacets; c: Conditions; total: number }) {
  const { entity, scope, can } = useSession();
  const phone = usePhone();
  const [text, setText] = useSearch();
  const [open, setOpen] = useState(false);
  const opts = useOptions(f, c);
  const set = (k: ListKey, v: string[]) => narrow({ [k]: v.join(',') || null });
  // 법인 하나만 보고 있으면 법인을 고를 일이 없다
  const oneEntity = scope !== 'ALL' && !entity(scope)?.children.length;
  const keys = ORDER.filter((k) => !(k === 'entity' && oneEntity && !c.get('entity')));
  const who = c.get('assignee');
  const used = ORDER.filter((k) => c.get(k)).length + (who ? 1 : 0);
  const sort = <Select aria-label="정렬" value={c.sort} onPick={(v) => narrow({ sort: v === 'priority' ? null : v })} options={SORTS} />;
  // 조회 전용은 맡는 일이 없다
  const mine = can('alert.act') && <button type="button" className="chip al-mine" aria-pressed={who === 'me'} onClick={() => narrow({ assignee: who === 'me' ? null : 'me' })}>{who === 'me' && <Icon name="check" size={14} />}내 담당만</button>;
  return (
    <>
      <div className="al-bar">
        <SearchBox value={text} onChange={setText} placeholder="거래처, 직원, 전표 번호, 내용" label="알림에서 찾기" />
        {phone ? (
          <>{mine}<Btn icon="filter" aria-haspopup="dialog" onClick={() => setOpen(true)}>거르기{used > 0 && <b> {used}</b>}</Btn>{sort}</>
        ) : (
          <>
            {mine}
            <div className="al-filters">
              {keys.map((k) => (
                <Popover key={k} width={k === 'indicator' ? 300 : 230} button={({ open: o, toggle }) => <button type="button" className={cx('al-drop', c.get(k) && 'on')} aria-expanded={o} aria-haspopup="true" onClick={toggle}>{NAME[k]}{c.list(k).length > 0 && <b>{c.list(k).length}</b>}<Icon name="down" size={14} /></button>}>
                  {() => <MultiList name={NAME[k]} options={opts[k]} value={c.list(k)} onChange={(v) => set(k, v)} />}
                </Popover>
              ))}
              <Popover width={250} button={({ open: o, toggle }) => <button type="button" className={cx('al-drop', who && 'on')} aria-expanded={o} aria-haspopup="true" onClick={toggle}>담당자{who && <b>1</b>}<Icon name="down" size={14} /></button>}>
                {(close) => <People f={f} c={c} onPick={(v) => { narrow({ assignee: v }); close(); }} />}
              </Popover>
            </div>
            {sort}
          </>
        )}
      </div>
      <Picked f={f} c={c} opts={opts} />
      <Dialog open={open} onClose={() => setOpen(false)} title="거르기" foot={<><Btn onClick={clearAll} disabled={!used}>모두 지우기</Btn><Btn kind="primary" onClick={() => setOpen(false)}>{int(total)}건 보기</Btn></>}>
        {keys.map((k) => <section key={k} className="al-sect"><h3>{NAME[k]}</h3>{k === 'indicator' ? <MultiList name={NAME[k]} short={6} options={opts[k]} value={c.list(k)} onChange={(v) => set(k, v)} /> : <Chips label={NAME[k]} options={opts[k]} value={c.list(k)} onChange={(v) => set(k, v)} />}</section>)}
        <section className="al-sect"><h3>담당자</h3><People f={f} c={c} onPick={(v) => narrow({ assignee: v })} /></section>
      </Dialog>
    </>
  );
}

function Picked({ f, c, opts }: { f: AlertFacets; c: Conditions; opts: Record<ListKey, Opt[]> }) {
  const { session } = useSession();
  const labelOf = (k: ListKey, v: string) => (k === 'process' ? processShort(v as ProcessCode) : opts[k].find((o) => o.value === v)?.label ?? '모르는 조건');
  const list: { key: string; label: string; off: Partial<Record<Key, string | null>> }[] = ORDER.flatMap((k) => c.list(k).map((v) => ({ key: `${k}${v}`, label: labelOf(k, v), off: { [k]: c.list(k).filter((x) => x !== v).join(',') || null } })));
  const who = c.get('assignee');
  if (who) list.push({ key: 'who', label: who === 'me' ? '내 담당' : who === 'none' ? '담당자 없음' : `담당자 ${f.assignee.find((p) => p.id === who)?.name ?? '한 사람'}`, off: { assignee: null } });
  if (c.status.includes(',')) list.push({ key: 'status', label: c.status.split(',').join(', '), off: { status: null } });
  const party = c.get('party');
  if (party) list.push({ key: 'party', label: `상대 ${party}`, off: { party: null } });
  const related = c.get('related');
  if (related) list.push({ key: 'related', label: `${josa(related, '과', '와')} 함께 볼 알림`, off: { related: null } });
  const [from, to] = [c.get('from'), c.get('to')];
  if (from || to) list.push({ key: 'date', label: [from && `${dateKo(from, session.today)}부터`, to && `${dateKo(to, session.today)}까지`].filter(Boolean).join(' '), off: { from: null, to: null } });
  if (!list.length) return null;
  return (
    <div className="al-picked">
      {list.map((p) => <button key={p.key} type="button" className="chip" aria-label={`${p.label} 조건 지우기`} onClick={() => narrow(p.off)}>{p.label}<Icon name="close" size={13} /></button>)}
      <Btn size="sm" kind="quiet" onClick={clearAll}>모두 지우기</Btn>
    </div>
  );
}
