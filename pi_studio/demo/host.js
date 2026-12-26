// 데모의 창구. 서버(server/app.js)가 하는 일을 보는 분의 브라우저 안에서 합니다.
// 화면은 서버와 이 창구를 구별하지 않습니다. 업무 내용은 서버와 똑같이 core/desk.js가 맡고, 여기서는 사람과 프로젝트 목록만 다룹니다.
import { GraphError, newId } from '../core/graph.js';
import { Studio } from '../core/studio.js';
import { Desk } from '../core/desk.js';
import { summaryOf } from '../core/todo.js';
import { unpack } from '../core/port.js';
import { findByName } from '../core/views.js';
import { say, signOf } from '../core/words.js';
import { demoLog, LEAD } from './seed/index.js';
import { LogStore } from './shelf.js';

export const SAMPLE = 'demo'; // 예시 프로젝트의 번호. 데모 안의 바로가기가 가리킵니다.
const LEADER = { id: 'lead', login: '', name: LEAD.name, dept: '', role: 'consultant' };
const copy = (v) => structuredClone(v); // 화면과 창구가 같은 객체를 나눠 쓰지 않게 합니다

export class DemoHost {
  // seed는 예시의 판입니다(demo/build.js가 적음). 예시가 바뀌면 달라집니다.
  constructor({ shelf, claude, engine = null, seed }) {
    Object.assign(this, { demo: true, shelf, claude, engine, seed, user: LEADER, desks: new Map() });
    if (!engine) this.cypher = null; // 엔진 없이 만든 데모에서는 직접 질의 화면을 감춥니다
    this.cypherNote = engine ? '이 브라우저에서 그래프DB(Ladybug)를 직접 돌립니다. 처음 한 번 엔진 27MB를 내려받습니다.' : '서버 앱에서는 이 질의를 그래프DB에 바로 실행하고 고쳐 쓸 수 있습니다. 이 데모에는 그래프DB 엔진을 넣지 않았습니다.';
  }

  // 처음 여는 브라우저에는 예시를 넣어 둡니다. 예시가 새로 나왔으면, 손댄 적 없는 예시만 새것으로 바꿉니다.
  async ready() {
    const list = await this.shelf.list(), was = list.find((p) => p.id === SAMPLE);
    if (!list.length || (was && was.seed !== this.seed && await this.untouched(was))) await this.addSample(SAMPLE);
    return this;
  }
  // 예시의 이력은 모두 예시를 넣은 때보다 앞선 날짜로 적혀 있습니다. 그 뒤의 것이 있으면 보는 분이 고친 것입니다.
  async untouched(p) { return !p.archived && (await this.shelf.log(p.id)).every((c) => c.at < p.createdAt); }

  // 예시에 있는 업무의 번호. 번호는 예시가 바뀌면 달라지고 보는 분이 지웠을 수도 있어, 그때그때 이름으로 찾습니다.
  async unitOf(name) { try { return findByName((await this.desk(SAMPLE)).studio.g, 'Unit', name)?.id || null; } catch { return null; } }

  // ── 사람 ── 컨설턴트 한 명과, 프로젝트의 인터뷰에 답한 현업
  people(app) {
    const seen = new Map([[LEADER.id, LEADER]]);
    for (const v of app?.p?.g?.all('Interview') || []) {
      const name = v.person || '현업 담당자', dept = v.dept || '', id = `${name}|${dept}`;
      if (!seen.has(id)) seen.set(id, { id, login: '', name, dept, role: 'sme' });
    }
    if (!seen.has(this.user.id)) seen.set(this.user.id, this.user);
    return [...seen.values()];
  }
  be(user) { this.user = user; return user; }
  get who() { return { id: this.user.id, name: signOf(this.user), role: this.user.role }; }

  async me() {
    return { user: this.user, setup: false, ai: this.claude.state, store: { name: 'ladybug', label: '그래프DB (Ladybug)', shared: false }, url: '' };
  }
  async aiCheck() { return { ai: this.claude.state }; }

  // ── 프로젝트 ──
  async meta(pid) {
    const m = (await this.shelf.list()).find((p) => p.id === pid);
    if (!m) throw new GraphError('지워졌거나 없는 프로젝트입니다.', 'gone');
    return m;
  }
  async desk(pid) {
    if (!this.desks.has(pid)) {
      const opening = (async () => { await this.meta(pid); return new Desk(await Studio.open(await LogStore.open(this.shelf, pid, this.engine), { parallel: 1 })); })();
      this.desks.set(pid, opening);
      opening.catch(() => this.desks.delete(pid));
    }
    const d = await this.desks.get(pid);
    d.studio.ai = this.claude.state.ok ? this.claude : null; // 연결은 나중에 되기도, 끊기기도 합니다
    return d;
  }
  async projects() {
    const list = [];
    for (const m of await this.shelf.list()) {
      const g = (await this.desk(m.id)).studio.g, p = g.node('project');
      list.push({ ...m, name: p?.name || m.name, client: p?.client || '', summary: summaryOf(g), mine: true });
    }
    return { projects: list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)) };
  }
  async addSample(id = newId('p')) {
    const log = demoLog().map(({ at, author, role, label, ops }, i) => ({ seq: i + 1, at, author, role, label: say(label), ops, undoOf: 0 }));
    const meta = { id, name: '예시 프로젝트', createdAt: new Date().toISOString(), archived: false, seed: this.seed };
    await this.shelf.make(meta, log);
    return meta;
  }
  async addProject(b) {
    if (b.demo) return this.addSample((await this.shelf.list()).some((p) => p.id === SAMPLE) ? undefined : SAMPLE);
    if (b.id && (await this.shelf.list()).some((p) => p.id === b.id)) return this.meta(b.id); // 이미 만들어 둔 연습용 프로젝트
    return this.fill({ id: b.id, name: b.name }, (d) => d.studio.exec(this.who, 'project.set', { props: { name: b.name, client: String(b.client || ''), goal: b.goal, scope: String(b.scope || '') } }));
  }
  importProject(data) {
    return this.fill({ name: data?.nodes?.find?.((n) => n?.t === 'Meta')?.name || '불러온 프로젝트' }, (d) => d.studio.commit(this.who, (g) => unpack(g, data)));
  }
  async fill({ id, name }, work) {
    const meta = { id: id || newId('p'), name: String(name || '').trim() || '새 프로젝트', createdAt: new Date().toISOString(), archived: false };
    await this.shelf.make(meta, []);
    try { await work(await this.desk(meta.id)); } catch (e) { await this.drop(meta.id); throw e; } // 반쯤 만든 프로젝트를 남기지 않습니다
    return meta;
  }
  async drop(pid) {
    const open = this.desks.get(pid);
    this.desks.delete(pid);
    const d = await open?.catch(() => null);
    for (const j of d?.jobs.values() || []) j.ctrl.abort();
    await d?.studio.queue;
    this.engine?.forget(pid);
    await this.shelf.drop(pid);
  }
  async archive(pid, on) { await this.shelf.put({ ...await this.meta(pid), archived: !!on }); return {}; }
  async removeProject(pid, name) {
    await this.meta(pid);
    if (String(name || '').trim() !== ((await this.desk(pid)).studio.g.node('project')?.name || '')) throw new GraphError('프로젝트 이름이 맞지 않아 지우지 않았습니다.');
    await this.drop(pid);
    return {};
  }
  // 만들고 고친 것을 모두 버리고 예시만 남깁니다.
  async reset() {
    for (const p of await this.shelf.list()) await this.drop(p.id);
    await this.shelf.wipe();
    this.user = LEADER;
    await this.addSample(SAMPLE);
  }

  // ── 프로젝트 안의 일 ──
  async open(pid) { const m = await this.meta(pid), d = await this.desk(pid); return copy({ ...d.snapshot(), project: { id: pid, name: d.studio.g.node('project')?.name || m.name, archived: m.archived } }); }
  async changes(pid, since) { await this.meta(pid); return copy((await this.desk(pid)).since(since)); }
  async history(pid, { limit = 50, before } = {}) { return { changes: copy(await (await this.desk(pid)).studio.history({ limit, before })) }; }
  async act(pid, kind, body, { since, on = () => {} } = {}) {
    if ((await this.meta(pid)).archived) throw new GraphError('보관한 프로젝트입니다. 고치려면 먼저 보관을 풀어 주세요.', 'locked');
    return copy(await (await this.desk(pid)).act(this.who, kind, copy(body), { since, on }));
  }
  async cancel(pid, job) { return { stopped: (await this.desk(pid)).cancel(this.who, job) }; }
  async cypher(pid, query, on) {
    try { return await (await this.desk(pid)).studio.store.cypher(query, { limit: 500, on }); } catch (e) { throw new GraphError(String(e.message).split('\n').slice(0, 6).join('\n').slice(0, 800)); }
  }
}
