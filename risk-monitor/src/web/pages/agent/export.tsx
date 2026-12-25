// 보고서를 혼자 열리는 HTML 파일 하나로 만든다. 차트는 화면과 같은 부품을 인쇄 폭으로 그려 SVG째 옮겨 담는다.
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { AgentEvidence, AgentReport } from '../../../core/api/contract.ts';
import { dateTimeKo, int, show, won } from '../../../core/format.ts';
import { ChartView, Sev } from '../../ui/index.ts';
import base from '../../base.css?raw';
import tokens from '../../tokens.css?raw';
import ui from '../../ui/ui.css?raw';
import paper from './paper.css?raw';
import { drawable, place, speed } from './text.tsx';

/** A4 안쪽 폭 */
const WIDTH = 700;
/** 인쇄한 문서에 담을 가장 많은 줄 수 */
const ROWS = 60;

function Proof({ e }: { e: AgentEvidence }) {
  const { result, columns, chart } = e.data;
  const right = columns.map((_, k) => result.rows.some((r) => typeof r[k] === 'number'));
  return (
    <figure className="p-proof">
      <figcaption>{e.title}</figcaption>
      {drawable(e) && chart && <ChartView spec={chart} result={result} columns={columns} title={e.title} height={230} />}
      <table className="p-table">
        <thead><tr>{columns.map((c, k) => <th key={k} className={right[k] ? 'r' : undefined}>{c.label}</th>)}</tr></thead>
        <tbody>{result.rows.slice(0, ROWS).map((r, i) => <tr key={i}>{columns.map((c, k) => <td key={k} className={right[k] ? 'r' : undefined}>{show(r[k], c.format)}</td>)}</tr>)}</tbody>
      </table>
      {result.rows.length > ROWS && <p className="p-small">모두 {int(result.rows.length)}행 가운데 처음 {int(ROWS)}행입니다.</p>}
    </figure>
  );
}

function Paper({ r, demo }: { r: AgentReport; demo: boolean }) {
  const { of, left } = place(r);
  return (
    <article className="paper">
      <header>
        <p className="p-small">{r.title}</p>
        <h1>{r.headline}</h1>
        <p>{r.summary}</p>
        <p className="p-small">{r.scope_label}의 자료로 {r.author} 님이 {dateTimeKo(r.created_at)}에 만들었습니다.{demo && ' 가상의 회사 자료로 만든 예시입니다.'}</p>
      </header>
      {r.actions.length > 0 && <section><h2>할 일</h2><table className="p-table p-todo"><thead><tr><th>무엇을</th><th>누가</th><th>언제까지</th></tr></thead><tbody>{r.actions.map((a) => <tr key={a.what}><td>{a.what}</td><td>{a.who}</td><td>{a.when}</td></tr>)}</tbody></table></section>}
      {r.findings.map((f, i) => (
        <section key={i} className="p-finding">
          <h2><Sev value={f.severity} /> {f.title}</h2>
          {f.amount_krw != null && <p className="p-amount">관련 금액 {won(f.amount_krw)}</p>}
          <p>{f.detail}</p>
          {f.alertIds.length > 0 && <p className="p-small">관련 알림 번호: {f.alertIds.join(', ')}</p>}
          {of[i].main && <Proof e={of[i].main!} />}
          {/* 다른 발견에서 이미 실은 표는 되풀이하지 않는다 */}
          {of[i].rest.filter((e) => !of.some((p, k) => p.main === e || (k < i && p.rest.includes(e)))).map((e) => <Proof key={e.id} e={e} />)}
        </section>
      ))}
      {r.limits.length > 0 && <section><h2>이 분석이 보지 못한 것</h2><ul>{r.limits.map((x) => <li key={x}>{x}</li>)}</ul></section>}
      <section><h2>조사한 과정</h2>
        <p className="p-small">목표: {r.goal}</p>
        <ol>{r.steps.map((s) => <li key={s.id}><strong>{s.title}</strong>{s.detail && ` ${s.detail}`}{s.summary && <><br />{s.summary}</>}{s.ms != null && <small> {speed(s.ms)}</small>}</li>)}</ol>
        {left.map((e) => <Proof key={e.id} e={e} />)}
      </section>
      <footer className="p-small">조사한 엔진: {r.engine}. 여기 적힌 건은 확인이 필요한 건이며, 담당자의 확인이 끝나야 결론이 됩니다.</footer>
    </article>
  );
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function reportHtml(r: AgentReport, demo: boolean): string {
  const host = document.createElement('div');
  host.style.cssText = `position:absolute;left:-10000px;top:0;width:${WIDTH}px`;
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<Paper r={r} demo={demo} />));
    // 파일에서는 누를 것이 없으니 버튼을 빼고, SVG는 폭에 맞춰 줄어들게 한다
    host.querySelectorAll('.chart-bar').forEach((b) => { b.querySelector('.chart-table')?.remove(); if (!b.children.length) b.remove(); });
    host.querySelectorAll('.chart svg').forEach((s) => { s.setAttribute('viewBox', `0 0 ${s.getAttribute('width')} ${s.getAttribute('height')}`); s.removeAttribute('tabindex'); s.setAttribute('aria-label', (s.getAttribute('aria-label') ?? '').split('. 화살표')[0]); });
    host.querySelectorAll('.chart > .btn').forEach((b) => b.remove());
    host.querySelectorAll('.heatgrid').forEach((t) => t.setAttribute('aria-label', (t.getAttribute('aria-label') ?? '').split('. 화살표')[0]));
    host.querySelectorAll<HTMLElement>('.chart-plot').forEach((p) => p.removeAttribute('style'));
    host.querySelectorAll('.heatgrid button').forEach((b) => { const s = document.createElement('span'); for (const a of ['class', 'style', 'aria-label']) if (b.hasAttribute(a)) s.setAttribute(a, b.getAttribute(a)!); s.append(...b.childNodes); b.replaceWith(s); });
    return `<!doctype html>\n<html lang="ko" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(r.title)}</title><style>${tokens}\n${base}\n${ui}\n${paper}</style></head><body>${host.innerHTML}</body></html>`;
  } finally { root.unmount(); host.remove(); }
}
