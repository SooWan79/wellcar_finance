// 처음 설치한 회사의 안내. 법인 등록부터 첫 점검까지 어디까지 했는지와 지금 할 일 하나를 보인다.
import type { ReactNode } from 'react';
import type { EntityRow } from '../../../core/api/contract.ts';
import { int, josa } from '../../../core/format.ts';
import { href } from '../../lib/router.ts';
import { useSession } from '../../lib/session.tsx';
import { Icon, LinkBtn, cx } from '../../ui/index.ts';
import { RunButton } from '../../views/run.tsx';
import { nextOf } from '../entities/data.ts';
import { StartButton } from '../entities/start.tsx';

interface Step { name: string; title: string; done: boolean; text: string; /** 지금 할 일일 때의 단추. 할 수 없는 사람에게는 없다 */ act?: ReactNode; /** 마친 뒤에도 더 할 수 있는 길 */ more?: { label: string; href: string } }

/** 첫 알림까지 가장 멀리 간 법인. 한 곳만 끝까지 가면 되므로 그 법인의 다음 일을 권한다. 지주회사는 점검할 거래가 적어 뒤로 미룬다 */
const far = (e: EntityRow): number => (e.industry === 'HOLD' ? 0 : 0.5) + (e.risks ? 1 : 0) + (e.rows ? 1 : 0) + (e.risks && e.rows ? 2 : 0) + (e.status === '운영' ? 1 : 0);

export function useGuide(list: EntityRow[]): { steps: Step[]; next: number } {
  const { session, can } = useSession();
  const use = list.filter((e) => e.status !== '중단');
  const lead = use.reduce<EntityRow | undefined>((a, b) => (!a || far(b) > far(a) ? b : a), undefined);
  const n = list.length;
  /** 그 일을 마친 법인. 하나면 이름을, 여럿이면 몇 곳인지 말한다 */
  const where = (f: (e: EntityRow) => boolean): string => { const on = use.filter(f); return on.length === 1 ? on[0].short_name : on.length === use.length ? `법인 ${int(on.length)}곳 모두` : `법인 ${int(use.length)}곳 가운데 ${int(on.length)}곳`; };
  const code = lead?.entity_code ?? '';
  const todo = lead ? nextOf(lead, can).step : 'pool';
  const pool = todo !== 'pool';
  const data = todo === 'start';
  const live = data && lead?.status === '운영';
  const steps: Step[] = [
    { name: '법인 등록', title: '회사를 먼저 등록해 주세요', done: use.length > 0, text: n ? `법인 ${int(n)}곳을 등록했습니다.` : '지주회사나 본사부터 등록하고 그 아래에 계열사를 더합니다.',
      act: can('entity.edit') && <LinkBtn kind="primary" icon="plus" href={href('entities', { new: 1 })}>법인 등록하기</LinkBtn>, more: can('entity.edit') ? { label: '법인 더하기', href: href('entities', { new: 1 }) } : undefined },
    { name: '리스크 Pool 정하기', title: '점검할 리스크를 정해 주세요', done: pool, text: pool ? `${where((e) => e.risks > 0)}에 점검할 리스크를 담았습니다.` : '업종과 나라에 맞는 리스크를 추천받아 담습니다. 담은 리스크의 지표만 돕니다.',
      act: lead && can('pool.edit') && <LinkBtn kind="primary" href={href('pool', { add: 'recommend' }, code)}>{lead.short_name}의 리스크 정하기</LinkBtn>, more: { label: '회사별 Pool 보기', href: href('pool') } },
    { name: '데이터 연결', title: '점검할 자료를 연결해 주세요', done: data, text: data ? `${where((e) => e.rows > 0)}에 자료가 들어왔습니다.` : !lead?.connectors ? '회계, 구매, 카드 자료를 읽어 올 곳을 정하거나 엑셀 파일을 올립니다.' : lead.last_sync_at ? '연결은 했지만 들어온 자료가 없습니다. 연결을 열어 까닭을 확인해 주세요.' : '연결은 만들었지만 아직 자료를 받지 않았습니다.',
      act: can('connector.edit') && <LinkBtn kind="primary" icon="plug" href={lead?.connectors ? href('connect', { entity: code }) : href('connect', { new: 1, entity: code })}>{lead?.connectors ? '연결 열기' : '자료 연결하기'}</LinkBtn>, more: { label: '연결 보기', href: href('connect') } },
    { name: '운영 시작', title: lead ? `${lead.short_name}의 운영을 시작해 주세요` : '운영을 시작해 주세요', done: live, text: live ? `${josa(lead!.short_name, '은', '는')} 날마다 정한 시각에 점검합니다.` : '등록한 법인은 준비 상태입니다. 운영을 시작하기 전까지는 자료가 들어와도 점검하지 않습니다.',
      act: lead && can('entity.edit') && <StartButton e={lead} />, more: { label: '법인 관리 보기', href: href('entities') } },
    { name: '첫 점검', title: '이제 첫 점검을 해 주세요', done: live && session.lastRun?.status === '완료', text: session.lastRun?.status === '실행중' ? '점검이 돌고 있습니다. 끝나면 확인할 알림이 이 자리에 나옵니다.' : '지금 바로 점검하거나 날마다 하는 점검을 기다립니다. 끝나면 확인할 알림이 이 자리에 나옵니다.',
      act: can('run') && <RunButton kind="primary" /> },
  ];
  return { steps, next: steps.findIndex((s) => !s.done) };
}

export function Guide({ steps, next }: { steps: Step[]; next: number }) {
  const now = steps[next];
  return (
    <section className="sheet bd-guide">
      <h1>{now.title}</h1>
      <p className="muted">{next ? `첫 알림까지 ${int(steps.length)}단계 가운데 ${int(next)}단계를 마쳤습니다.` : `첫 알림까지 ${int(steps.length)}단계입니다. 차례대로 하면 됩니다.`}{!now.act && ' 이 일은 권한이 있는 담당자가 합니다.'}</p>
      <ol>
        {steps.map((s, i) => (
          <li key={s.name} className={cx(i < next && 'done', i === next && 'next')}>
            <span className="bd-dot">{i < next && <Icon name="check" size={14} />}</span>
            <div><strong>{s.name}{i < next && <small> 마침</small>}</strong>{i <= next && <p>{s.text}</p>}{i === next ? s.act : i < next && s.more && <a href={s.more.href}>{s.more.label}</a>}</div>
          </li>
        ))}
      </ol>
    </section>
  );
}
