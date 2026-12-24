// 글자 폭 어림과 줄 나누기. 화면 밖(서버, 파일 내보내기)에서도 같은 자리에서 줄을 바꾸기 위해 글꼴을 재지 않고 셈합니다.
const NARROW = new Set([...'ilI1.,:;|!\'"()[]{}·‘’“” ']);
const wide = (ch) => (ch.charCodeAt(0) > 0x2e7f ? 0.93 : NARROW.has(ch) ? 0.36 : /[A-Z%&@#mwMW]/.test(ch) ? 0.7 : 0.58);
export const textWidth = (s, size = 11.5) => [...String(s || '')].reduce((w, ch) => w + wide(ch) * size, 0);

// 낱말 사이에서 줄을 바꾸고, 한 낱말이 한 줄보다 길면 글자 사이에서 자릅니다. 넘치면 마지막 줄을 …로 끝냅니다.
export function wrap(text, width, size = 12, max = 2) {
  const lines = [];
  let line = '';
  const push = () => { if (line) lines.push(line); line = ''; };
  for (const word of String(text || '').trim().split(/\s+/)) {
    if (textWidth(line ? `${line} ${word}` : word, size) <= width) { line = line ? `${line} ${word}` : word; continue; }
    push();
    if (textWidth(word, size) <= width) { line = word; continue; }
    for (const ch of word) { if (textWidth(line + ch, size) > width) push(); line += ch; }
  }
  push();
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  let last = `${kept[max - 1]} ${lines[max]}`;
  while (last && textWidth(`${last}…`, size) > width) last = last.slice(0, -1);
  kept[max - 1] = `${last.trimEnd()}…`;
  return kept;
}

export const clip = (text, width, size = 12) => wrap(text, width, size, 1)[0] || '';
