// 올린 파일이 무엇인지 내용의 첫 부분으로 알아본다. 이름과 브라우저가 알려 준 형식은 믿지 않는다.
import { badRequest } from '../context.ts';
import { decodeText, extension } from '../connect/files.ts';

export type FileType = 'png' | 'jpeg' | 'webp' | 'gif' | 'pdf' | 'xlsx' | 'csv' | 'txt' | 'eml' | 'xml' | 'html';

/** 다시 내보낼 때 쓰는 형식. inline이 아니면 내려받기로만 준다. html과 xml은 브라우저가 스크립트로 실행할 수 있다 */
export const FILE: Record<FileType, { mime: string; served: string; inline: boolean; label: string }> = {
  png: { mime: 'image/png', served: 'image/png', inline: true, label: '사진(png)' },
  jpeg: { mime: 'image/jpeg', served: 'image/jpeg', inline: true, label: '사진(jpg)' },
  webp: { mime: 'image/webp', served: 'image/webp', inline: true, label: '사진(webp)' },
  gif: { mime: 'image/gif', served: 'image/gif', inline: true, label: '사진(gif)' },
  pdf: { mime: 'application/pdf', served: 'application/pdf', inline: true, label: 'PDF' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', served: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', inline: false, label: '엑셀' },
  csv: { mime: 'text/csv', served: 'application/octet-stream', inline: false, label: 'CSV' },
  txt: { mime: 'text/plain', served: 'text/plain; charset=utf-8', inline: true, label: '글자 파일' },
  eml: { mime: 'message/rfc822', served: 'application/octet-stream', inline: false, label: '메일' },
  xml: { mime: 'text/xml', served: 'application/octet-stream', inline: false, label: 'XML' },
  html: { mime: 'text/html', served: 'application/octet-stream', inline: false, label: 'HTML' },
};
const BY_MIME = new Map(Object.values(FILE).map((f) => [f.mime, f]));
/** 저장된 형식이 목록에 없으면 내려받기로만 준다 */
export const served = (mime: string): { type: string; inline: boolean } => { const f = BY_MIME.get(mime); return f ? { type: f.served, inline: f.inline } : { type: 'application/octet-stream', inline: false }; };

export const isImage = (t: FileType): boolean => FILE[t].mime.startsWith('image/');
const KINDS_HELP = '사진(png, jpg, webp, gif), PDF, 엑셀(xlsx), CSV, 글자 파일, 메일(eml), 전자세금계산서 XML을 올릴 수 있습니다.';

const ascii = (b: Uint8Array, from: number, n: number): string => String.fromCharCode(...b.subarray(from, from + n));

export function sniff(b: Uint8Array, name: string): FileType {
  if (!b.length) throw badRequest('빈 파일입니다. 파일을 다시 골라 주세요.');
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  if (/^GIF8[79]a/.test(ascii(b, 0, 6))) return 'gif';
  // 앞에 다른 글자가 조금 붙은 PDF도 있다
  if (ascii(b, 0, 1024).includes('%PDF-')) return 'pdf';
  if (ascii(b, 4, 4) === 'ftyp') {
    if (/^(hei|hev|mif|msf|avif|avis)/.test(ascii(b, 8, 4))) throw badRequest('아이폰 사진 형식(heic)은 읽지 못합니다. jpg나 png로 바꿔 올려 주세요. 아이폰에서는 설정의 카메라, 포맷에서 "높은 호환성"을 고르면 jpg로 찍힙니다.');
    throw badRequest(`동영상은 읽지 못합니다. ${KINDS_HELP}`);
  }
  if (b[0] === 0xd0 && b[1] === 0xcf) throw badRequest('옛 엑셀(xls), 옛 워드, 한글 문서이거나 암호가 걸린 파일입니다. 엑셀은 xlsx로, 나머지는 PDF로 저장해서 올려 주세요.');
  if (ascii(b, 0, 2) === 'PK') {
    // 압축 목록에는 안에 든 파일 이름이 그대로 적혀 있다
    const tail = ascii(b, Math.max(0, b.length - 60_000), 60_000);
    if (/xl\/workbook\.xml/.test(tail) || extension(name) === 'xlsx') return 'xlsx';
    throw badRequest(/word\/|Contents\/|ppt\//.test(tail) ? '워드, 한글, 파워포인트 문서는 PDF로 저장해서 올려 주세요.' : '압축 파일은 풀어서 문서를 하나씩 올려 주세요.');
  }
  if (b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a) throw badRequest('tif 사진은 읽지 못합니다. jpg나 png로 바꿔 올려 주세요.');
  if (ascii(b, 0, 2) === 'BM' || (ascii(b, 0, 2) === 'MZ') || (b[0] === 0x7f && ascii(b, 1, 3) === 'ELF')) throw badRequest(`읽을 수 없는 형식입니다. ${KINDS_HELP}`);

  let text: string;
  try { text = decodeText(b.subarray(0, 20_000)); } catch { throw badRequest(`읽을 수 없는 형식입니다. ${KINDS_HELP}`); }
  const head = text.replace(/^\ufeff/, '').trimStart();
  if (!head) throw badRequest('빈 파일입니다. 파일을 다시 골라 주세요.');
  // eslint-disable-next-line no-control-regex
  if ((head.slice(0, 4000).match(/[\u0001-\u0008\u000e-\u001f\ufffd]/g) ?? []).length > 10) throw badRequest(`읽을 수 없는 형식입니다. ${KINDS_HELP}`);
  if (head[0] === '<') {
    if (/<svg[\s>]/i.test(head.slice(0, 2000))) throw badRequest('svg 그림은 읽지 못합니다. png나 jpg로 바꿔 올려 주세요.');
    if (/<!doctype html|<html[\s>]|<body[\s>]|<table[\s>]|<div[\s>]|<script[\s>]/i.test(head.slice(0, 5000))) return 'html';
    if (/^<(\?xml|[\w:-]+[\s>/])/i.test(head)) return 'xml';
  }
  const mailHeads = new Set(Array.from(head.split(/\r?\n\r?\n/)[0].matchAll(/^(from|to|subject|date|mime-version|received|message-id|return-path|delivered-to|content-type|reply-to):/gim), (m) => m[1].toLowerCase()));
  if (mailHeads.size >= 3 && (mailHeads.has('from') || mailHeads.has('subject'))) return 'eml';
  if (['csv', 'tsv'].includes(extension(name))) return 'csv';
  return 'txt';
}

// ───────────── 사진 크기 ─────────────

const be16 = (b: Uint8Array, o: number): number => (b[o] << 8) | b[o + 1];
const le16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
const be32 = (b: Uint8Array, o: number): number => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

/** 가로와 세로. 알아낼 수 없으면 null */
export function imageSize(t: FileType, b: Uint8Array): [number, number] | null {
  if (t === 'png' && b.length > 24) return [be32(b, 16), be32(b, 20)];
  if (t === 'gif' && b.length > 10) return [le16(b, 6), le16(b, 8)];
  if (t === 'webp' && b.length > 30) {
    const k = ascii(b, 12, 4);
    if (k === 'VP8X') return [1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16))];
    if (k === 'VP8 ') return [le16(b, 26) & 0x3fff, le16(b, 28) & 0x3fff];
    if (k === 'VP8L') { const n = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return [(n & 0x3fff) + 1, ((n >>> 14) & 0x3fff) + 1]; }
  }
  if (t === 'jpeg') {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [be16(b, i + 7), be16(b, i + 5)];
      i += m === 0xff || (m >= 0xd0 && m <= 0xd9) || m === 1 ? (m === 0xff ? 1 : 2) : 2 + be16(b, i + 2);
    }
  }
  return null;
}
const MAX_PIXELS = 60_000_000;
/** 몇 KB짜리 파일이 펼치면 수 GB가 되는 사진을 막는다 */
export function checkImage(t: FileType, b: Uint8Array): void {
  const s = imageSize(t, b);
  if (!s || !s[0] || !s[1]) throw badRequest('사진 파일이 깨져 있어 읽지 못했습니다. 다시 찍거나 다시 저장해서 올려 주세요.');
  if (s[0] * s[1] > MAX_PIXELS || Math.max(...s) > 20_000) throw badRequest('사진의 가로세로가 너무 큽니다. 6천만 화소보다 작게 줄여서 올려 주세요.');
}

export async function sha256(b: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource));
  return Array.from(h, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** 글자를 읽을 그림의 긴 쪽 화소 수. 이보다 작으면 틀리고, 크면 느려지면서 정확도도 떨어진다 */
export const READ_SIDE = 2000;

export const DOC_LIMIT = 20 * 1024 * 1024;
export function fromBase64(s: string): Uint8Array<ArrayBuffer> {
  const tooBig = () => badRequest('파일 하나는 20MB까지 올릴 수 있습니다. 필요한 쪽만 나누거나 사진 크기를 줄여 올려 주세요.');
  if (s.length > DOC_LIMIT * 1.4) throw tooBig();
  let bin: string;
  try { bin = atob(s.replace(/^data:[^,]*,/, '')); } catch { throw badRequest('파일을 읽지 못했습니다. 다시 올려 주세요.'); }
  if (bin.length > DOC_LIMIT) throw tooBig();
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}
