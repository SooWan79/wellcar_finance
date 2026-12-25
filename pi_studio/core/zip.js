// 여러 파일을 하나로 묶는 ZIP. 엑셀(.xlsx)과 파워포인트(.pptx) 파일의 겉봉투입니다. 브라우저와 Node에서 같이 씁니다.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); } catch { return null; } // 압축을 못 하는 브라우저에서는 그대로 담습니다
}
const fields = (size, list) => { const v = new DataView(new ArrayBuffer(size)); for (const [at, len, value] of list) (len === 4 ? v.setUint32(at, value, true) : v.setUint16(at, value, true)); return new Uint8Array(v.buffer); };

// files: [{ name, data(글이나 바이트), packed(이미 압축된 그림이면 true) }]
export async function zip(files) {
  const enc = new TextEncoder(), body = [], index = [];
  let at = 0;
  for (const f of files) {
    const name = enc.encode(f.name), raw = typeof f.data === 'string' ? enc.encode(f.data) : f.data, small = f.packed ? null : await deflate(raw), data = small && small.length < raw.length ? small : raw;
    const common = (o) => [[o, 2, 20], [o + 2, 2, 0x0800], [o + 4, 2, data === raw ? 0 : 8], [o + 8, 2, 0x21], [o + 10, 4, crc32(raw)], [o + 14, 4, data.length], [o + 18, 4, raw.length], [o + 22, 2, name.length]];
    body.push(fields(30, [[0, 4, 0x04034b50], ...common(4)]), name, data);
    index.push(fields(46, [[0, 4, 0x02014b50], [4, 2, 20], ...common(6), [42, 4, at]]), name);
    at += 30 + name.length + data.length;
  }
  const size = index.reduce((n, p) => n + p.length, 0);
  const parts = [...body, ...index, fields(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, size], [16, 4, at]])];
  const out = new Uint8Array(at + size + 22);
  let to = 0;
  for (const p of parts) { out.set(p, to); to += p.length; }
  return out;
}

// XML에 넣을 수 있는 글로 바꿉니다.
export const xml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
// 부품끼리의 연결표. list: [{ id, type, to }]
export const rels = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((r) => `<Relationship Id="${r.id}" Type="${r.type.includes('/') ? r.type : `${REL}/${r.type}`}" Target="${xml(r.to)}"/>`).join('')}</Relationships>`;
export const types = (list) => `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${list.map(([part, type]) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-${type}+xml"/>`).join('')}</Types>`;
// 파일 정보(제목, 만든 사람, 만든 때)
export const coreProps = ({ title, author, made }) => `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title)}</dc:title><dc:creator>${xml(author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${made}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${made}</dcterms:modified></cp:coreProperties>`;
export const CORE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties';
export const stamp = (d = new Date()) => `${d.toISOString().slice(0, 19)}Z`;
