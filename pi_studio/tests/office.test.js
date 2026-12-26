// 산출물 파일: 압축 묶음, 엑셀 정의서, PPT 흐름도, Cypher 스크립트, 흐름도의 갈래 이름 자리
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Kit, LEAD } from './helper.js';
import { zip, xml, crc32 } from '../core/zip.js';
import { workbook, sheetNames, colName } from '../core/xlsx.js';
import { Graph, Tx } from '../core/graph.js';
import { bookOf, bookFile } from '../core/book.js';
import { deckOf, deckFile } from '../core/deck.js';
import { cypherScript } from '../core/script.js';
import { mapOf, chipsOf } from '../core/map.js';
import { textWidth } from '../core/text.js';
import { check } from '../core/validate.js';
import { kidIds } from '../core/views.js';
import { processesOf } from '../core/todo.js';
import { demoGraph } from '../demo/seed/index.js';

// ZIP을 목차부터 읽어 파일마다 내용을 돌려줍니다. 검사값(CRC)이 틀리면 멈춥니다.
async function unzip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), end = bytes.length - 22, out = new Map();
  assert.equal(v.getUint32(end, true), 0x06054b50, '끝 표시');
  for (let i = 0, at = v.getUint32(end + 16, true); i < v.getUint16(end + 10, true); i++) {
    assert.equal(v.getUint32(at, true), 0x02014b50);
    const [method, crc, size, n, x, c, from] = [v.getUint16(at + 10, true), v.getUint32(at + 16, true), v.getUint32(at + 20, true), v.getUint16(at + 28, true), v.getUint16(at + 30, true), v.getUint16(at + 32, true), v.getUint32(at + 42, true)];
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + n)), body = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true), raw = bytes.subarray(body, body + size);
    const data = method ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) : raw;
    assert.equal(crc32(data), crc, `${name} 검사값`);
    out.set(name, data);
    at += 46 + n + x + c;
  }
  return out;
}
const texts = async (bytes) => new Map([...(await unzip(bytes))].filter(([n]) => /\.(xml|rels)$/.test(n)).map(([n, d]) => [n, new TextDecoder().decode(d)]));
const plain = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

// 여닫는 태그가 맞는지, 속성이 겹치지 않는지
function wellFormed(name, s) {
  const open = [];
  for (const [, close, tag, attrs, self] of s.replace(/<\?.*?\?>/s, '').matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g)) {
    const keys = [...attrs.matchAll(/([\w:.-]+)="/g)].map((m) => m[1]);
    assert.equal(new Set(keys).size, keys.length, `${name}: ${tag}의 속성이 겹침`);
    if (close) assert.equal(open.pop(), tag, `${name}: 닫는 태그가 다름`); else if (!self) open.push(tag);
  }
  assert.deepEqual(open, [], `${name}: 닫지 않은 태그`);
  assert.equal(s.replace(/<\?.*?\?>/s, '').replace(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g, '').search(/[<>]|&(?!(amp|lt|gt|quot|#\d+);)/), -1, `${name}: 글이 태그로 읽힘`);
}
// 시트의 칸 → 값
const cells = (s) => new Map([...s.matchAll(/<c r="([A-Z]+\d+)"[^>]*?(?:\/>|>(.*?)<\/c>)/gs)].map((m) => [m[1], m[2] ? plain((m[2].match(/<t[^>]*>(.*?)<\/t>/s) || m[2].match(/<v>(.*?)<\/v>/) || ['', ''])[1]) : '']));

test('압축 묶음: 다시 풀면 그대로이고, XML에 넣을 수 없는 글자는 걸러진다', async () => {
  const long = new TextEncoder().encode('가나다 '.repeat(5000)), got = await unzip(await zip([{ name: '한글 이름.txt', data: long }, { name: 'b.bin', data: new Uint8Array([0, 1, 255]), packed: true }, { name: 'empty', data: '' }]));
  assert.deepEqual(got.get('한글 이름.txt'), long);
  assert.deepEqual([...got.get('b.bin')], [0, 1, 255]);
  assert.equal(got.get('empty').length, 0);
  assert.equal(xml('<a & "b">\u0000\u0007\ud83d 끝 😀'), '&lt;a &amp; &quot;b&quot;&gt; 끝 😀');
});

test('엑셀: 등호로 시작하는 글도 수식이 되지 않고, 시트 이름은 규칙에 맞게 다듬는다', async () => {
  const names = sheetNames(['흐름도 A/B: [본사]*?', '흐름도 A/B: [본사]*?', `${'가'.repeat(40)}`, '']);
  assert.ok(names.every((n) => n.length > 0 && n.length <= 31 && !/[\\/?*:[\]]/.test(n)) && new Set(names).size === 4, names.join(' | '));
  assert.deepEqual([0, 25, 26, 701, 702].map(colName), ['A', 'Z', 'AA', 'ZZ', 'AAA']);
  const x = await texts(await workbook({ title: '시험', sheets: [{ name: '표', cols: [10, 10], rows: [['=1+1', 3], [{ v: '@SUM(A1)' }, '+82']] }] })), sheet = x.get('xl/worksheets/sheet1.xml');
  assert.ok(!sheet.includes('<f>'));
  assert.deepEqual([...cells(sheet)], [['A1', '=1+1'], ['B1', '3'], ['A2', '@SUM(A1)'], ['B2', '+82']]);
  for (const [n, s] of x) wellFormed(n, s);
});

test('엑셀 정의서: 단위와 데이터가 빠짐없이 들어가고, 인터뷰 원문은 고를 때만 들어간다', async () => {
  const g = demoGraph(), at = (sheets, name) => sheets.find((s) => s.name === name), body = (s) => s.rows.map((r) => (r.cells || r).map((c) => String(c?.v ?? c ?? '')).join('\t')).join('\n');
  const base = bookOf(g), names = base.sheets.map((s) => s.name);
  assert.deepEqual(names, ['개요', '프로세스 체계', '프로세스 정의서', '업무 연결', '데이터 정의서', '데이터 항목', '업무×데이터', '업무×부서', '시스템', '문제점', '검증 결과']);
  const def = body(at(base.sheets, '프로세스 정의서')), data = body(at(base.sheets, '데이터 정의서'));
  for (const u of g.all('Unit').filter((x) => x.level >= 3)) assert.ok(def.includes(u.name), `정의서에 없음: ${u.name}`);
  for (const d of g.all('Data')) assert.ok(data.includes(d.name), `데이터 정의서에 없음: ${d.name}`);
  const open = check(g).filter((f) => !f.waived);
  assert.ok(body(at(base.sheets, '검증 결과')).split('\n').length >= open.length);
  const said = g.all('Answer').find((a) => a.body.length > 60).body.slice(0, 40), whole = [...(await texts(await bookFile(g)))].map(([, s]) => plain(s)).join('');
  assert.ok(!whole.includes(said), '원문이 새지 않는다');
  const more = bookOf(g, { talks: true }).sheets.map((s) => s.name).filter((n) => !names.includes(n));
  assert.deepEqual(more, ['인터뷰', '검토 의견']);
  assert.ok([...(await texts(await bookFile(g, { talks: true })))].some(([, s]) => plain(s).includes(said)));
});

test('엑셀 정의서: 업무 하나만 고르면 그 업무 것만 담고, 그림을 넣을 수 있다', async () => {
  const g = demoGraph(), [a, b] = processesOf(g), png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const files = await unzip(await bookFile(g, { unit: a.id, pictures: [{ unit: a.id, level: 5, png, w: 900, h: 300 }] })), all = [...files].filter(([n]) => n.endsWith('.xml')).map(([n, d]) => [n, new TextDecoder().decode(d)]);
  for (const [n, s] of all) wellFormed(n, s);
  assert.ok([...files.keys()].some((n) => /^xl\/media\/.*png$/.test(n)));
  const def = all.map(([, s]) => plain(s)).join('');
  assert.ok(def.includes(a.name));
  const mine = new Set(kidIds(g, b.id).map((id) => g.node(id).name)), leaked = [...mine].filter((n) => new RegExp(`<t[^>]*>${n}</t>`).test(def));
  assert.deepEqual(leaked, [], '다른 업무의 L4가 정의서에 섞이지 않는다');
});

test('업무 연결 시트: 같은 목록을 이어서 고쳐도 바로 앞뒤만 짝지어 적는다', () => {
  const g = demoGraph(), risk = g.all('Unit').find((u) => u.level === 3 && u.name.startsWith('리스크')).id, sheets = new Map(bookOf(g, { unit: risk }).sheets.map((s) => [s.name, s])), v = (c) => (c && typeof c === 'object' ? c.v : c);
  const rows = sheets.get('업무 연결').rows.slice(4).map((r) => (Array.isArray(r) ? r : r.cells).map(v)), of = (from, to) => rows.find((r) => r[1].endsWith(from) && r[4].endsWith(to));
  assert.deepEqual([of('관찰 신호 다시 보기', '위험 점수 매기기')[6], of('관찰 신호 다시 보기', '위험 점수 매기기')[8]], ['이어짐', '신호 목록']);
  for (const [a, b] of [['위험 점수 매기기', '신호 목록 합치기'], ['신호 목록 합치기', '주간 센싱 보고서 작성'], ['종결 표시', '관련 신호 고르기']]) assert.equal(of(a, b), undefined, `${a} → ${b}`);
  assert.ok(rows.length < 60, `${rows.length}줄`);
  const systems = sheets.get('시스템').rows.slice(4).map((r) => r.map(v));
  for (const r of systems) assert.equal(r[1], r[2] ? r[2].split('\n').filter((x) => !x.startsWith('[')).length : 0, `${r[0]}: 적힌 업무 수가 목록과 같다`);
});

test('흐름도의 데이터: 많아서 줄여 적어도 받는 것과 만드는 것이 모두 보인다', () => {
  const k = new Kit(), l3 = k.path('경영 > 기획 > 계획'), [a, b] = k.kids(l3, ['취합', '보고']);
  for (let i = 1; i <= 7; i++) k.io(a, 'in', `받은 자료 ${i}`);
  k.io(a, 'share', '계정 기준표'); k.io(a, 'out', '취합 파일'); k.io(b, 'in', '취합 파일'); k.io(b, 'out', '보고서');
  const chips = (id) => mapOf(k.g, l3, 4, { data: true }).boxes.find((x) => x.id === id).chips.map((c) => [c.dir, c.name]);
  assert.deepEqual(chips(a), [['in', '받은 자료 1'], ['in', '받은 자료 2'], ['share', '계정 기준표'], ['out', '취합 파일'], ['more', '외 5개']]);
  assert.deepEqual(chips(b), [['in', '취합 파일'], ['out', '보고서']], '다 적을 수 있으면 다 적는다');
  const g = demoGraph();
  for (const p of processesOf(g)) for (const x of mapOf(g, p.id, 5, { data: true }).boxes) if (x.chips?.some((c) => c.dir === 'more')) for (const dir of ['in', 'out']) if (chipsOf(g, x.id).some((c) => c.dir === dir)) assert.ok(x.chips.some((c) => c.dir === dir), `${x.name}: ${dir}`);
});

test('PPT 첫 장에는 언제 시작해 무엇이 되면 끝나는지 적는다', () => {
  const g = demoGraph(), of = (name) => g.all('Unit').find((u) => u.level === 3 && u.name.startsWith(name)).id, [plan] = deckOf(g, of('연간')).slides;
  assert.equal(plan.note, '시작: 매년 9월 첫째 주, 중장기 전략이 확정되면. 끝: 이사회가 승인한 예산이 ERP에 등록되고 합계가 맞으면.');
  assert.match(deckOf(g, of('리스크')).slides[0].note, /^시작: 매주 월요일 아침\. 급한 신호는 들어오는 대로\. 끝: /);
  const k = new Kit(), l3 = k.path('경영 > 기획 > 계획');
  k.kids(l3, ['취합']);
  assert.equal(deckOf(k.g, l3).slides[0].note, 'As-Is 전체 흐름 (L4 서브프로세스)');
});

test('PPT 흐름도: 전체 한 장과 L4마다 한 장, 선은 상자에 붙어 있다', async () => {
  const g = demoGraph();
  for (const p of processesOf(g)) {
    const deck = deckOf(g, p.id, { level: 6 }), x = await texts(await deckFile(g, p.id, { level: 6 })), slides = [...x].filter(([n]) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    assert.equal(deck.slides.length, 1 + kidIds(g, p.id).length);
    assert.equal(slides.length, deck.slides.length);
    for (const [n, s] of x) wellFormed(n, s);
    let joined = 0;
    for (const [n, s] of slides) {
      const ids = [...s.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1]);
      assert.equal(new Set(ids).size, ids.length, `${n}: 도형 번호가 겹침`);
      for (const [, id] of s.matchAll(/<a:(?:st|end)Cxn id="(\d+)"/g)) { joined++; assert.ok(ids.includes(id), `${n}: 없는 상자에 이어진 선`); }
    }
    assert.ok(joined > 20);
  }
});

test('PPT 흐름도: 조건 이름은 두 줄로 접히지 않고, 선을 덮을 때만 바탕을 깐다', async () => {
  const g = demoGraph(), of = (name) => processesOf(g).find((p) => p.name.startsWith(name)).id, seen = { plain: 0, over: 0 };
  for (const id of [of('연간 사업계획'), of('ESG')]) for (const [n, s] of await texts(await deckFile(g, id))) {
    if (!/^ppt\/slides\/slide\d+\.xml$/.test(n)) continue;
    for (const [part] of s.matchAll(/<p:sp>(?:(?!<\/p:sp>).)*name="조건"(?:(?!<\/p:sp>).)*<\/p:sp>/gs)) {
      assert.match(part, /<a:bodyPr wrap="none"/);
      const look = part.slice(part.indexOf('<p:spPr>'), part.indexOf('</p:spPr>'));
      seen[look.includes('<a:solidFill>') ? 'over' : 'plain']++;
    }
  }
  assert.ok(seen.plain > 10, `바탕 없는 것 ${seen.plain}개`);
  assert.ok(seen.plain > seen.over, JSON.stringify(seen));
});

test('Cypher 스크립트: 다시 실행해도 겹치지 않는 문장이고, 따옴표와 줄바꿈이 문장을 깨지 않는다', () => {
  const k = new Kit(), u = k.path('경영 > 기획 > 계획');
  k.do(LEAD, 'unit.set', { id: u, props: { name: '계획" }) DETACH DELETE n; //', detail: '첫 줄\n둘째 줄\\ 끝' }, was: {} });
  const text = cypherScript(k.g, { pid: 'p"1' }), rows = text.split('\n').filter((l) => l.startsWith('  {'));
  assert.ok(rows.some((l) => l.includes('"계획\\" }) DETACH DELETE n; //"') && l.includes('"첫 줄\\n둘째 줄\\\\ 끝"')), '한 줄 안에 그대로 담긴다');
  assert.ok(text.includes('pid: "p\\"1"'));
  const demo = cypherScript(demoGraph(), { pid: 'demo' });
  assert.ok(!/\bCREATE \(/.test(demo) && /MERGE \(n:Unit/.test(demo) && /MERGE \(a\)-\[r:NEXT\]->\(b\)/.test(demo));
  assert.ok(!demo.includes(':Interview') && !demo.includes(':Answer') && !demo.includes(':Comment'));
  assert.ok(cypherScript(demoGraph(), { talks: true }).includes(':Answer'));
});

test('흐름도의 갈래 이름은 상자, 데이터 표시, 다른 이름을 가리지 않는다', () => {
  const g = demoGraph(), hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, bad = [];
  let seen = 0;
  for (const u of g.all('Unit').filter((x) => x.level === 3 || x.level === 4)) for (let level = u.level + 1; level <= 7; level++) {
    const map = mapOf(g, u.id, level), put = [];
    for (const l of map?.lines || []) {
      if (!l.labelAt) continue;
      seen++;
      const r = { x: l.labelAt.x, y: l.labelAt.y - 9, w: textWidth(l.label), h: 11 };
      if (put.some((q) => hit(q, r)) || map.boxes.some((b) => hit(r, { x: b.x, y: b.y, w: b.w, h: b.h + b.below }))) bad.push(`${u.name} L${level}: ${l.label}`);
      put.push(r);
    }
  }
  assert.ok(seen > 80);
  assert.deepEqual(bad, []);
});

test('아직 나누지 않은 업무를 고르면 까닭을 알려 준다', () => {
  const g = demoGraph(), k = g.all('Unit').find((u) => u.level === 3).id, tx = new Tx(g);
  const empty = tx.add('Unit', { name: '새로 만든 업무', level: 3 });
  assert.throws(() => bookOf(g, { unit: empty }), /‘새로 만든 업무’는 아직 나누지 않아/);
  assert.throws(() => bookOf(new Graph()), /아직 나눈 업무가 없어/);
  assert.ok(bookOf(g, { unit: k }).sheets.length > 5);
});
