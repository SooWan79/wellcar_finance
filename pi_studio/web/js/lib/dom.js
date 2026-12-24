// 화면 그리기. h()로 원하는 모양을 적고 draw()에 넘기면, 지금 화면과 견줘 달라진 곳만 고칩니다.
// 그래서 다른 사람의 변경이 들어와도 쓰던 글, 스크롤, 커서가 그대로 남습니다.
// 글은 늘 텍스트로만 넣으므로(innerHTML을 쓰지 않음) 데이터에 든 태그가 실행되지 않습니다.

const SVG = 'http://www.w3.org/2000/svg';
const LIVE = new Set(['value', 'checked', 'indeterminate']); // 사람이 바꾸는 값: 원래 값이 달라졌을 때만 덮어씀

export function h(tag, props, ...kids) {
  if (typeof tag === 'function') return tag(props || {}, ...kids);
  return { tag, props: props || {}, key: props?.key, kids: kids.flat(Infinity).map((k) => (k === false || k === true || k === undefined || k === '' ? null : k)) };
}

// class 이름 모으기: cx('a', on && 'b', { c: yes })
export const cx = (...list) => list.flatMap((x) => (!x ? [] : typeof x === 'object' ? Object.keys(x).filter((k) => x[k]) : [x])).join(' ');

// 새로 만든 요소에 알려 줄 일은 전부 화면에 붙은 뒤에 몰아서 합니다(붙기 전에는 크기를 잴 수 없음).
let fresh = [];
export function draw(vnode, root) {
  patchKids(root, [vnode], false);
  const list = fresh;
  fresh = [];
  for (const [el, v] of list) v.props.made?.(el);
  const spot = list.findLast(([, v]) => v.props.autofocus); // 커서는 창이 열린 뒤에
  if (spot) { spot[0].focus({ preventScroll: true }); if (spot[1].props.autofocus === 'all') spot[0].select?.(); }
}

const isNode = (v) => v && typeof v === 'object';
const alike = (a, b) => (isNode(a) ? isNode(b) && a.tag === b.tag && a.key === b.key : a != null && b != null && !isNode(b));

function patchKids(el, kids, svg) {
  const old = el._kids || [], next = [], used = new Set(), byKey = new Map();
  old.forEach((o, i) => { if (isNode(o.v) && o.v.key != null) byKey.set(`${o.v.tag}|${o.v.key}`, i); });
  kids.forEach((v, i) => {
    if (v == null) { next.push({ v: null, el: null }); return; }
    let at = isNode(v) && v.key != null ? byKey.get(`${v.tag}|${v.key}`) : i;
    if (at === undefined || used.has(at) || !old[at] || !alike(old[at].v, v)) at = -1;
    if (at < 0) { next.push({ v, el: create(v, svg) }); return; }
    used.add(at);
    const o = old[at];
    if (!isNode(v)) { if (String(o.v) !== String(v)) o.el.nodeValue = String(v); } else if (o.v !== v) patch(o.el, o.v, v, svg);
    next.push({ v, el: o.el });
  });
  old.forEach((o, i) => { if (o.el && !used.has(i)) { gone(o); o.el.remove(); } });
  let spot = null; // 뒤에서부터 자리를 맞춥니다
  for (let i = next.length - 1; i >= 0; i--) {
    const c = next[i].el;
    if (!c) continue;
    if (c.parentNode !== el || c.nextSibling !== spot) el.insertBefore(c, spot);
    spot = c;
  }
  el._kids = next;
}

function gone(o) {
  if (!isNode(o.v)) return;
  for (const c of o.el._kids || []) if (c.el) gone(c);
  o.v.props.gone?.(o.el);
}

function create(v, svg) {
  if (!isNode(v)) return document.createTextNode(String(v));
  const inSvg = svg || v.tag === 'svg', el = inSvg ? document.createElementNS(SVG, v.tag) : document.createElement(v.tag);
  if (v.tag !== 'select') setProps(el, {}, v.props);
  patchKids(el, v.kids, inSvg && v.tag !== 'foreignObject');
  if (v.tag === 'select') setProps(el, {}, v.props); // 고를 것이 들어간 뒤에 값을 정합니다
  if (v.props.made || v.props.autofocus) fresh.push([el, v]);
  return el;
}

function patch(el, a, b, svg) {
  const inSvg = svg || b.tag === 'svg';
  if (b.tag !== 'select') setProps(el, a.props, b.props);
  patchKids(el, b.kids, inSvg && b.tag !== 'foreignObject');
  if (b.tag === 'select') setProps(el, a.props, b.props);
  b.props.drawn?.(el);
}

const SKIP = new Set(['key', 'made', 'gone', 'drawn', 'autofocus']);
function setProps(el, a, b) {
  for (const k in a) if (!(k in b)) setProp(el, k, a[k], undefined);
  for (const k in b) if (a[k] !== b[k] || k === 'style') setProp(el, k, a[k], b[k]);
  // 입력할 때마다 상태에 적어 두는 칸은, 상태와 화면이 다르면 상태를 따릅니다(보낸 뒤 비우기 등).
  if ('value' in b && (b.oninput || b.onchange)) setProp(el, 'value', null, b.value);
  if ('checked' in b) setProp(el, 'checked', null, b.checked);
}

function setProp(el, k, was, v) {
  if (SKIP.has(k)) return;
  if (k.startsWith('on')) {
    const type = k.slice(2);
    if (!el._on) el._on = {};
    if (!(type in el._on)) el.addEventListener(type, (e) => el._on[type]?.call(el, e), type === 'wheel' || type === 'touchmove' ? { passive: false } : undefined);
    el._on[type] = v;
  } else if (k === 'style') { // 보안 설정이 style 글을 막으므로 속성마다 따로 넣습니다
    for (const s in was || {}) if (!v || !(s in v)) el.style.setProperty(s, '');
    for (const s in v || {}) if (!was || was[s] !== v[s]) el.style.setProperty(s, v[s] == null ? '' : String(v[s]));
  } else if (LIVE.has(k) && el.tagName !== 'OPTION') {
    const want = k === 'value' ? String(v ?? '') : !!v;
    if (el[k] !== want) el[k] = want;
  } else if (v == null || v === false) el.removeAttribute(k);
  else el.setAttribute(k, v === true ? '' : String(v));
}
