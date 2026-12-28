// 화면 부품이 중간에 먼저 돌아가는 return 뒤에서 훅을 부르지 않는지 본다. 그러면 처음에는 멀쩡하다가 자료가 들어온 순간 화면 전체가 멈춘다. 타입 점검으로는 잡히지 않는다.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const HOOK = /(?<![\w.'"])use[A-Z]\w*[(<]/;
/** 부품 하나의 몸통에서, 먼저 돌아가는 return 뒤에 부른 훅의 줄. 몸통의 문장은 두 칸 들여 쓴다 */
function late(source: string): string[] {
  const out: string[] = [];
  /** left 앞에서 이미 돌아갈 수 있다. branch 지금 if 묶음 안이다 */
  let name = '', left = false, branch = false;
  for (const [i, line] of source.split('\n').entries()) {
    const head = /^(?:export )?(?:default )?(?:function|const) (\w+)/.exec(line);
    if (head) { name = head[1]; left = branch = false; }
    if (branch && /^ {4}return\b/.test(line)) left = true;
    if (!/^ {2}\S/.test(line)) continue;
    if (left && /^(?:[A-Z]|use[A-Z])/.test(name) && HOOK.test(line.replace(/\/\/.*$/, ''))) out.push(`${i + 1}줄 ${name}: ${line.trim().slice(0, 80)}`);
    branch = /^ {2}(?:if|\} else)\b.*\{$/.test(line);
    if (/^ {2}if ?\(.*\breturn\b/.test(line)) left = true;
  }
  return out;
}
const files = ['src/web', 'src/demo'].flatMap((dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => `${dir}/${f}`));

test('먼저 돌아가는 return 뒤에서 훅을 부르는 화면 부품이 없다', () => {
  assert.ok(files.length > 60);
  assert.deepEqual(files.flatMap((f) => late(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).map((x) => `${f} ${x}`)), []);
});
test('그런 부품이 있으면 찾아낸다', () => {
  assert.equal(late("export function A() {\n  const [x] = useState(0);\n  if (!x) return null;\n  const y = useApi('/a');\n  return y;\n}").length, 1);
  assert.equal(late("function A() {\n  if (!list) return (\n    <p />\n  );\n  const y = useApi<{ items: string[] }>('/a').data ?? [];\n}\nfunction B() {\n  const y = useApi('/a');\n}").length, 1);
  assert.equal(late("function A() {\n  if (!list) {\n    return null;\n  }\n  useEffect(() => {}, []);\n}").length, 1);
  assert.equal(late("function A() {\n  const y = useApi('/a');\n  if (!y) return null;\n  // useApi('/b')\n  return y;\n}").length, 0);
});
