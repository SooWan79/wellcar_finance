// 화면의 글과 모양이 지키는 약속. 화면을 띄우지 않고 소스를 읽어 본다. 눌렀을 때의 움직임은 tests/ui가 본다.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { TOPICS } from '../src/core/agent/widgets.ts';
import { movedPage } from '../src/web/lib/pages.ts';

const SRC = join(import.meta.dirname, '../src');
/** 주석을 뺀 소스. 경로는 src 아래로 적는다 */
const files = (dir: string, end: RegExp): { file: string; text: string }[] => readdirSync(join(SRC, dir), { recursive: true }).map(String).filter((f) => end.test(f))
  .map((f) => ({ file: `${dir}/${f}`, text: readFileSync(join(SRC, dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1') }));
const CSS = files('web', /\.css$/);
const WEB = files('web', /\.tsx?$/);
const ALL = [...WEB, ...files('core', /\.ts$/), ...files('server', /\.ts$/)];
const web = WEB.map((f) => f.text).join('\n');
/** 화면에 그 이름의 단추나 메뉴, 제목이 있는지. 글에서 따옴표로 부른 것은 뒤에 조사가 붙으므로 세지 않는다 */
const onScreen = (name: string): boolean => {
  const x = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`>${x}<|"${x}"|\`${x}\`|'${x}'(?![을를이가은는에과와로으의])`).test(web);
};
/** 이름에 맞는 규칙을 모두 이은 것 */
const rule = (selector: string): string => CSS.flatMap((f) => [...f.text.matchAll(/([^{}]+)\{([^{}]*)\}/g)]).filter((m) => m[1].trim() === selector).map((m) => m[2]).join(' ');

test('글자 크기는 rem으로 적어 브라우저에서 키운 크기를 따른다', () => {
  const px: string[] = [];
  for (const { file, text } of CSS) for (const [, sel, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    // 차트 안의 글자는 svg 좌표와 함께 계산한다
    if (/(font-size:|font:)[^;]*\dpx/.test(body) && sel.trim() !== '.chart text') px.push(`${file} ${sel.trim()}`);
  }
  for (const { file, text } of WEB) if (/fontSize: ?['"]?\d+(px|\b(?!\.?\d*rem))/.test(text)) px.push(file);
  assert.deepEqual(px, []);
});

test('글에서 누르라고 부르는 이름은 화면에 있다', () => {
  const called = ALL.flatMap(({ file, text }) => [
    ...[...text.matchAll(/'([가-힣A-Za-z0-9 ,]{2,24})'(?:을|를) (?:눌러|누르|고르)/g)].map((m) => [file, m[1]]),
    ...[...text.matchAll(/'([가-힣A-Za-z0-9 ,]{2,24})'에서 (?:[가-힣]+ ){0,3}?(?:꺼|켜|고르|골라|바꾸|바꿔|열|'|정하|눌러)/g)].map((m) => [file, m[1]]),
  ]);
  assert.ok(called.length >= 8, `부르는 이름을 ${called.length}개밖에 찾지 못했다`);
  assert.deepEqual(called.filter(([, name]) => !onScreen(name)), []);
});

test('위젯의 설명은 화면에 있는 이름으로 부른다', () => {
  const notes = TOPICS.flatMap((t) => t.widgets).filter((w) => /'/.test(w.note ?? ''));
  assert.ok(notes.length);
  for (const w of notes) for (const [, name] of w.note!.matchAll(/'([^']+)'/g)) assert.ok(onScreen(name), `${w.title}: ${name}`);
});

test('화면에 없는 말로 안내하지 않는다', () => {
  // 화면은 '표 맞추기', '맞춘 표 고치기', '다시 맞추기'라고 부른다
  assert.deepEqual(ALL.filter((f) => /매핑/.test(f.text)).map((f) => f.file), []);
});

test("'위험'은 가장 높은 등급의 이름이라 모든 알림을 뜻하는 말로 쓰지 않는다", () => {
  const said = ALL.flatMap((f) => [...f.text.matchAll(/.{0,12}위험(?:한)? 알림.{0,12}/g)].map((m) => `${f.file}: ${m[0]}`));
  assert.deepEqual(said, []);
});

test('고칠 칸이 있다고 저장 단추를 꺼 두지 않고, 그 수를 적은 화면은 첫 칸으로 데려간다', () => {
  const off = WEB.flatMap((f) => [...f.text.matchAll(/kind="primary"[^>]*disabled=\{([^}]*)\}/g)].filter((m) => /\b(bad|wrong|missing|invalid|errors?|problems)\b/.test(m[1])).map((m) => `${f.file} ${m[1]}`));
  assert.deepEqual(off, []);
  const say = WEB.filter((f) => f.text.includes('<ToFix'));
  assert.ok(say.length >= 14);
  assert.deepEqual(say.filter((f) => !/toFirstError\(/.test(f.text)).map((f) => f.file), []);
});

test('글을 적는 창은 어떻게 닫아도 버릴지 묻는 길을 거친다', () => {
  // 찾거나 거르는 칸은 적는 대로 바로 쓰이고, 열 맞추기의 창은 적은 것을 뒤 화면의 초안에 바로 넣는다
  const free = ['web/pages/kit/index.tsx', 'web/pages/boards/pick.tsx', 'web/pages/alerts/filters.tsx', 'web/pages/connect/columns.tsx', 'web/shell/scope.tsx'];
  const boxes = WEB.filter((f) => !free.includes(f.file)).flatMap((f) => f.text.split(/^(?=(?:export )?function )/m)
    .filter((x) => /<Dialog\b/.test(x) && /<(Input|Area|NumberInput)\b/.test(x)).map((x) => ({ name: `${f.file} ${/function (\w+)/.exec(x)?.[1]}`, x })));
  assert.ok(boxes.length >= 13, `글을 적는 창을 ${boxes.length}개밖에 찾지 못했다`);
  assert.deepEqual(boxes.filter(({ x }) => !/useLeave\(|askDiscard\(/.test(x) || /(<Dialog\b[^>]*onClose|onClick)=\{onClose\}/.test(x)).map((b) => b.name), []);
});

test('목록은 보던 쪽이 없어지면 남은 것의 마지막 쪽으로 옮긴다', () => {
  const at = (page: number, total: number): number | null => movedPage({ page, size: 30, total });
  assert.deepEqual([at(1, 0), at(2, 60), at(1, 8)], [null, null, null]);
  // 2쪽을 보다가 8건뿐인 법인으로 바꿨다. 5쪽을 보다가 마지막 20건을 종결했다. 모두 처리해 하나도 남지 않았다
  assert.deepEqual([at(2, 8), at(5, 120), at(4, 40), at(3, 0)], [1, 4, 2, 1]);
  // 서버가 나눠 주는 목록은 useInPage를 거치고, 화면에서 나누는 목록은 Math.min으로 막는다
  const free = WEB.filter((f) => f.text.includes('<Pager') && f.file !== 'web/pages/kit/index.tsx' && !/useInPage\(|page = Math\.min\(/.test(f.text));
  assert.deepEqual(free.map((f) => f.file), []);
});

test('글자를 키우거나 폭을 줄여도 이름과 단추가 가려지지 않는다', () => {
  // 휴대폰의 아래 메뉴는 글자를 키우면 높아진다. 그 위에 붙는 것은 숫자가 아니라 잰 높이(--nav)로 띄운다
  const fixed = CSS.flatMap((f) => [...f.text.matchAll(/[\s;{](?:scroll-margin-)?bottom: (?:calc\()?([\d.]+)px[^;}]*/g)].filter((m) => Number(m[1]) >= 50).map((m) => `${f.file} ${m[0].trim()}`));
  assert.deepEqual(fixed, []);
  assert.match(web, /setProperty\('--nav'/);
  // 막대 앞의 이름은 자르지 않고 줄을 바꾼다. 상황판의 좁은 표는 이름 칸을 줄여 맨 오른쪽 칸까지 보인다
  assert.doesNotMatch(rule('.hb-label'), /nowrap|ellipsis/);
  assert.match(rule('.bd .table td.wrap'), /min-width: 1\d\dpx/);
  // 여러 건 처리 줄의 규칙이 그 줄에서 연 창의 이름까지 바꾸지 않는다
  assert.equal(rule('.al-bulk strong'), '');
});

test('일하는 동안의 단추는 눌리지만 않을 뿐 초점을 잃지 않는다', () => {
  // disabled로 두면 브라우저가 초점을 버려, 키보드로 쓰는 사람이 화면 맨 앞으로 돌아간다
  const btn = /export function Btn\([\s\S]*?\n\}/.exec(web)?.[0] ?? '';
  assert.match(btn, /busy \? \{[^}]*'aria-disabled': true, onClick/);
  assert.doesNotMatch(btn, /disabled=\{|disabled \|\| busy/);
  // 다음 건으로 넘어가면 누른 단추가 사라진다. 초점을 새 제목으로 옮긴다
  for (const file of ['web/pages/alerts/detail.tsx', 'web/pages/docs/detail.tsx']) assert.match(WEB.find((f) => f.file === file)!.text, /useRefocus\(/);
});

test('한쪽 칸에만 오류가 떠도 옆 칸이 늘어나지 않고, 문장과 표의 링크는 색만으로 알리지 않는다', () => {
  assert.match(rule('.field'), /align-content: start/);
  const [, sel] = CSS.flatMap((f) => [...f.text.matchAll(/([^{}]+)\{([^{}]*text-decoration: underline[^{}]*)\}/g)]).map((m) => [m[2], m[1].trim()]).find(([, s]) => /\bp\b.*\btd\b.*> a/.test(s)) ?? [];
  assert.ok(sel, '문장과 표의 링크에 밑줄을 긋는 규칙이 없다');
  // 표와 카드 속의 짧은 링크도 손가락으로 누를 만큼은 넓다
  assert.ok(CSS.some((f) => /\.table td[^{}]*> a[^{}]*\{[^{}]*min-width: 24px; min-height: 24px/.test(f.text)));
});
