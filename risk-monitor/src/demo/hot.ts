// 새 판을 올리면 claude.ai가 열려 있던 페이지를 다시 읽는다. 그때 보던 화면과 적고 있던 글을 되살린다.
// 저장한 것은 store.ts가 맡으므로 여기서는 아직 보내지 않은 글만 다룬다.
interface Hot { snapshot(make: () => unknown): void; ready?(start: (d: unknown) => void): void; data?: unknown }
interface Kept { hash: string; fields: [name: string, text: string][] }
type Field = HTMLInputElement | HTMLTextAreaElement;

const hot = (window as { claude?: { hot?: Hot } }).claude?.hot;
const FIELDS = "textarea, input:not([type]), input[type='text'], input[type='search']";

/** 다시 그려도 같은 칸을 찾는 이름. 이름표와 그 이름표가 몇 번째인지로 정한다 */
function named(): Map<string, Field> {
  const out = new Map<string, Field>();
  for (const f of document.querySelectorAll<Field>(FIELDS)) {
    const label = f.getAttribute('aria-label') ?? f.labels?.[0]?.textContent?.trim() ?? f.placeholder;
    let n = 1;
    while (out.has(`${label}#${n}`)) n += 1;
    out.set(`${label}#${n}`, f);
  }
  return out;
}

function parse(d: unknown): Kept | null {
  const k = d as Partial<Kept> | null | undefined;
  return k && typeof k.hash === 'string' && Array.isArray(k.fields) ? { hash: k.hash, fields: k.fields.filter((f) => Array.isArray(f) && typeof f[0] === 'string' && typeof f[1] === 'string') } : null;
}

/** 앞 판이 남긴 것. 없거나 답이 늦으면 null */
function left(): Promise<Kept | null> {
  if (!hot) return Promise.resolve(null);
  return new Promise((ok) => {
    const late = setTimeout(() => ok(null), 1500);
    const start = (d: unknown): void => { clearTimeout(late); ok(parse(d)); };
    if (hot.ready) hot.ready(start); else start(hot.data);
  });
}

/** React가 알아채게 값을 넣는다. 그냥 넣으면 이미 아는 값으로 보고 지나친다 */
function type(f: Field, text: string): void {
  const proto = f instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(f, text);
  f.dispatchEvent(new Event('input', { bubbles: true }));
}

/** 화면을 그리기 전에 부른다. 돌려주는 함수는 그린 뒤에 부른다 */
export async function resume(): Promise<() => void> {
  const kept = await left();
  // replaceState는 주소가 바뀐 것을 화면에 알리지 않는다
  if (kept?.hash.startsWith('#') && kept.hash !== location.hash) location.replace(kept.hash);
  hot?.snapshot((): Kept => ({ hash: location.hash, fields: [...named()].filter(([, f]) => f.value.trim()).map(([k, f]) => [k, f.value]) }));
  return () => {
    const todo = new Map(kept?.fields ?? []);
    const until = Date.now() + 8000;
    const tick = (): void => {
      if (!todo.size || Date.now() > until) return;
      const now = named();
      for (const [k, text] of todo) {
        const f = now.get(k);
        if (!f) continue;
        if (!f.value) type(f, text);
        todo.delete(k);
      }
      setTimeout(tick, 200);
    };
    tick();
  };
}
