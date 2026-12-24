// 산출물: 엑셀 정의서, 흐름도 그림, 그래프DB 스크립트, 프로젝트 파일
import { h } from '../lib/dom.js';
import { Btn, Empty } from '../parts/bits.js';
import { mapOf } from '../../core/map.js';
import { svgOf } from '../../core/svg.js';
import { pack } from '../../core/port.js';
import { kidIds, levelNames } from '../../core/views.js';
import { processesOf } from '../../core/todo.js';

const clean = (s) => String(s).replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 80);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const picture = (app, map) => svgOf(map, { project: app.g.node('project')?.name || '', levelName: levelNames(app.g)[map.level - 1], date: today() });

// SVG 글을 그림(PNG)으로. 화면 배율의 두 배로 그려 인쇄해도 또렷합니다.
async function toPng(text, scale = 2) {
  const size = /width="([\d.]+)" height="([\d.]+)"/.exec(text), w = Number(size[1]), t = Number(size[2]), k = Math.min(scale, Math.sqrt(120e6 / (w * t)), 16000 / w, 16000 / t);
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('그림을 만들지 못했습니다. SVG로 받아 보세요.')); img.src = url; });
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(t * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('그림이 너무 커서 PNG로 만들지 못했습니다. SVG로 받아 보세요.'))), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}
export async function savePicture(app, kind, map) {
  if (!map) return;
  const text = picture(app, map), name = clean(`${map.title} As-Is 흐름도 L${map.level}`);
  await app.try(async () => app.host.save(`${name}.${kind}`, kind === 'png' ? await toPng(text) : new Blob([text], { type: 'image/svg+xml' })));
}

export function Files(app) {
  const g = app.g, procs = processesOf(g).filter((p) => kidIds(g, p.id).length), s = app.keep(`files:${app.p.id}`, () => ({ unit: '', level: 5, data: true })), name = g.node('project')?.name || app.p.info.name;
  if (!procs.length) return h('main', { class: 'page' }, h('h1', null, '산출물'), Empty({ title: '받을 산출물이 아직 없습니다.' }, h('p', null, '업무를 나누면 엑셀 정의서와 흐름도를 받을 수 있습니다.')));
  const unit = g.is(s.unit, 'Unit') ? s.unit : procs[0].id, json = () => app.host.save(`${clean(name)} ${today()}.json`, new Blob([JSON.stringify(pack(g))], { type: 'application/json' }));
  const map = () => mapOf(g, unit, s.level, { data: s.data }), pick = (k, options, label) => h('select', { class: 'field', 'aria-label': label, value: k === 'unit' ? unit : s[k], onchange: (e) => { s[k] = k === 'level' ? Number(e.target.value) : e.target.value; app.draw(); } }, options.map(([v, n]) => h('option', { key: v, value: v }, n)));
  return h('main', { class: 'page' }, h('h1', null, '산출물'), h('section', null, h('h2', null, '흐름도 그림'), h('div', { class: 'filters' }, pick('unit', procs.map((p) => [p.id, p.name]), '업무'), pick('level', [4, 5, 6, 7].map((l) => [l, `L${l} ${levelNames(g)[l - 1]}`]), '단계'), h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: s.data, onchange: (e) => { s.data = e.target.checked; app.draw(); } }), h('span', null, '데이터 표시'))), h('div', { class: 'acts' }, Btn({ kind: 'main', icon: 'save', onclick: () => savePicture(app, 'png', map()) }, 'PNG 받기'), Btn({ icon: 'save', onclick: () => savePicture(app, 'svg', map()) }, 'SVG 받기'))),
    h('section', null, h('h2', null, '프로젝트 파일'), Btn({ icon: 'save', onclick: json }, 'JSON 받기')));
}
