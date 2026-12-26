// 산출물: 엑셀 정의서, 흐름도(PPT·그림), 그래프DB 스크립트, 프로젝트 파일
import { h } from '../lib/dom.js';
import { Btn, Busy, Empty } from '../parts/bits.js';
import { mapOf } from '../../core/map.js';
import { svgOf } from '../../core/svg.js';
import { bookFile } from '../../core/book.js';
import { deckFile } from '../../core/deck.js';
import { cypherScript } from '../../core/script.js';
import { pack } from '../../core/port.js';
import { kidIds, levelNames } from '../../core/views.js';
import { processesOf } from '../../core/todo.js';
import { StartHere } from './talk.js';

const clean = (s) => String(s).replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 80);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const TYPE = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', svg: 'image/svg+xml', cypher: 'text/plain', json: 'application/json' };

const picture = (app, map) => svgOf(map, { project: app.g.node('project')?.name || '', levelName: levelNames(app.g)[map.level - 1], date: today() });

// PNG에 심을 글꼴. 그림으로 바꿀 때는 화면의 글꼴을 쓸 수 없어서, 한글 글꼴이 없는 컴퓨터에서도 깨지지 않게 그림 안에 함께 넣습니다.
let faces = null;
const fontFaces = () => (faces ||= Promise.all([['Regular', 400], ['SemiBold', 600]].map(async ([name, weight]) => {
  const res = await fetch(new URL(`../../fonts/IBMPlexSansKR-${name}.woff2`, import.meta.url));
  if (!res.ok) throw new Error(name);
  const blob = await res.blob(), url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
  return `@font-face{font-family:'IBM Plex Sans KR';font-weight:${weight};src:url(${url}) format('woff2')}`;
})).then((list) => `<style>${list.join('')}</style>`).catch(() => { faces = null; return ''; })); // 글꼴을 못 읽으면 컴퓨터에 있는 글꼴로 그립니다

// SVG 글을 그림(PNG)으로. 화면 배율의 두 배로 그려 인쇄해도 또렷합니다.
async function toPng(text, scale = 2) {
  const size = /width="([\d.]+)" height="([\d.]+)"/.exec(text), w = Number(size[1]), t = Number(size[2]), k = Math.min(scale, Math.sqrt(120e6 / (w * t)), 16000 / w, 16000 / t);
  const url = URL.createObjectURL(new Blob([text.replace('<defs>', `<defs>${await fontFaces()}`)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { throw new Error('그림을 만들지 못했습니다. SVG로 받아 보세요.'); }
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(t * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('그림이 너무 커서 PNG로 만들지 못했습니다. SVG로 받아 보세요.'))), 'image/png'));
    return { blob, w, h: t };
  } finally { URL.revokeObjectURL(url); }
}
export async function savePicture(app, kind, map) {
  if (!map) return;
  const text = picture(app, map), name = clean(`${map.title} As-Is 흐름도 L${map.level}`);
  await app.try(async () => app.host.save(`${name}.${kind}`, kind === 'png' ? (await toPng(text)).blob : new Blob([text], { type: TYPE.svg })));
}

// 미리 보기는 받을 파일과 똑같은 그림입니다.
const seen = new WeakMap();
const preview = (app, map) => { if (!seen.has(map)) seen.set(map, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(picture(app, map))}`); return seen.get(map); };

export function Files(app) {
  const g = app.g, procs = processesOf(g).filter((p) => kidIds(g, p.id).length), name = g.node('project')?.name || app.p.info.name, names = levelNames(g);
  const s = app.keep(`files:${app.p.id}`, () => ({ book: '', maps: true, talks: false, unit: '', level: 5, data: true, busy: '' }));
  if (!procs.length) return h('main', { class: 'page' }, h('h1', null, '산출물'), Empty({ title: '받을 산출물이 아직 없습니다.' }, h('p', null, '업무를 나누면 엑셀 정의서와 흐름도를 받을 수 있습니다.'), StartHere(app)));
  // 고른 업무가 그 사이 지워졌거나 비워졌으면 목록의 것으로 바꿉니다
  const here = (id) => procs.some((p) => p.id === id);
  if (!here(s.unit)) s.unit = procs[0].id;
  if (!here(s.book)) s.book = '';
  const map = mapOf(g, s.unit, s.level, { data: s.data });
  const pick = (k, options, label) => h('select', { class: 'field', 'aria-label': label, value: s[k], onchange: (e) => { s[k] = k === 'level' ? Number(e.target.value) : e.target.value; app.draw(); } }, options.map(([v, n]) => h('option', { key: v, value: v }, n)));
  const tick = (k, label, hint) => h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: s[k], onchange: (e) => { s[k] = e.target.checked; app.draw(); } }), h('span', null, label, hint && h('small', null, hint)));
  // 만드는 동안 단추를 잠그고 알립니다.
  const make = (kind, work) => async () => {
    if (s.busy) return;
    s.busy = kind; app.draw();
    await new Promise((ok) => setTimeout(ok, 30)); // 안내가 먼저 그려지게
    await app.try(work);
    s.busy = ''; app.draw();
  };
  const save = (title, kind, data) => app.host.save(`${clean(title)}.${kind}`, new Blob([data], { type: TYPE[kind] }));
  const book = async () => {
    const pictures = [];
    if (s.maps) for (const p of procs.filter((x) => !s.book || x.id === s.book)) { const m = mapOf(g, p.id, 5), { blob, w, h: t } = await toPng(picture(app, m), 1.5); pictures.push({ unit: p.id, level: 5, png: new Uint8Array(await blob.arrayBuffer()), w, h: t }); }
    await save(`${s.book ? g.node(s.book).name : name} As-Is 정의서 ${today()}`, 'xlsx', await bookFile(g, { unit: s.book, talks: s.talks, pictures, date: today() }));
  };
  const deck = async () => save(`${g.node(s.unit).name} As-Is 흐름도 ${today()}`, 'pptx', await deckFile(g, s.unit, { level: s.level, data: s.data, date: today() }));
  const Get = (kind, label, work, main) => Btn({ kind: main ? 'main' : 'line', icon: 'save', disabled: !!s.busy, onclick: make(kind, work) }, label);
  const wait = (kind, text) => s.busy === kind && Busy(text);
  return h('main', { class: 'page files' }, h('h1', null, '산출물'),
    h('section', null, h('h2', null, '엑셀 정의서'),
      h('p', { class: 'lead' }, `단위마다 담당, 시스템, Input·공유·Output 데이터, 앞뒤 업무, 문제점, 근거를 L7까지 적은 표입니다. 데이터 정의서, 업무×데이터, 업무 연결, 검증 결과도 시트로 들어갑니다.`),
      h('div', { class: 'filters' }, pick('book', [['', '전체 업무'], ...procs.map((p) => [p.id, p.name])], '정의서에 담을 업무'), tick('maps', '흐름도 그림 넣기'), tick('talks', '인터뷰 원문과 검토 의견 넣기', '현업이 한 말이 그대로 들어갑니다. 밖으로 보낼 파일이면 빼 두세요.')),
      h('div', { class: 'acts' }, Get('xlsx', '엑셀 받기', book, true), wait('xlsx', '정의서를 만들고 있습니다'))),
    h('section', null, h('h2', null, '흐름도'),
      h('p', { class: 'lead' }, 'PPT는 상자와 선을 파워포인트에서 고칠 수 있는 도형으로 만들고, 전체 흐름 한 장과 L4마다 한 장으로 나눕니다. PNG와 SVG는 아래 그림 한 장입니다.'),
      h('div', { class: 'filters' }, pick('unit', procs.map((p) => [p.id, p.name]), '업무'), pick('level', [4, 5, 6, 7].map((l) => [l, `L${l} ${names[l - 1]}`]), '단계'), tick('data', '데이터 표시')),
      map && h('figure', { class: 'preview' }, h('img', { src: preview(app, map), alt: `${map.title} 흐름도 미리 보기` })),
      h('div', { class: 'acts' }, Get('pptx', 'PPT 받기', deck, true), Get('png', 'PNG 받기', () => savePicture(app, 'png', map)), Get('svg', 'SVG 받기', () => savePicture(app, 'svg', map)), wait('pptx', 'PPT를 만들고 있습니다'), wait('png', '그림을 만들고 있습니다'))),
    h('section', null, h('h2', null, '그래프DB 스크립트'),
      h('p', { class: 'lead' }, '따로 쓰는 Neo4j에 이 그래프를 넣는 Cypher 스크립트입니다. 업무, 데이터, 부서, 시스템, 문제점과 그 관계가 들어가고, 인터뷰 원문은 빠집니다.'),
      h('div', { class: 'acts' }, Get('cypher', 'Cypher 받기', () => save(`${name} ${today()}`, 'cypher', cypherScript(g, { pid: app.p.id, date: today() }))))),
    h('section', null, h('h2', null, '프로젝트 파일'),
      h('p', { class: 'lead' }, '프로젝트를 통째로 담습니다. 다른 서버로 옮기거나 보관해 두었다가 프로젝트 목록의 ‘파일 불러오기’로 다시 엽니다. 변경 이력은 들어가지 않습니다.'),
      h('div', { class: 'acts' }, Get('json', 'JSON 받기', () => save(`${name} ${today()}`, 'json', JSON.stringify(pack(g)))))));
}
