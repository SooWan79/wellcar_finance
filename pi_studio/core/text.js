// 글자 폭과 줄 나누기. 화면 밖(서버, 파일 내보내기)에서도 같은 자리에서 줄을 바꾸도록, 화면 글꼴(IBM Plex Sans KR)의 폭을 표로 갖고 셈합니다.
// 표는 공백부터 ~까지, 1000분의 1 em입니다.
const REGULAR = [236, 284, 419, 713, 598, 927, 694, 242, 335, 335, 450, 600, 272, 399, 272, 383, 600, 600, 600, 600, 600, 600, 600, 600, 600, 600, 292, 292, 600, 600, 600, 477, 891, 641, 653, 621, 671, 583, 559, 695, 707, 400, 510, 634, 501, 812, 707, 708, 606, 708, 640, 581, 572, 678, 609, 891, 613, 593, 580, 317, 383, 317, 600, 565, 600, 534, 580, 503, 580, 549, 324, 528, 568, 250, 250, 527, 272, 873, 568, 560, 580, 580, 367, 487, 351, 568, 492, 768, 507, 499, 464, 343, 314, 343, 600];
const SEMIBOLD = [236, 309, 471, 656, 600, 960, 713, 260, 337, 337, 556, 600, 299, 402, 299, 437, 600, 600, 600, 600, 600, 600, 600, 600, 600, 600, 319, 319, 600, 600, 600, 493, 899, 672, 663, 642, 689, 600, 577, 712, 719, 423, 545, 678, 521, 816, 719, 712, 641, 712, 664, 611, 580, 690, 638, 949, 655, 632, 599, 329, 437, 329, 600, 559, 600, 559, 600, 513, 600, 558, 350, 545, 588, 276, 276, 562, 294, 888, 588, 563, 600, 600, 393, 499, 374, 588, 524, 819, 544, 524, 502, 363, 376, 363, 600];
const MARKS = { '·': 326, '‘': 273, '’': 273, '“': 475, '”': 475, '…': 803, '›': 333, '→': 820, '•': 396, '×': 600, '°': 468 };

function em(ch, bold) {
  const c = ch.codePointAt(0);
  if (c >= 32 && c < 127) return (bold ? SEMIBOLD : REGULAR)[c - 32];
  return MARKS[ch] || (c >= 0x3131 && c <= 0xd7a3 && !(c >= 0x4e00 && c <= 0x9fff) ? 892 : c > 0x2e7f ? 1000 : 620);
}
export const textWidth = (s, size = 11.5, weight = 400) => [...String(s || '')].reduce((w, ch) => w + em(ch, weight >= 600), 0) * size / 1000;

// 받은 파일을 여는 컴퓨터에 이 글꼴이 없으면 조금 더 넓은 글꼴이 쓰이므로, 줄을 나눌 때는 여유를 둡니다.
const SPARE = 1.035;

// 낱말 사이에서 줄을 바꾸고, 한 낱말이 한 줄보다 길면 글자 사이에서 자릅니다. 넘치면 마지막 줄을 …로 끝냅니다.
export function wrap(text, room, size = 12, max = 2) {
  const width = room / SPARE;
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
