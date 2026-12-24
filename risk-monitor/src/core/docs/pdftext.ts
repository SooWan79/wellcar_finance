// PDF에서 꺼낸 글자 조각을 사람이 읽는 줄로 되돌린다. 서버와 브라우저가 함께 쓴다.

interface Piece { str: string; transform: number[]; width: number; height: number }

/** 같은 높이에 있는 조각을 왼쪽부터 이어 붙인다. 칸 사이가 벌어진 곳은 넓은 빈칸으로 남겨 표의 열을 알아볼 수 있게 한다 */
export function linesOf(items: readonly unknown[]): string {
  const pieces = (items as Partial<Piece>[]).filter((i): i is Piece => typeof i.str === 'string' && i.str.trim() !== '' && Array.isArray(i.transform));
  const size = (p: Piece) => Math.abs(p.transform[3]) || p.height || 10;
  pieces.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
  const rows: Piece[][] = [];
  for (const p of pieces) {
    const row = rows.at(-1);
    if (row && Math.abs(row[0].transform[5] - p.transform[5]) < Math.max(size(row[0]), size(p)) * 0.5) row.push(p); else rows.push([p]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.transform[4] - b.transform[4]);
    let out = '';
    let end = 0;
    for (const p of row) {
      const gap = p.transform[4] - end;
      if (out) out += gap > size(p) * 1.5 ? '   ' : gap > size(p) * 0.15 ? ' ' : '';
      out += p.str.trim();
      end = p.transform[4] + p.width;
    }
    return out;
  }).join('\n');
}

export function pdfProblem(e: unknown): string {
  const name = e instanceof Error ? e.name : '';
  if (name === 'PasswordException') return '비밀번호가 걸린 PDF입니다. 비밀번호를 풀고 다시 올려 주세요.';
  return 'PDF를 읽지 못했습니다. 파일이 깨지지 않았는지 확인해 주세요.';
}
