// 진행 상황을 받아 한 단계씩 보여 주는 조사 하나. 다른 화면에 다녀와도 이어지도록 화면 밖에 둔다.
// 내장 절차는 몇십 밀리초면 끝나 그대로 그리면 아무것도 읽을 수 없다. 받은 순서대로 읽을 만한 빠르기로 꺼낸다.
import type { AgentEvent, AgentEvidence, AgentStep } from '../../../core/api/contract.ts';
import { api } from '../../lib/api.ts';
import { messageOf, store } from '../../lib/store.ts';

export type Entry = { k: 'text'; text: string } | { k: 'step'; step: AgentStep; evidence?: AgentEvidence };
export interface Ask { goal: string; scope: string; scopeLabel: string; /** 시작한 사람. 사람을 바꾸면 이어 보이지 않는다 */ user: string; playbook?: string }
export interface Job<R> {
  ask: Ask;
  state: 'running' | 'stopped' | 'error';
  message: string | null;
  plan: string[];
  log: Entry[];
  /** 서버가 이미 끝낸 결과. 아직 보여 줄 단계가 남아 있을 수 있다 */
  ready: R | null;
}
export interface Runner<R> { use(): Job<R> | null; start(a: Ask): void; stop(): void; /** 남은 단계를 건너뛰고 결과로 간다 */ skip(): void; clear(): void }

const wait = (e: AgentEvent): number => (e.t === 'step' ? (e.step.state === 'running' ? 750 : 900) : e.t === 'plan' ? 900 : 700);

export function runner<R>(path: string, o: { result: (e: AgentEvent) => R | null; finish: (r: R) => void; discard: (r: R) => Promise<unknown>; cut: string }): Runner<R> {
  const job = store<Job<R> | null>(null);
  let ac: AbortController | null = null;
  let queue: AgentEvent[] = [];
  let timer = 0;
  let fast = false;
  const patch = (p: Partial<Job<R>>): void => { const j = job.get(); if (j) job.set({ ...j, ...p }); };
  const halt = (): void => { ac?.abort(); ac = null; clearTimeout(timer); timer = 0; queue = []; fast = false; };

  const apply = (e: AgentEvent): void => {
    const j = job.get();
    if (!j) return;
    const r = o.result(e);
    if (r) { halt(); job.set(null); o.finish(r); return; }
    if (e.t === 'plan') patch({ plan: e.steps });
    else if (e.t === 'text') { if (e.delta.trim()) patch({ log: [...j.log, { k: 'text', text: e.delta.trim() }] }); }
    else if (e.t === 'step') {
      const entry: Entry = { k: 'step', step: e.step, evidence: e.evidence };
      const at = j.log.findIndex((x) => x.k === 'step' && x.step.id === e.step.id);
      patch({ log: at < 0 ? [...j.log, entry] : j.log.map((x, i) => (i === at ? entry : x)) });
    } else if (e.t === 'error') { halt(); patch({ state: 'error', message: e.message }); }
  };
  const pump = (): void => {
    if (timer) return;
    const e = queue.shift();
    if (!e) return;
    apply(e);
    if (!queue.length && job.get()?.state !== 'running') return;
    timer = window.setTimeout(() => { timer = 0; pump(); }, fast ? 0 : wait(e));
  };

  return {
    use: job.use,
    start: (ask) => {
      halt();
      const my = ac = new AbortController();
      job.set({ ask, state: 'running', message: null, plan: [], log: [], ready: null });
      let over = false;
      const take = (e: AgentEvent): void => {
        if (my.signal.aborted) return;
        const r = o.result(e);
        if (r) patch({ ready: r });
        over ||= !!r || e.t === 'error';
        queue.push(e);
        pump();
      };
      api.stream<AgentEvent>(path, { goal: ask.goal, scope: ask.scope, ...(ask.playbook ? { playbook: ask.playbook } : {}) }, take, my.signal)
        .then(() => { if (!over) take({ t: 'error', message: o.cut }); })
        .catch((e: unknown) => take({ t: 'error', message: messageOf(e) }));
    },
    stop: () => {
      const j = job.get();
      halt();
      // 화면이 따라잡는 사이에 서버가 먼저 끝내 저장했으면 함께 지운다. 멈춘 일은 남기지 않는다고 알렸기 때문이다
      if (j?.ready) void o.discard(j.ready).catch(() => {});
      patch({ state: 'stopped', ready: null });
    },
    skip: () => { fast = true; clearTimeout(timer); timer = 0; pump(); },
    clear: () => { halt(); job.set(null); },
  };
}
