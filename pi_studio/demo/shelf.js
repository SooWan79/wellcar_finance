// 데모의 저장소. 서버의 그래프DB 대신, 프로젝트마다 변경 이력을 처음부터 모두 적어 두고 열 때 차례대로 다시 적용합니다.
// 보는 분의 브라우저(IndexedDB)에 남기고, 그럴 수 없는 브라우저에서는 창을 닫을 때까지만 둡니다.
import { Graph, GraphError } from '../core/graph.js';

const NAME = 'pi-studio';
const ask = (req) => new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });
const settled = (tx) => new Promise((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = () => no(tx.error); tx.onabort = () => no(tx.error); });
const late = (ms) => new Promise((_, no) => { setTimeout(() => no(new Error('저장소가 열리지 않음')), ms); });

export async function openShelf(idb = globalThis.indexedDB) {
  try { return await Promise.race([browserShelf(idb), late(4000)]); } catch { return memoryShelf(); }
}

async function browserShelf(idb) {
  const req = idb.open(NAME, 1);
  req.onupgradeneeded = () => { req.result.createObjectStore('projects', { keyPath: 'id' }); req.result.createObjectStore('changes', { keyPath: ['pid', 'seq'] }); };
  const db = await ask(req);
  db.onversionchange = () => db.close();
  const all = (pid) => IDBKeyRange.bound([pid, 0], [pid, Infinity]);
  // 여러 칸에 걸친 일은 한 거래로 묶어, 중간에 닫혀도 반만 남지 않게 합니다.
  const change = async (work) => { const tx = db.transaction(['projects', 'changes'], 'readwrite'), end = settled(tx); work(tx.objectStore('projects'), tx.objectStore('changes')); await end; };
  await ask(db.transaction('projects').objectStore('projects').count()); // 읽히는지까지 확인합니다
  return {
    kept: true,
    list: () => ask(db.transaction('projects').objectStore('projects').getAll()),
    log: async (pid) => (await ask(db.transaction('changes').objectStore('changes').getAll(all(pid)))).map(({ pid: _, ...c }) => c),
    make: (meta, log) => change((projects, changes) => { projects.put(meta); changes.delete(all(meta.id)); for (const c of log) changes.add({ pid: meta.id, ...c }); }), // 같은 번호가 있으면 통째로 바꿉니다
    put: (meta) => change((projects) => { projects.put(meta); }),
    add: (pid, c) => change((_, changes) => { changes.add({ pid, ...c }); }),
    drop: (pid) => change((projects, changes) => { projects.delete(pid); changes.delete(all(pid)); }),
    wipe: () => change((projects, changes) => { projects.clear(); changes.clear(); }),
  };
}

export function memoryShelf() {
  const projects = new Map(), logs = new Map(), copy = (v) => structuredClone(v);
  return {
    kept: false,
    async list() { return [...projects.values()].map(copy); },
    async log(pid) { return copy(logs.get(pid) || []); },
    async make(meta, log) { projects.set(meta.id, copy(meta)); logs.set(meta.id, copy(log)); },
    async put(meta) { projects.set(meta.id, copy(meta)); },
    async add(pid, c) {
      if (!logs.has(pid)) logs.set(pid, []);
      if (logs.get(pid).some((x) => x.seq === c.seq)) throw Object.assign(new Error('겹친 번호'), { name: 'ConstraintError' });
      logs.get(pid).push(copy(c));
    },
    async drop(pid) { projects.delete(pid); logs.delete(pid); },
    async wipe() { projects.clear(); logs.clear(); },
  };
}

// 프로젝트 하나. 서버의 저장소와 같은 약속(load·apply·changes·cypher)을 지킵니다.
export class LogStore {
  constructor(shelf, pid, log, engine = null) { Object.assign(this, { shelf, pid, log, engine }); }
  static async open(shelf, pid, engine) { return new LogStore(shelf, pid, await shelf.log(pid), engine); }

  async load() {
    const g = new Graph();
    for (const c of this.log) g.apply(c.ops);
    return { ...g.toJSON(), seq: this.log.at(-1)?.seq ?? 0 };
  }

  async apply(ops, change) {
    const c = { undoOf: 0, ...change, ops };
    try { await this.shelf.add(this.pid, c); } catch (e) {
      if (e?.name === 'ConstraintError') throw new GraphError('이 데모를 연 다른 창에서 먼저 바뀌었습니다. 화면을 새로 고치면 최신 내용이 보입니다.', 'conflict');
      if (e?.name === 'QuotaExceededError') throw new GraphError('이 브라우저의 저장 공간이 모자라 저장하지 못했습니다. 안 쓰는 프로젝트를 지우고 다시 해 보세요.', 'full');
      throw new GraphError('이 브라우저에 저장하지 못했습니다. 화면을 새로 고친 뒤 다시 해 보세요.', 'broken');
    }
    this.log.push(c);
  }

  async changes({ limit = 50, before = Infinity } = {}) { return this.log.filter((c) => c.seq < before).slice(-limit).reverse(); }

  async cypher(text, options) {
    if (!this.engine) throw new GraphError('이 데모에는 그래프DB 엔진이 들어 있지 않습니다. 직접 질의는 서버 앱에서 쓸 수 있습니다.');
    return this.engine.ask(this.pid, this.log, text, options);
  }

  async close() {}
}
