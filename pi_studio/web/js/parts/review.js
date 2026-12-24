// 확인, 승인, 수정 요청. 정의 패널과 검토 화면이 함께 씁니다.
import { h, cx } from '../lib/dom.js';
import { Btn, icon, when, day } from './bits.js';
import { COMMENT_KINDS } from '../../core/schema.js';
import { commentsOf, hasOpenFix, statusOf, underIds, dataUnder } from '../../core/views.js';
import { blockersOf } from '../../core/validate.js';

const names = (g, list) => [...new Set(list.map((x) => `‘${g.node(x.id)?.name}’`))];

// 묶음 처리에서 빠진 것은 까닭과 함께 알려 줍니다.
function tell(app, r, done) {
  if (!r) return;
  const { skipped = [] } = r.result || {};
  if (!skipped.length) { if (!r.result?.done) app.toast(`${done}할 것이 없습니다.`); return; }
  const why = new Map();
  for (const s of skipped) why.set(s.why, [...(why.get(s.why) || []), s]);
  app.form({ title: `${r.result.done}건 ${done}, ${skipped.length}건은 남겨 둠`, ok: '', wide: true, body: () => h('dl', { class: 'why-list' }, [...why].map(([k, list]) => [h('dt', { key: k }, `${k} (${list.length}건)`), h('dd', { key: `${k}d` }, `${names(app.g, list).slice(0, 12).join(', ')}${list.length > 12 ? ' 등' : ''}`)])) });
}
export const check = (app, ids, deep) => app.cmd('review.check', { ids, deep }).then((r) => { if (r?.result?.skipped.length || (r && !r.result?.done)) tell(app, r, '확인'); return r; });
export const approve = (app, ids, deep) => app.cmd('review.approve', { ids, deep }).then((r) => { if (r?.result?.skipped.length || (r && !r.result?.done)) tell(app, r, '승인'); return r; });
export const reopen = async (app, ids, deep) => { if (await app.sure('승인 취소', '다시 초안으로 돌아가 현업 확인과 승인을 새로 받아야 합니다.', '승인 취소')) return app.cmd('review.reopen', { ids, deep }); return null; };

export async function askFix(app, id, kind = 'fix') {
  const n = app.g.node(id), v = await app.form({ title: kind === 'fix' ? `‘${n.name}’에서 고칠 것` : `‘${n.name}’에 남길 말`, ok: '남기기', fields: [
    ...(kind === 'fix' ? [] : [{ id: 'kind', label: '종류', type: 'pick', value: 'note', options: [['note', '의견'], ['ask', '질문']] }]),
    { id: 'body', label: kind === 'fix' ? '실제로는 어떻게 하시나요?' : '내용', type: 'area', rows: 4, need: true, hint: kind === 'fix' ? '컨설턴트가 보고 고친 뒤 다시 확인을 부탁드립니다.' : undefined }] });
  return v ? app.cmd('comment.add', { on: id, kind: v.kind || kind, body: v.body }) : null;
}

// 이 항목에 지금 할 수 있는 검토 단추
export function ReviewActs(app, id, { deep = false } = {}) {
  const g = app.g, n = g.node(id), status = statusOf(g, id), all = deep ? [...underIds(g, id), ...dataUnder(g, id).map((d) => d.id)] : [id];
  if (app.locked) return null;
  const open = all.filter((x) => g.node(x).status === 'draft' && !hasOpenFix(g, x)).length, stop = blockersOf(g), ripe = all.filter((x) => g.node(x).status === 'checked' && !hasOpenFix(g, x) && !stop.has(x)).length, sealed = all.filter((x) => g.node(x).status === 'approved').length;
  return h('div', { class: 'review-acts' },
    open ? Btn({ kind: app.lead && ripe ? 'line' : 'main', cls: 'agree', icon: 'check', onclick: () => check(app, [id], deep) }, app.lead ? `현업 확인으로 표시${deep ? ` (${open})` : ''}` : deep ? `남은 ${open}건 모두 맞습니다` : '맞습니다') : null,
    app.lead && ripe ? Btn({ kind: 'main', cls: 'stamp', onclick: () => approve(app, [id], deep) }, `승인${deep ? ` (${ripe})` : ''}`) : null,
    status !== 'approved' || app.lead ? Btn({ icon: 'pen', onclick: () => askFix(app, id) }, '고칠 것이 있습니다') : null,
    app.lead && sealed && (!deep || sealed === all.length) ? Btn({ kind: 'bare', onclick: () => reopen(app, [id], deep) }, '승인 취소') : null,
    !deep && n.status === 'checked' && stop.has(id) && app.lead ? h('p', { class: 'dim small' }, `승인 전에 풀 것: ${stop.get(id)}`) : null);
}

// 누가 언제 확인하고 승인했는지
export function Signed({ node }) {
  if (!node.checkedAt && !node.approvedAt) return null;
  return h('p', { class: 'signed' }, node.checkedAt && h('span', null, `${node.checkedBy} 확인, ${day(node.checkedAt)}`), node.approvedAt && h('span', null, `${node.approvedBy} 승인, ${day(node.approvedAt)}`));
}

// 의견과 수정 요청
export function Comments(app, id, { add = true } = {}) {
  const list = commentsOf(app.g, id);
  return h('div', { class: 'comments' }, list.map((c) => h('div', { key: c.id, class: cx('comment', c.kind, c.done && 'done') },
    h('p', { class: 'comment-head' }, h('b', null, COMMENT_KINDS[c.kind]), `${c.author}, ${when(c.createdAt)}`), h('p', { class: 'comment-body' }, c.body),
    c.done ? h('p', { class: 'dim small' }, `${c.doneBy || c.author} 해결, ${when(c.doneAt || c.createdAt)} `, !app.locked && app.lead && h('button', { type: 'button', class: 'linky', onclick: () => app.cmd('comment.done', { id: c.id, done: false }) }, '다시 열기'))
      : !app.locked && (app.lead || c.author === app.sign || c.kind !== 'fix') && Btn({ icon: 'check', onclick: () => app.cmd('comment.done', { id: c.id, done: true }) }, c.kind === 'fix' ? '고쳤습니다' : '해결'))),
  add && !app.locked && Btn({ kind: 'bare', icon: 'say', onclick: () => askFix(app, id, 'note') }, '의견이나 질문 남기기'));
}
