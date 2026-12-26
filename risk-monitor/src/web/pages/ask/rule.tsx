// 답을 날마다 점검하는 지표로 만든다. 거래 한 건이 한 줄로 나오는 답만 알림이 될 수 있다.
import { useState } from 'react';
import type { IndicatorDetail, SqlResult } from '../../../core/api/contract.ts';
import { int, josa } from '../../../core/format.ts';
import { PROCESSES } from '../../../core/library/axes.ts';
import { SEVERITY_LABEL } from '../../../core/types.ts';
import type { ProcessCode, Severity } from '../../../core/types.ts';
import { api } from '../../lib/api.ts';
import { href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { messageOf, refreshAll, useApi } from '../../lib/store.ts';
import { Area, Btn, Chips, Dialog, Field, Fold, Input, LinkBtn, Notice, Segment, Select, ToFix, cx, toFirstError, useLeave } from '../../ui/index.ts';
import { RunButton } from '../../views/run.tsx';
import { moving, ruleSql } from './reuse.ts';
import type { RuleSql } from './reuse.ts';

export interface RuleProps { data: SqlResult; question: string; answer: string; onClose: () => void; onAsk: (q: string) => void }

/** 묶어서 더한 답에서는 지표를 만들 수 없다. 까닭을 알리고 목록이 나오는 질문을 권한다 */
function NotYet({ onClose, onAsk }: Pick<RuleProps, 'onClose' | 'onAsk'>) {
  const { scope } = useSession();
  const q = useApi<{ group: string; items: string[] }[]>(`/api/ask/suggestions?scope=${scope}`);
  const list = (q.data ?? []).flatMap((g) => g.items).filter((x) => /(건|내역|송장|판매|점검|사람)$/.test(x)).slice(0, 4);
  return (
    <Dialog open onClose={onClose} title="목록이 나오는 답이 필요합니다" foot={<Btn onClick={onClose}>닫기</Btn>}>
      <p className="dlg-text">지표는 확인할 거래를 한 건씩 찾아 알림으로 올립니다. 지금 답은 여러 건을 묶었거나 이미 나온 알림을 조회한 것이라 그대로 쓸 수 없습니다.</p>
      {list.length > 0 && <div className="ak-next"><h3>이런 질문의 답은 지표로 만들 수 있습니다</h3><ul>{list.map((x) => <li key={x}><button type="button" onClick={() => { onClose(); onAsk(x); }}>{x}</button></li>)}</ul></div>}
    </Dialog>
  );
}

const MAX_NAME = 60;
const describe = (question: string, answer: string): string => /찾은 기준은 '(.+?)'입니다/.exec(answer)?.[1] ?? `${josa(`'${question}'`, '으로', '로')} 찾은 건을 확인합니다.`;

function Made({ d, codes, onClose }: { d: IndicatorDetail; codes: string[]; onClose: () => void }) {
  const n = d.matched ?? 0;
  return (
    <Dialog open onClose={onClose} title="지표를 만들었습니다" foot={<><Btn onClick={onClose}>닫기</Btn><LinkBtn href={href('kri', {}, d.meta.id)}>지표 보기</LinkBtn><RunButton kind="primary" codes={codes} why={`'${d.meta.name}' 지표를 넣어 지금 자료로 다시 점검합니다. 이미 처리한 알림은 그대로 둡니다.`} /></>}>
      <p className="ak-lead">{n ? `지금 자료에서 조건에 맞는 건은 ${int(n)}건입니다.` : '지금 자료에는 조건에 맞는 건이 없습니다.'}</p>
      <p className="dlg-text">'{d.meta.name}' 지표는 다음 점검부터 날마다 돕니다. {n ? '지금 점검하면 바로 알림으로 올라옵니다.' : '새 거래가 조건에 걸리면 알림으로 알려 드립니다.'}</p>
    </Dialog>
  );
}

function Form({ base, question, answer, onClose }: Omit<RuleProps, 'data'> & { base: RuleSql }) {
  const { session, whole } = useSession();
  const live = session.entities.filter((e) => e.status === '운영');
  const first = moving(base.sql, answer, session.today, 'rule');
  const [name, setName] = useState(question.replace(/[?？.]+$/, '').slice(0, MAX_NAME));
  const [process, setProcess] = useState<ProcessCode>(base.process);
  const [severity, setSeverity] = useState<Severity>(2);
  const [logic, setLogic] = useState(() => describe(question, answer));
  const [reach, setReach] = useState<'all' | 'some'>('all');
  const [some, setSome] = useState<string[]>([]);
  const [sql, setSql] = useState(first.sql);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [made, setMade] = useState<IndicatorDetail | null>(null);
  const leave = useLeave({ name, process, severity, logic, reach, some, sql }, onClose);
  const codes = reach === 'all' ? live.map((e) => e.entity_code) : some;
  if (made) return <Made d={made} codes={codes} onClose={onClose} />;
  const need = {
    name: name.trim().length < 2 ? '두 글자 이상 적어 주세요.' : null,
    logic: logic.trim().length < 5 ? '다섯 글자 이상 적어 주세요.' : null,
    codes: codes.length ? null : live.length ? '적용할 법인을 하나 이상 골라 주세요.' : '아직 운영을 시작한 법인이 없어 점검할 곳이 없습니다.',
    sql: sql.trim() ? null : '지표가 돌릴 SQL을 적어 주세요.',
  };
  const wrong = Object.values(need).filter(Boolean).length;
  const noCodes = tried ? need.codes : null;
  const save = async () => {
    setTried(true);
    setFail(null);
    if (wrong) { toFirstError(); return; }
    setBusy(true);
    // 고칠 방법이 문구에 있어 칸을 보며 읽을 수 있게 창 안에 둔다
    try {
      const d = await api.post<IndicatorDetail>('/api/indicators', { name: name.trim(), process, severity, sql, logic: logic.trim(), entities: reach === 'all' && whole ? ['*'] : codes, question });
      setMade(d);
      refreshAll();
    } catch (e) { setFail(messageOf(e)); toFirstError(); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={leave} busy={busy} title="지표로 만들기" sub={`이 조건에 맞는 ${josa(base.of, '이', '가')} 새로 생길 때마다 알림으로 알려 드립니다.`}
      foot={<><ToFix n={tried ? wrong : 0} to="만들" /><Btn disabled={busy} onClick={leave}>그만두기</Btn><Btn kind="primary" busy={busy} onClick={() => void save()}>지표 만들기</Btn></>}>
      <Field label="지표 이름" error={need.name}><Input value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="무엇을 찾는 지표인가요" error={need.logic}><Area rows={2} value={logic} maxLength={500} onChange={(e) => setLogic(e.target.value)} /></Field>
      <Field label="업무"><Select value={process} onPick={(v) => setProcess(v as ProcessCode)} options={PROCESSES.map((p) => ({ value: p.code, label: p.name }))} /></Field>
      <div className="ak-set"><span>알림의 심각도</span><Segment label="알림의 심각도" value={String(severity)} onPick={(v) => setSeverity(Number(v) as Severity)} options={([1, 2, 3, 4] as Severity[]).map((s) => ({ value: String(s), label: SEVERITY_LABEL[s] }))} /></div>
      <div className="ak-set"><span>적용할 법인</span>
        <Segment label="적용할 법인" value={reach} onPick={setReach} options={[{ value: 'all', label: whole ? '모든 법인' : `담당 법인 ${int(live.length)}곳` }, { value: 'some', label: '골라서' }]} />
        {(reach === 'some' || noCodes) && <div className={cx('field', noCodes && 'field-bad')}>{reach === 'some' && <Chips label="법인" value={some} onChange={setSome} options={live.map((e) => ({ value: e.entity_code, label: e.short_name }))} />}{noCodes && <p className="hint" role="alert">{noCodes}</p>}</div>}
      </div>
      {first.stuck && <Notice tone="warn">{first.stuck}까지의 거래만 보는 조건입니다. 앞으로 생길 거래도 찾으려면 아래 SQL에서 끝나는 날짜를 지워 주세요.</Notice>}
      <Fold title="지표가 돌릴 SQL" open={!!fail || !!first.stuck}>
        <div className={cx('ak-sql', need.sql && 'field-bad')}><Area rows={Math.min(14, sql.split('\n').length + 1)} spellCheck={false} aria-label="지표가 돌릴 SQL" aria-invalid={need.sql ? true : undefined} value={sql} maxLength={20_000} onChange={(e) => setSql(e.target.value)} />
          {need.sql && <p className="hint" role="alert">{need.sql}</p>}
          <p className="hint">날마다 돌 수 있게 물은 날짜를 그날의 날짜로 바꾸고, 알림을 만들 때 쓰는 법인과 번호 열을 더했습니다.</p></div>
      </Fold>
      {fail && <Notice tone="bad">{fail}</Notice>}
    </Dialog>
  );
}

export function RuleDialog({ data, ...rest }: RuleProps) {
  const base = ruleSql(data.sql);
  return base ? <Form base={base} {...rest} /> : <NotYet {...rest} />;
}
