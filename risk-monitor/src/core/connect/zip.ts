// 엑셀 파일(ZIP)을 푼다. 작은 파일이 엄청나게 부풀어 서버를 멈추게 하는 일을 막으려고 푼 크기를 센다.
import { badRequest } from '../context.ts';

const u16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number): number => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const broken = () => badRequest('엑셀 파일이 깨져 있어 읽지 못했습니다. 엑셀에서 열어 다시 저장한 뒤 올려 주세요.');

export interface Zip { names: string[]; text(name: string): Promise<string | null> }

export function openZip(b: Uint8Array, maxTotal: number): Zip {
  if (b[0] === 0xd0 && b[1] === 0xcf) throw badRequest('암호가 걸려 있거나 옛 형식(xls)인 엑셀입니다. 암호를 풀고 xlsx로 저장한 뒤 올려 주세요.');
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i -= 1) if (u32(b, i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw badRequest('엑셀(xlsx) 파일이 아닙니다.');
  const entries = new Map<string, { method: number; size: number; at: number }>();
  let p = u32(b, end + 16);
  for (let i = u16(b, end + 10); i > 0; i -= 1) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) throw broken();
    const n = u16(b, p + 28);
    entries.set(new TextDecoder().decode(b.subarray(p + 46, p + 46 + n)).replace(/\\/g, '/'), { method: u16(b, p + 10), size: u32(b, p + 20), at: u32(b, p + 42) });
    p += 46 + n + u16(b, p + 30) + u16(b, p + 32);
  }
  let left = maxTotal;
  return {
    names: [...entries.keys()],
    async text(name) {
      const e = entries.get(name);
      if (!e) return null;
      if (e.at + 30 > b.length) throw broken();
      const from = e.at + 30 + u16(b, e.at + 26) + u16(b, e.at + 28);
      const packed = b.subarray(from, from + e.size);
      if (e.method !== 0 && e.method !== 8) throw broken();
      const body = new Blob([packed as BlobPart]).stream();
      const reader = (e.method === 8 ? body.pipeThrough(new DecompressionStream('deflate-raw')) : body).getReader();
      const decoder = new TextDecoder();
      const parts: string[] = [];
      for (;;) {
        // 적힌 크기는 속일 수 있으므로 실제로 푼 양을 센다
        const r = await reader.read().catch(() => { throw broken(); });
        if (r.done) break;
        left -= r.value.length;
        if (left < 0) { await reader.cancel().catch(() => {}); throw badRequest('풀었을 때 크기가 너무 큰 엑셀입니다. 기간을 나눠 여러 파일로 올려 주세요.'); }
        parts.push(decoder.decode(r.value, { stream: true }));
      }
      parts.push(decoder.decode());
      return parts.join('');
    },
  };
}
