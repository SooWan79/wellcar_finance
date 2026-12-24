// JSON API 원천. 서버가 대신 요청하므로, 내부망의 다른 서비스를 몰래 부르는 통로가 되지 않게 막는다.
import { lookup as dnsLookup } from 'node:dns';
import type { LookupAddress } from 'node:dns';
import * as http from 'node:http';
import * as https from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { ConnectorConfig, ReadOptions, SourceConnection, SourceRow, SourceValue } from '../../core/connect/types.ts';
import { matches, sampleOf } from '../../core/connect/memory.ts';
import { friendly, sourceError } from './errors.ts';
import { CONNECT_MS, text } from './sql.ts';

// 한 목록에 넣으면 ::ffff:0:0/96 규칙이 모든 IPv4 주소에 걸린다
const [V4, V6] = [new BlockList(), new BlockList()];
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) V4.addSubnet(net, bits, 'ipv4');
// 뒤의 셋은 IPv4 주소를 품은 IPv6 주소다. 안에 내부망 주소를 숨길 수 있어 모두 막는다
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['2002::', 16]] as const) V6.addSubnet(net, bits, 'ipv6');
export const isPrivate = (ip: string): boolean => { const v = isIP(ip); return v === 4 ? V4.check(ip, 'ipv4') : v !== 6 || V6.check(ip, 'ipv6'); };

const refuse = (host: string) => sourceError(`'${host}' 주소는 회사 내부망에 있어 막았습니다. 내부망 API를 써야 하면 서버 관리자가 RM_ALLOW_PRIVATE_REST=1을 켜야 합니다.`);

type Lookup = (host: string, opts: { all: true }, cb: (e: NodeJS.ErrnoException | null, list: LookupAddress[]) => void) => void;
export interface RestDeps {
  /** 접속하면 안 되는 주소인지. 내부망을 허용하면 늘 false */
  blocked: (ip: string) => boolean;
  lookup?: Lookup;
}

const MAX_BODY = 50 * 1024 * 1024;
const MAX_ROWS = 1_000_000;
const MAX_PAGES = 5000;

/** 'data.items'처럼 점으로 이은 자리를 찾는다 */
const dig = (v: unknown, path: string | undefined): unknown => (path ? path.split('.').reduce<unknown>((o, k) => (o != null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), v) : v);

/** 안쪽 객체는 '거래처.이름'처럼 펴고, 목록은 글자로 둔다 */
function flatten(o: Record<string, unknown>, prefix = '', out: SourceRow = {}): SourceRow {
  for (const [k, v] of Object.entries(o)) {
    if (v != null && typeof v === 'object' && !Array.isArray(v) && prefix.split('.').length < 4) flatten(v as Record<string, unknown>, `${prefix}${k}.`, out);
    else out[prefix + k] = v != null && typeof v === 'object' ? JSON.stringify(v) : (v as SourceValue);
  }
  return out;
}

export async function openRest(c: ConnectorConfig, secret: string | null, deps: RestDeps): Promise<SourceConnection> {
  let base: URL;
  try { base = new URL(String(c.url ?? '')); } catch { throw sourceError('기본 주소가 올바르지 않습니다. https://로 시작하는 주소를 적어 주세요.'); }
  if (!/^https?:$/.test(base.protocol)) throw sourceError('http나 https 주소만 쓸 수 있습니다.');
  if (base.username || base.password) throw sourceError('주소 안에 아이디나 비밀번호를 넣지 말고 인증 칸에 적어 주세요.');
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const target = { label: 'REST API', host: base.hostname, port: base.port, user: text(c.user), secret };

  const paths = new Map<string, URL>();
  for (const line of String(c.paths ?? '').split('\n').map((l) => l.trim()).filter(Boolean)) {
    const at = line.indexOf('=');
    const name = (at < 0 ? line : line.slice(0, at)).trim();
    const url = new URL((at < 0 ? line : line.slice(at + 1)).trim().replace(/^\/+/, ''), base);
    // 인증 정보가 다른 서버로 가지 않게 한다
    if (url.origin !== base.origin) throw sourceError(`'${name}'의 경로는 기본 주소 아래여야 합니다.`);
    paths.set(name, url);
  }
  if (!paths.size) throw sourceError('표와 경로를 한 줄 이상 적어 주세요. 예: vendors = vendors');

  const auth: Record<string, string> = {};
  if (secret && c.auth === 'Bearer 토큰') auth.authorization = `Bearer ${secret}`;
  if (secret && c.auth === '아이디와 비밀번호') auth.authorization = `Basic ${Buffer.from(`${c.user ?? ''}:${secret}`).toString('base64')}`;
  if (secret && c.auth === '헤더 열쇠') {
    const name = String(c.header ?? '').trim().toLowerCase();
    if (!/^[a-z0-9-]+$/.test(name) || ['host', 'content-length', 'transfer-encoding', 'connection'].includes(name)) throw sourceError('헤더 이름을 확인해 주세요. 예: X-Api-Key');
    auth[name] = secret;
  }
  if (Object.values(auth).some((v) => /[\r\n]/.test(v))) throw sourceError('토큰에 줄바꿈이 들어 있습니다. 한 줄로 다시 적어 주세요.');

  /** 이름을 찾은 결과를 확인하고 바로 그 주소로 접속한다. 확인한 뒤에 주소가 바뀌는 속임수를 막는다 */
  const lookup = (host: string, opts: { all?: boolean }, cb: (e: Error | null, a?: unknown, family?: number) => void): void => {
    ((deps.lookup ?? dnsLookup) as Lookup)(host, { all: true }, (e, list) => {
      if (e) { cb(e); return; }
      if (list.some((a) => deps.blocked(a.address))) { cb(refuse(host)); return; }
      if (opts.all) cb(null, list); else cb(null, list[0].address, list[0].family);
    });
  };

  const once = (url: URL, headers: Record<string, string>): Promise<{ status: number; location: string | undefined; body: string }> => new Promise((ok, no) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && deps.blocked(host)) { no(refuse(host)); return; }
    const req = (url.protocol === 'https:' ? https : http).request(url, { method: 'GET', headers: { accept: 'application/json', 'user-agent': 'risk-monitor', ...headers }, lookup: lookup as never, agent: false });
    const connect = setTimeout(() => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), CONNECT_MS);
    const whole = setTimeout(() => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), 120_000);
    const stop = () => { clearTimeout(connect); clearTimeout(whole); };
    req.on('socket', (s) => { s.once(url.protocol === 'https:' ? 'secureConnect' : 'connect', () => clearTimeout(connect)); });
    req.on('error', (e) => { stop(); no(e); });
    req.on('response', (res) => {
      clearTimeout(connect);
      const parts: Buffer[] = [];
      let size = 0;
      res.on('data', (b: Buffer) => { size += b.length; if (size > MAX_BODY) req.destroy(sourceError('한 번에 받은 응답이 50MB를 넘습니다. 쪽 나눔을 쓰거나 경로에 기간 조건을 붙여 주세요.')); else parts.push(b); });
      res.on('error', (e) => { stop(); no(e); });
      res.on('end', () => { stop(); ok({ status: res.statusCode ?? 0, location: res.headers.location, body: Buffer.concat(parts).toString('utf8') }); });
    });
    req.end();
  });

  const get = async (from: URL): Promise<unknown> => {
    let url = from;
    for (let hop = 0; hop < 6; hop += 1) {
      let r: Awaited<ReturnType<typeof once>>;
      // 다른 서버로 넘어가면 인증 정보를 보내지 않는다
      try { r = await once(url, url.origin === base.origin ? auth : {}); } catch (e) { throw friendly(e, target); }
      if (r.status >= 300 && r.status < 400 && r.location) {
        url = new URL(r.location, url);
        if (!/^https?:$/.test(url.protocol) || (base.protocol === 'https:' && url.protocol === 'http:')) throw sourceError('API가 안전하지 않은 주소로 넘기려고 해 멈췄습니다.');
        continue;
      }
      if (r.status === 401 || r.status === 403) throw sourceError(`API가 인증을 받아들이지 않았습니다(${r.status}). 인증 방법과 토큰을 확인해 주세요.`);
      if (r.status === 404) throw sourceError(`API에 '${from.pathname}' 경로가 없습니다(404). 경로를 확인해 주세요.`);
      if (r.status === 429) throw sourceError('API가 요청이 너무 많다고 알려 왔습니다(429). 잠시 뒤 다시 해 주세요.');
      if (r.status !== 200) throw sourceError(`API가 오류로 답했습니다(${r.status}). 잠시 뒤 다시 해 보시고, 계속되면 API 담당자에게 알려 주세요.`);
      try { return JSON.parse(r.body.replace(/^\uFEFF/, '')); } catch { throw sourceError('API의 답이 JSON이 아닙니다. 주소와 경로를 확인해 주세요.'); }
    }
    throw sourceError('API가 다른 주소로 여러 번 넘겨 멈췄습니다.');
  };

  const listIn = (body: unknown): SourceRow[] => {
    const list = dig(body, text(c.rows));
    if (!Array.isArray(list)) throw sourceError(c.rows ? `응답의 '${c.rows}' 자리에 목록이 없습니다. 자료 위치를 확인해 주세요.` : '응답이 목록이 아닙니다. 목록이 들어 있는 자리를 자료 위치에 적어 주세요.');
    return list.filter((x) => x != null && typeof x === 'object' && !Array.isArray(x)).map((x) => flatten(x as Record<string, unknown>));
  };

  async function* pages(name: string): AsyncGenerator<SourceRow[]> {
    let url = paths.get(name);
    if (!url) throw sourceError(`연결 설정에 '${name}' 경로가 없습니다.`);
    let total = 0;
    const seen = new Set<string>();
    let last = '';
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      if (c.paging === '쪽 번호') { url = new URL(url); url.searchParams.set(text(c.pageParam) ?? 'page', String(page)); }
      if (seen.has(url.href)) return;
      seen.add(url.href);
      const body = await get(url);
      const rows = listIn(body);
      // 쪽 번호를 모르는 API는 늘 같은 답을 준다. 같은 자료를 끝없이 읽지 않게 멈춘다
      const mark = JSON.stringify([rows.length, rows[0], rows.at(-1)]);
      if (!rows.length || mark === last) return;
      last = mark;
      total += rows.length;
      if (total > MAX_ROWS) throw sourceError('자료가 100만 건을 넘습니다. 경로에 기간 조건을 붙여 주세요.');
      yield rows;
      if (c.paging === '쪽 번호') continue;
      const next = c.paging === '다음 주소' ? dig(body, text(c.nextPath) ?? 'next') : null;
      if (typeof next !== 'string' || !next) return;
      const to: URL = new URL(next, url);
      if (to.origin !== base.origin) throw sourceError('다음 쪽 주소가 다른 서버를 가리켜 멈췄습니다.');
      url = to;
    }
  }

  const first = new Map<string, SourceRow[]>();
  const firstPage = async (name: string): Promise<SourceRow[]> => {
    let rows = first.get(name);
    if (!rows) { rows = []; for await (const r of pages(name)) { rows = r; break; } first.set(name, rows); }
    return rows;
  };

  return {
    async ping() { await firstPage([...paths.keys()][0]); return { version: `REST API(${base.host})` }; },
    tables: async () => [...paths.keys()].map((name) => ({ name, kind: 'table' as const, rows: null })),
    async columns(name) {
      const rows = await firstPage(name);
      return [...new Set(rows.slice(0, 200).flatMap((r) => Object.keys(r)))].map((k) => ({ name: k, type: typeof (rows.find((r) => r[k] != null)?.[k] ?? ''), sample: sampleOf(rows, k) }));
    },
    // 모두 읽어 봐야 알 수 있다
    count: async () => null,
    async* read(name: string, o: ReadOptions) {
      let left = o.limit ?? Infinity;
      for await (const rows of pages(name)) {
        const hit = o.where?.length ? rows.filter((r) => o.where!.every((f) => matches(r, f))) : rows;
        for (let i = 0; i < hit.length && left > 0; i += o.batch) { const part = hit.slice(i, i + Math.min(o.batch, left)); left -= part.length; yield part; }
        if (left <= 0) return;
      }
    },
    close: async () => {},
  };
}
