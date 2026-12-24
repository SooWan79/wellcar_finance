// 데모에서 바꾼 내용을 이 브라우저에 남겨, 다시 열었을 때 이어서 볼 수 있게 한다.
// 저장소를 쓸 수 없으면 조용히 넘어가고 매번 새로 만든다.

export interface Saved { build: string; savedAt: number; mart: Uint8Array; sys: Uint8Array }
const DB = 'rm-demo';
const KEEP_MS = 7 * 86_400_000;

function open(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
    r.onblocked = () => no(new Error('저장소가 다른 탭에 묶여 있습니다.'));
  });
}
async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((ok, no) => {
      const tx = db.transaction('kv', mode);
      const r = work(tx.objectStore('kv'));
      tx.oncomplete = () => ok(r.result);
      tx.onerror = () => no(tx.error);
      tx.onabort = () => no(tx.error);
    });
  } finally { db.close(); }
}

/** 다른 판이 남긴 것이나 일주일이 지난 것은 쓰지 않는다 */
export async function loadSaved(build: string): Promise<Saved | null> {
  try {
    const s = await run<Saved | undefined>('readonly', (o) => o.get('state') as IDBRequest<Saved | undefined>);
    return s && s.build === build && Date.now() - s.savedAt < KEEP_MS ? s : null;
  } catch { return null; }
}
export async function keep(s: Saved): Promise<boolean> {
  try { await run('readwrite', (o) => o.put(s, 'state')); return true; } catch (e) { console.warn('이 브라우저에 데모 상태를 저장하지 못했습니다.', e); return false; }
}
