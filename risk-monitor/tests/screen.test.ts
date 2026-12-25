// 화면의 글과 모양이 지키는 약속. 화면을 띄우지 않고 소스를 읽어 본다. 눌렀을 때의 움직임은 tests/ui가 본다.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { TOPICS } from '../src/core/agent/widgets.ts';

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

test('한쪽 칸에만 오류가 떠도 옆 칸이 늘어나지 않고, 문장과 표의 링크는 색만으로 알리지 않는다', () => {
  assert.match(rule('.field'), /align-content: start/);
  const [, sel] = CSS.flatMap((f) => [...f.text.matchAll(/([^{}]+)\{([^{}]*text-decoration: underline[^{}]*)\}/g)]).map((m) => [m[2], m[1].trim()]).find(([, s]) => /\bp\b.*\btd\b.*> a/.test(s)) ?? [];
  assert.ok(sel, '문장과 표의 링크에 밑줄을 긋는 규칙이 없다');
  // 표와 카드 속의 짧은 링크도 손가락으로 누를 만큼은 넓다
  assert.ok(CSS.some((f) => /\.table td[^{}]*> a[^{}]*\{[^{}]*min-width: 24px; min-height: 24px/.test(f.text)));
});
