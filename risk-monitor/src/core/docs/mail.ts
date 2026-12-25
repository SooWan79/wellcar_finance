// 메일 원본(eml)에서 본문과 첨부를 꺼낸다. 문서는 보통 첨부로 오므로 읽을 만한 첨부 하나를 고른다.
import { decodeText } from '../connect/files.ts';
import { htmlText } from './plaintext.ts';

interface Part { type: string; charset: string | null; name: string | null; attached: boolean; data: Uint8Array }
export interface Mail { from: string; subject: string; date: string; text: string; files: { name: string; data: Uint8Array }[] }

const MAX_PARTS = 60;
const MAX_DEPTH = 6;
/** 꾸밈 그림(서명, 로고)은 이보다 작다 */
const MIN_FILE = 200;

const latin = (b: Uint8Array): string => { let s = ''; for (let i = 0; i < b.length; i += 32_768) s += String.fromCharCode(...b.subarray(i, i + 32_768)); return s; };
const bytes = (s: string): Uint8Array => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i += 1) b[i] = s.charCodeAt(i); return b; };
function unbase64(s: string): Uint8Array {
  const t = s.replace(/[^A-Za-z0-9+/]/g, '');
  try { return bytes(atob(t.slice(0, t.length - (t.length % 4 === 1 ? 1 : 0)))); } catch { return new Uint8Array(); }
}
const unquoted = (s: string, head = false): Uint8Array => bytes((head ? s.replace(/_/g, ' ') : s.replace(/[ \t]+(?=\r?\n|$)/g, '').replace(/=\r?\n/g, '')).replace(/=([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))));

function decode(b: Uint8Array, charset: string | null): string {
  // ks_c_5601은 메일 프로그램이 CP949를 부르는 옛 이름이다
  const name = (charset ?? '').toLowerCase().replace(/^ks_c_5601.*|^cp949$|^x-windows-949$/, 'euc-kr');
  if (name) { try { return new TextDecoder(name).decode(b); } catch { /* 모르는 문자셋이면 내용으로 짐작한다 */ } }
  try { return decodeText(b); } catch { return ''; }
}
/** =?UTF-8?B?…?= 모양의 제목과 파일 이름 */
const words = (s: string): string => s.replace(/(\?=)\s+(=\?)/g, '$1$2').replace(/=\?([\w-]{1,40})\?([bq])\?([^?]*)\?=/gi, (_, cs: string, how: string, v: string) => decode(how.toLowerCase() === 'b' ? unbase64(v) : unquoted(v, true), cs));

type Heads = Map<string, string>;
function split(raw: string): { heads: Heads; body: string } {
  const m = /\r?\n\r?\n/.exec(raw);
  const top = m ? raw.slice(0, m.index) : raw;
  const heads: Heads = new Map();
  for (const l of top.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).slice(0, 300)) { const i = l.indexOf(':'); if (i > 0) { const k = l.slice(0, i).trim().toLowerCase(); if (!heads.has(k)) heads.set(k, l.slice(i + 1).trim()); } }
  return { heads, body: m ? raw.slice(m.index + m[0].length) : '' };
}
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function option(head: string, key: string): string | null {
  // RFC 2231: filename*=UTF-8''%EC%98%81…
  const star = new RegExp(`${key}\\*=([\\w-]*)'[^']*'([^;\\s]+)`, 'i').exec(head);
  if (star) return decode(bytes(star[2].replace(/%([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))), star[1] || 'utf-8');
  const m = new RegExp(`(?:^|[;\\s])${key}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(head);
  return m ? words(m[1] ?? m[2]) : null;
}

function walk(raw: string, out: Part[], depth: number): Heads {
  const { heads, body } = split(raw);
  if (out.length >= MAX_PARTS || depth > MAX_DEPTH) return heads;
  const kind = heads.get('content-type') ?? 'text/plain';
  const type = kind.split(';')[0].trim().toLowerCase();
  const mark = type.startsWith('multipart/') ? option(kind, 'boundary') : null;
  if (mark) {
    for (const part of body.split(new RegExp(`(?:^|\\r?\\n)--${escape(mark)}(?:--)?[ \\t]*(?:\\r?\\n|$)`)).slice(1)) if (part.trim()) walk(part, out, depth + 1);
    return heads;
  }
  if (type === 'message/rfc822') { walk(body, out, depth + 1); return heads; }
  const how = (heads.get('content-transfer-encoding') ?? '').toLowerCase();
  const disposition = heads.get('content-disposition') ?? '';
  const name = option(disposition, 'filename') ?? option(kind, 'name');
  out.push({ type, charset: option(kind, 'charset'), name, attached: /^attachment/i.test(disposition) || (!!name && !type.startsWith('text/')), data: how === 'base64' ? unbase64(body) : how === 'quoted-printable' ? unquoted(body) : bytes(body) });
  return heads;
}

export function readMail(b: Uint8Array): Mail {
  const parts: Part[] = [];
  const heads = walk(latin(b), parts, 0);
  const head = (k: string): string => { const v = heads.get(k) ?? ''; return (/[\x80-\xff]/.test(v) ? decode(bytes(v), null) : words(v)).slice(0, 300); };
  const body = parts.filter((p) => !p.attached && p.type === 'text/plain');
  const html = parts.filter((p) => !p.attached && p.type === 'text/html');
  const plain = body.map((p) => decode(p.data, p.charset)).join('\n').trim();
  const text = plain || html.map((p) => htmlText(decode(p.data, p.charset))).join('\n');
  // 첨부로 온 문서가 먼저고, 본문에 끼운 그림은 그다음이다. 같은 부류면 큰 것이 문서일 때가 많다
  const rank = (p: Part): number => (/pdf|spreadsheet|excel|xml/.test(p.type) || /\.(pdf|xlsx|xml)$/i.test(p.name ?? '') ? 0 : p.attached && /^image\//.test(p.type) ? 1 : 2);
  const files = parts.filter((p) => p.attached && p.data.length >= MIN_FILE).sort((x, y) => rank(x) - rank(y) || y.data.length - x.data.length).map((p) => ({ name: (p.name ?? '첨부').slice(0, 200), data: p.data }));
  return { from: head('from'), subject: head('subject'), date: head('date'), text, files };
}
