// 사용자, 설정, 작업 기록
import type { AppContext } from '../context.ts';
import { badRequest, conflict, notFound } from '../context.ts';
import type { AuditItem, EntityNode, Page, Settings, UserRow } from '../api/contract.ts';
import { CONNECTOR_KINDS } from '../connect/kinds.ts';
import { weakPassword } from '../auth/password.ts';
import type { Db, Params } from '../db/types.ts';
import { TABLE } from '../dict/tables.ts';
import { dec, josa } from '../format.ts';
import { llmSetting } from '../llm/use.ts';
import { allowedCodes, entityTree } from '../scope.ts';
import { getSetting, setSetting } from '../sys/schema.ts';
import type { Role, Severity, User } from '../types.ts';
import { ROLE_LABEL, SEVERITY_LABEL } from '../types.ts';
import { nextDetect } from './detectors.ts';
import { dropHidden } from './notifications.ts';
import { takingCodes } from './notify.ts';
import { scopeText } from './session.ts';
import { listUsers, toUser, userNames } from './users.ts';

const LINE_BREAK = /[\u0000-\u001f]/; // eslint-disable-line no-control-regex
function line(v: string | null | undefined, label: string, max: number): string {
  const s = v?.trim();
  if (!s) throw badRequest(`${josa(label, '을', '를')} 적어 주세요.`);
  if (s.length > max || LINE_BREAK.test(s)) throw badRequest(`${josa(label, '은', '는')} 줄바꿈 없이 ${max}자 안으로 적어 주세요.`);
  return s;
}
const change = (from: string, to: string): string => `${from}에서 ${josa(to, '으로', '로')}`;

// ───────────── 사용자 ─────────────

export interface UserInput { login?: string; name?: string; title?: string | null; role?: Role; scope?: string[]; active?: boolean }

/** 데모에서 처음 들어가는 관리자. 이 사람이 막히면 데모를 되돌릴 사람이 없다 */
const DEMO_ADMIN = 'admin';

function cleanLogin(ctx: AppContext, v: string | undefined, self: string | null): string {
  const login = line(v, '아이디', 50);
  if (!/^[A-Za-z0-9._@-]{3,50}$/.test(login)) throw badRequest('아이디는 영문, 숫자, 점, 밑줄, 붙임표, @만 써서 3자 이상으로 정해 주세요.');
  // 로그인할 때 대소문자를 가리지 않으므로 여기서도 가리지 않는다
  if (ctx.sys.get('SELECT 1 FROM users WHERE lower(login) = lower(:login) AND id IS NOT :self', { login, self })) throw conflict('이미 쓰고 있는 아이디입니다.');
  return login;
}

/** 관리자는 언제나 모든 법인을 본다. 이미 지워진 법인 코드는 조용히 뺀다 */
function cleanScope(ctx: AppContext, role: Role, scope: string[] | undefined, was: string[]): string[] {
  if (role === 'admin' || scope?.includes('*')) return ['*'];
  const known = new Set(entityTree(ctx.mart).map((e) => e.entity_code));
  const want = [...new Set(scope ?? [])];
  const wrong = want.find((c) => !known.has(c) && !was.includes(c));
  if (wrong) throw badRequest(`${wrong.slice(0, 20)} 법인을 찾을 수 없습니다. 목록에서 다시 골라 주세요.`);
  const out = want.filter((c) => known.has(c));
  if (!out.length) throw badRequest('볼 수 있는 법인을 한 곳 이상 골라 주세요.');
  return out;
}

function rowOf(ctx: AppContext, u: User): UserRow {
  const r = ctx.sys.get<{ last_login_at: string | null; has: number }>("SELECT last_login_at, coalesce(pass_hash, '') <> '' AS has FROM users WHERE id = :id", { id: u.id });
  return { ...u, scope_label: scopeText(ctx, u) || '볼 수 있는 법인 없음', last_login_at: r?.last_login_at ?? null, has_password: r?.has === 1 };
}
export const userRows = (ctx: AppContext): UserRow[] => listUsers(ctx.sys).map((u) => rowOf(ctx, u));

/** 멈춘 사용자도 찾는다 */
function anyUser(ctx: AppContext, id: string): User {
  const r = ctx.sys.get('SELECT * FROM users WHERE id = :id', { id });
  if (!r) throw notFound('찾는 사용자가 없습니다.');
  return toUser(r);
}

export async function createUser(ctx: AppContext, input: UserInput & { password: string }): Promise<UserRow> {
  const role = input.role ?? 'entity';
  const check = () => ({ login: cleanLogin(ctx, input.login, null), name: line(input.name, '이름', 50), title: input.title?.trim() ? line(input.title, '직책', 50) : null, scope: cleanScope(ctx, role, input.scope, []) });
  const weak = weakPassword(input.password, check().login);
  if (weak) throw badRequest(weak);
  const hash = await ctx.hashPassword(input.password);
  const id = ctx.newId('user');
  ctx.sys.tx(() => {
    // 비밀번호를 섞는 사이에 같은 아이디가 생겼을 수 있어 다시 본다
    const v = check();
    ctx.sys.run('INSERT INTO users (id, login, name, title, role, scope, pass_hash, active, created_at) VALUES (:id, :login, :name, :title, :role, :scope, :hash, 1, :at)', { ...v, scope: JSON.stringify(v.scope), id, role, hash, at: ctx.now() });
  });
  return rowOf(ctx, anyUser(ctx, id));
}

/** 이제 맡을 수 없는데 이 사람 앞으로 남은 일. 누구에게 넘길지는 사람이 정해야 하므로 옮기지 않고 몇 건인지만 센다 */
function leftBehind(ctx: AppContext, u: User): UserRow['left'] {
  const p = { id: u.id, codes: JSON.stringify(takingCodes(entityTree(ctx.mart), u)) };
  const count = (db: Db, from: string): number => Number(db.get<{ n: number }>(`SELECT count(*) AS n FROM ${from} AND entity_code NOT IN (SELECT value FROM json_each(:codes))`, p)?.n ?? 0);
  const left = { alerts: count(ctx.mart, "risk_alerts WHERE assignee_id = :id AND status <> '종결'"), risks: count(ctx.sys, "pool_items WHERE owner_id = :id AND status = '적용'") };
  return left.alerts || left.risks ? left : undefined;
}

/** changes는 작업 기록에 남길 바뀐 항목. 바뀐 것이 없으면 비어 있다 */
export function updateUser(ctx: AppContext, by: User, id: string, input: UserInput): { row: UserRow; changes: Record<string, string> } {
  const { old, next } = ctx.sys.tx(() => {
    const old = anyUser(ctx, id);
    const role = input.role ?? old.role;
    const sameScope = !input.scope || JSON.stringify(input.scope) === JSON.stringify(old.scope);
    const next: User = {
      id, role, active: input.active ?? old.active,
      login: input.login === undefined || input.login === old.login ? old.login : cleanLogin(ctx, input.login, id),
      name: input.name === undefined ? old.name : line(input.name, '이름', 50),
      title: input.title === undefined ? old.title : input.title?.trim() ? line(input.title, '직책', 50) : undefined,
      scope: sameScope && role === old.role ? old.scope : cleanScope(ctx, role, input.scope ?? old.scope, old.scope),
    };
    if (ctx.demoData && id === DEMO_ADMIN && (next.role !== 'admin' || !next.active)) throw badRequest('가상 자료에서는 이 관리자의 역할과 사용 상태를 바꿀 수 없습니다. 다른 사용자로 해 보세요.');
    if (!next.active && old.active && by.id === id) throw badRequest('자기 자신은 사용 중지할 수 없습니다. 다른 관리자에게 부탁해 주세요.');
    if (old.active && old.role === 'admin' && !(next.active && next.role === 'admin') && !ctx.sys.get("SELECT 1 FROM users WHERE role = 'admin' AND active = 1 AND id <> :id", { id })) throw badRequest('마지막 관리자입니다. 다른 사용자를 관리자로 정한 뒤에 바꿔 주세요.');
    ctx.sys.run('UPDATE users SET login = :login, name = :name, title = :title, role = :role, scope = :scope, active = :active WHERE id = :id', { ...next, title: next.title ?? null, scope: JSON.stringify(next.scope), active: next.active ? 1 : 0 });
    if (!next.active) dropSessions(ctx, id);
    return { old, next };
  });
  const changes: Record<string, string> = {};
  const note = (label: string, a: string, b: string) => { if (a !== b) changes[label] = change(a, b); };
  note('아이디', old.login, next.login);
  note('이름', old.name, next.name);
  note('직책', old.title ?? '없음', next.title ?? '없음');
  note('역할', ROLE_LABEL[old.role], ROLE_LABEL[next.role]);
  note('볼 수 있는 법인', scopeText(ctx, old) || '없음', scopeText(ctx, next) || '없음');
  note('사용 상태', old.active ? '사용' : '중지', next.active ? '사용' : '중지');
  if (changes['볼 수 있는 법인']) dropHidden(ctx, [id]);
  return { row: { ...rowOf(ctx, next), left: changes['역할'] || changes['볼 수 있는 법인'] || changes['사용 상태'] ? leftBehind(ctx, next) : undefined }, changes };
}

const dropSessions = (ctx: AppContext, id: string): void => { ctx.sys.run('DELETE FROM sessions WHERE user_id = :id', { id }); };

export async function resetPassword(ctx: AppContext, id: string, password: string): Promise<User> {
  const weak = weakPassword(password, anyUser(ctx, id).login);
  if (weak) throw badRequest(weak);
  const hash = await ctx.hashPassword(password);
  ctx.sys.tx(() => {
    ctx.sys.run('UPDATE users SET pass_hash = :hash WHERE id = :id', { id, hash });
    dropSessions(ctx, id);
  });
  return anyUser(ctx, id);
}

// ───────────── 설정 ─────────────

export type SettingsInput = Partial<Omit<Settings, 'llm' | 'nextDetectAt'>> & { llm?: Partial<Settings['llm']> };

/** 저장한 값이 없을 때의 값은 그 설정을 쓰는 곳(엔진, 예약 실행, 세션)이 정한 기본값과 같아야 한다 */
export const settingsOf = (ctx: AppContext, full: boolean): Settings => ({
  groupName: getSetting(ctx.sys, 'groupName', '우리 그룹'), alertWindowDays: getSetting(ctx.sys, 'alertWindowDays', 90), detectAt: getSetting<string | null>(ctx.sys, 'detectAt', '06:30'), nextDetectAt: nextDetect(ctx),
  notifySeverity: getSetting<Severity>(ctx.sys, 'notifySeverity', 4), webhookUrl: full ? getSetting<string | null>(ctx.sys, 'webhookUrl', null) : null, llm: llmSetting(ctx), maskPii: getSetting(ctx.sys, 'maskPii', true),
});

/** 서버가 이 주소로 직접 요청을 보내므로 회사 안쪽 시스템을 가리키는 주소는 받지 않는다 */
function cleanWebhook(v: string | null): string | null {
  if (!v?.trim()) return null;
  let u: URL;
  try { u = new URL(v.trim()); } catch { throw badRequest('웹훅 주소는 https://로 시작하는 주소로 적어 주세요.'); }
  if (u.protocol !== 'https:' || u.href.length > 1000) throw badRequest('웹훅 주소는 https://로 시작하는 주소로 적어 주세요.');
  if (u.username || u.password) throw badRequest('웹훅 주소 안에 아이디나 비밀번호를 넣을 수 없습니다.');
  const host = u.hostname.replace(/\.$/, '');
  // 숫자로 된 주소는 URL이 0x7f.1 같은 꼴까지 모두 점 네 개짜리로 바꿔 준다
  if (host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host) || !host.includes('.') || /\.(local|localhost|internal|intranet|lan|home|corp|localdomain|arpa)$/.test(host)) throw badRequest('웹훅 주소에는 IP 주소나 사내에서만 쓰는 이름을 넣을 수 없습니다. 인터넷에서 열리는 주소를 적어 주세요.');
  return u.href;
}

export function saveSettings(ctx: AppContext, input: SettingsInput): { settings: Settings; changes: Record<string, string> } {
  const next: Partial<Settings> = {};
  const has = <K extends keyof SettingsInput>(k: K): boolean => input[k] !== undefined;
  if (has('groupName')) next.groupName = line(input.groupName, '그룹 이름', 50);
  if (has('alertWindowDays')) {
    const n = Number(input.alertWindowDays);
    if (!Number.isInteger(n) || n < 30 || n > 365) throw badRequest('알림을 만드는 기간은 30일에서 365일 사이로 적어 주세요.');
    next.alertWindowDays = n;
  }
  if (has('detectAt')) {
    const at = input.detectAt || null;
    if (at && !/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw badRequest('탐지 시각은 06:30처럼 적어 주세요.');
    next.detectAt = at;
  }
  if (has('notifySeverity')) {
    if (!SEVERITY_LABEL[input.notifySeverity as Severity]) throw badRequest('알릴 심각도를 목록에서 골라 주세요.');
    next.notifySeverity = input.notifySeverity;
  }
  if (has('webhookUrl')) next.webhookUrl = cleanWebhook(input.webhookUrl ?? null);
  if (has('llm')) next.llm = { ...llmSetting(ctx), ...Object.fromEntries(Object.entries(input.llm ?? {}).filter(([, v]) => v !== undefined)) };
  if (has('maskPii')) next.maskPii = input.maskPii;

  const before = settingsOf(ctx, true);
  ctx.sys.tx(() => { for (const [k, v] of Object.entries(next)) setSetting(ctx.sys, k, v); });
  const after = settingsOf(ctx, true);
  const changes: Record<string, string> = {};
  const note = <T>(label: string, get: (s: Settings) => T, say: (v: T) => string) => { if (get(before) !== get(after)) changes[label] = change(say(get(before)), say(get(after))); };
  const onOff = (v: boolean) => (v ? '켬' : '끔');
  note('그룹 이름', (s) => s.groupName, String);
  note('알림을 만드는 기간', (s) => s.alertWindowDays, (n) => `${n}일`);
  note('탐지 시각', (s) => s.detectAt, (v) => v ?? '끔');
  note('알릴 심각도', (s) => s.notifySeverity, (v) => SEVERITY_LABEL[v]);
  // 웹훅 주소 뒷부분은 누구나 글을 올릴 수 있는 열쇠라서 어느 곳인지만 남긴다
  if (before.webhookUrl !== after.webhookUrl) changes['웹훅'] = after.webhookUrl ? `${new URL(after.webhookUrl).host} 주소로 바꿈` : '지움';
  note('언어 모델 사용', (s) => s.llm.enabled, onOff);
  note('언어 모델에 자료 보내기', (s) => s.llm.sendRows, onOff);
  note('개인정보 가리기', (s) => s.maskPii, onOff);
  return { settings: after, changes };
}

// ───────────── 작업 기록 ─────────────

type AuditRow = Omit<AuditItem, 'text' | 'detail_text'> & { user_id: string | null };

/** 기록마다 어느 법인의 일인지는 detail의 '법인'에 코드로 남긴다. 여러 곳이면 배열이다 */
const ENTITIES = "json_each(CASE WHEN json_valid(l.detail) THEN l.detail ELSE '{}' END, '$.\"법인\"')";

/**
 * 모든 법인을 보는 사람은 전부 본다. 나머지는 자기가 한 일과, 자기 법인의 일이라고 확실히 알 수 있는 기록만 본다.
 * 법인은 detail의 '법인', 법인코드나 알림번호인 target으로 안다. 알 수 없는 기록은 보이지 않는다.
 */
function auditScope(ctx: AppContext, user: User, codes: string[]): { where: string; params: Params } {
  if (user.role === 'admin' || user.scope.includes('*')) return { where: '1', params: {} };
  const targets = ctx.sys.all<{ t: string }>("SELECT DISTINCT target AS t FROM audit_log WHERE target GLOB 'A-[0-9]*'").map((r) => r.t);
  const alerts = ctx.mart.all<{ id: string }>('SELECT alert_id AS id FROM risk_alerts WHERE alert_id IN (SELECT value FROM json_each(:targets)) AND entity_code IN (SELECT value FROM json_each(:codes))', { targets: JSON.stringify(targets), codes: JSON.stringify(codes) }).map((r) => r.id);
  return {
    where: `(l.user_id = :me OR CASE WHEN EXISTS (SELECT 1 FROM ${ENTITIES}) THEN NOT EXISTS (SELECT 1 FROM ${ENTITIES} WHERE value NOT IN (SELECT value FROM json_each(:codes)))
      ELSE l.target IN (SELECT value FROM json_each(:mine)) END)`,
    params: { me: user.id, codes: JSON.stringify(codes), mine: JSON.stringify([...codes, ...alerts]) },
  };
}

export function auditPage(ctx: AppContext, user: User, tree: EntityNode[], q: string, page: number, size: number): Page<AuditItem> {
  const codes = allowedCodes(tree, user);
  const names = new Map(tree.filter((e) => codes.includes(e.entity_code)).map((e) => [e.entity_code, e]));
  const scope = auditScope(ctx, user, codes);
  const params: Params = { ...scope.params };
  let where = scope.where;
  if (q) {
    // 화면에는 법인 이름이 보이지만 기록에는 코드가 남아 있다
    params.named = JSON.stringify([...names.values()].filter((e) => e.entity_name.includes(q) || e.short_name.includes(q)).map((e) => e.entity_code));
    params.like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    where += ` AND (${['user_name', 'action', 'target', 'detail'].map((c) => `l.${c} LIKE :like ESCAPE '\\'`).join(' OR ')} OR EXISTS (SELECT 1 FROM ${ENTITIES} WHERE value IN (SELECT value FROM json_each(:named))))`;
  }
  const total = Number(ctx.sys.get<{ n: number }>(`SELECT count(*) AS n FROM audit_log l WHERE ${where}`, params)?.n ?? 0);
  const rows = ctx.sys.all<AuditRow>(`SELECT id, at, user_id, user_name, action, target, detail, ip FROM audit_log l WHERE ${where} ORDER BY at DESC, id DESC LIMIT :size OFFSET :skip`, { ...params, size, skip: (page - 1) * size });
  return { rows: readable(ctx, new Map([...names].map(([code, e]) => [code, e.short_name])), rows), total, page, size };
}

/** 대상과 함께 읽는 서술어. t는 대상 이름, to는 바꾼 상태다. 여기에 없는 일은 일반적인 문장으로 적는다 */
const DID: Record<string, (t: string, to?: string) => string> = {
  로그인: () => '로그인했습니다.',
  '로그인 실패': (t) => `아이디 ${quoted(t, '으로', '로')} 로그인하려다 실패했습니다.`,
  '역할 바꿔 보기': () => '역할을 바꿔 들어왔습니다.',
  '첫 관리자 등록': () => '첫 관리자 계정을 만들었습니다.',
  '비밀번호 변경': () => '자기 비밀번호를 바꿨습니다.',
  '비밀번호 다시 정함': (t) => `${t}의 비밀번호를 다시 정했습니다.`,
  '사용자 추가': (t) => `사용자 ${josa(t, '을', '를')} 추가했습니다.`,
  '사용자 수정': (t) => `사용자 ${t}의 정보를 바꿨습니다.`,
  '설정 변경': () => '시스템 설정을 바꿨습니다.',
  '법인 등록': (t) => `${josa(t, '을', '를')} 새 법인으로 등록했습니다.`,
  '법인 수정': (t) => `${t}의 법인 정보를 바꿨습니다.`,
  '법인 삭제': (t) => `${josa(t, '을', '를')} 법인 목록에서 지웠습니다.`,
  '알림 처리': (t, to) => (to ? `알림 '${t}'의 상태를 ${josa(to, '으로', '로')} 바꿨습니다.` : `알림 ${quoted(t, '을', '를')} 처리했습니다.`),
  '알림 일괄 처리': (t) => `알림 ${josa(t, '을', '를')} 한꺼번에 처리했습니다.`,
  '알림 직접 등록': (t) => `알림 ${quoted(t, '을', '를')} 직접 등록했습니다.`,
  '알림 배정': (t) => `알림 '${t}'의 담당자를 정했습니다.`,
  '의견 등록': (t) => `알림 '${t}'에 의견을 남겼습니다.`,
  '소명 등록': (t) => `알림 '${t}'에 소명을 남겼습니다.`,
  '받은 소명 등록': (t) => `알림 '${t}'에 받은 소명을 옮겨 적었습니다.`,
  '증빙 올리기': (t) => `증빙 ${quoted(t, '을', '를')} 올렸습니다.`,
  '증빙 항목 고치기': (t) => `증빙 '${t}'에서 읽은 값을 고쳤습니다.`,
  '증빙 대사할 거래 고르기': (t) => `증빙 ${quoted(t, '과', '와')} 견줄 거래를 골랐습니다.`,
  '증빙 확인': (t) => `증빙 '${t}'의 확인을 마쳤습니다.`,
  '증빙을 알림으로 남기기': (t) => `증빙 '${t}'에서 알림을 만들었습니다.`,
  '증빙 삭제': (t) => `증빙 ${quoted(t, '을', '를')} 지웠습니다.`,
  '심층 분석': (t) => `심층 분석 ${quoted(t, '을', '를')} 마쳤습니다.`,
  '심층 분석 보고서 지우기': (t) => `심층 분석 보고서 ${quoted(t, '을', '를')} 지웠습니다.`,
  '대시보드 만들기': (t) => `대시보드 ${quoted(t, '을', '를')} 만들었습니다.`,
  '대시보드 바꾸기': (t) => `대시보드 ${quoted(t, '을', '를')} 고쳤습니다.`,
  '대시보드 지우기': (t) => `대시보드 ${quoted(t, '을', '를')} 지웠습니다.`,
  '질문 대화 지우기': () => '지난 질문을 지웠습니다.',
  '데모 거래 넣기': () => '가상 거래를 하나 넣었습니다.',
  '데모 자료 초기화': () => '가상 자료를 처음 상태로 되돌렸습니다.',
  '연결 추가': (t) => `데이터 연결 ${quoted(t, '을', '를')} 추가했습니다.`,
  '연결 수정': (t) => `데이터 연결 ${quoted(t, '을', '를')} 고쳤습니다.`,
  '연결 삭제': (t) => `데이터 연결 ${quoted(t, '을', '를')} 지웠습니다.`,
  '연결 시험': () => '데이터 연결을 시험했습니다.',
  '파일 올리기': (t) => `데이터 연결 '${t}'에 파일을 올렸습니다.`,
  '올린 파일 지우기': (t) => `데이터 연결 '${t}'에 올린 파일을 지웠습니다.`,
  '맞춘 표 저장': (t) => `데이터 연결 '${t}'의 맞춘 표를 저장했습니다.`,
  '시트 쓰지 않기': (t) => `데이터 연결 '${t}'에서 쓰지 않을 시트를 골랐습니다.`,
  '시트 다시 보기': (t) => `데이터 연결 '${t}'에서 쓰지 않기로 한 시트를 다시 보기로 했습니다.`,
  '지표 만들기': (t) => `지표 ${quoted(t, '을', '를')} 만들었습니다.`,
  '지표 삭제': (t) => `지표 ${quoted(t, '을', '를')} 지웠습니다.`,
  '지표 기준 변경': (t) => `지표 '${t}'의 기준을 바꿨습니다.`,
  '지표 기준 되돌리기': (t) => `지표 '${t}'의 기준을 원래대로 되돌렸습니다.`,
  '탐지기 기준 변경': (t) => `AI 탐지기 '${t}'의 기준을 바꿨습니다.`,
  '탐지기 기준 되돌리기': (t) => `AI 탐지기 '${t}'의 기준을 원래대로 되돌렸습니다.`,
  '탐지 실행': () => '탐지를 직접 실행했습니다.',
  '라이브러리 추가': (t) => `라이브러리에 리스크 ${quoted(t, '을', '를')} 더했습니다.`,
  '라이브러리 수정': (t) => `라이브러리의 리스크 ${quoted(t, '을', '를')} 고쳤습니다.`,
  '라이브러리 삭제': (t) => `라이브러리에서 리스크 ${quoted(t, '을', '를')} 지웠습니다.`,
  'Pool 담기': (t) => `${t}의 리스크 Pool에 리스크를 담았습니다.`,
  'Pool 빼기': (t) => `${t}의 리스크 Pool에서 리스크를 뺐습니다.`,
  'Pool 수정': (t) => `${t}의 리스크 Pool 항목을 고쳤습니다.`,
  'Pool 복사': (t) => `다른 법인의 리스크 Pool을 ${josa(t, '으로', '로')} 복사했습니다.`,
  'Pool 엑셀 올리기': (t) => `${t}의 리스크 Pool을 엑셀로 올렸습니다.`,
  '자료 수집': (t) => `데이터 연결 '${t}'에서 자료를 가져왔습니다.`,
};
function quoted(t: string, withFinal: string, without: string): string { return `'${t}'${josa(t, withFinal, without).slice(t.length)}`; }

/** names에는 볼 수 있는 법인만 있다. 예전에 처리했지만 이제 볼 수 없는 건은 번호만 보인다 */
function readable(ctx: AppContext, names: Map<string, string>, rows: AuditRow[]): AuditItem[] {
  const seen = { ids: JSON.stringify(rows.map((r) => r.target).filter((t) => t != null)), codes: JSON.stringify([...names.keys()]) };
  const titles = new Map([
    ...ctx.mart.all<{ id: string; title: string }>('SELECT alert_id AS id, title FROM risk_alerts WHERE alert_id IN (SELECT value FROM json_each(:ids)) AND entity_code IN (SELECT value FROM json_each(:codes))', seen),
    ...ctx.sys.all<{ id: string; title: string }>('SELECT id, name AS title FROM docs WHERE id IN (SELECT value FROM json_each(:ids)) AND entity_code IN (SELECT value FROM json_each(:codes))', seen),
  ].map((r) => [r.id, r.title]));
  const people = userNames(ctx.sys);
  return rows.map(({ user_id, ...r }) => {
    // 지운 증빙은 이름을 기록에서 찾는다
    const gone = r.action.startsWith('증빙') && r.target && !titles.has(r.target) ? /"이름":"((?:[^"\\]|\\.)*)"/.exec(r.detail ?? '')?.[1] : undefined;
    const t = r.target ? titles.get(r.target) ?? gone ?? names.get(r.target) ?? r.target : '';
    const did = DID[r.action];
    const to = /"상태":"([^"]*)"/.exec(r.detail ?? '')?.[1];
    const what = did ? did(t, to) : t ? `'${t}'에 대해 '${r.action}' 작업을 했습니다.` : `'${r.action}' 작업을 했습니다.`;
    const who = r.action === '로그인 실패' ? '' : user_id ? `${r.user_name} 님이 ` : '시스템이 ';
    return { ...r, text: who + what, detail_text: detailText(r.detail, names, people, TOLD[r.action]) };
  });
}

/** 화면에서 볼 까닭이 없는 내부 번호 */
const HIDDEN = new Set(['연결', '보고서', '대시보드', '원본']);
/** 없으면 적을 까닭이 없는 건수 */
const COUNTS = new Set(['추가', '수정', '삭제', '건너뜀', '닫은알림', '남긴알림']);
/** 바뀐 항목을 자료의 열 이름 그대로 남긴 기록을 읽을 때 쓴다 */
const KEY: Record<string, string> = { entity_code: '법인', status: '상태', likelihood: '발생가능성', impact: '영향', owner_id: '담당자', note: '메모', severity: '심각도', name: '이름', process: '업무', enabled: '사용 여부', entity: '법인', title: '제목', 닫은알림: '닫은 알림', 남긴알림: '남긴 알림', 읽은방법: '읽은 방법', 앞상태: '이전 상태', 새로만듦: '새로 만듦' };
/** 기록 문장에 이미 적혀 있어 자세한 내용에서 되풀이하지 않는 항목 */
const TOLD: Record<string, string> = { '알림 처리': '상태', '증빙 올리기': '이름', '알림 직접 등록': '제목' };
/** 코드로 남긴 값을 화면에서 부르는 이름으로 */
const SAY: Record<string, Record<string, string>> = {
  종류: Object.fromEntries(CONNECTOR_KINDS.map((k) => [k.kind, k.label])),
  읽은방법: { claude: 'AI 모델', ocr: '글자 인식', text: '파일의 글자', sample: '미리 읽어 둔 견본' },
  표: Object.fromEntries(Object.values(TABLE).map((t) => [t.name, t.label])),
};
/** 바꾸지 않았거나 적지 않은 것은 기록에서 읽을 까닭이 없다 */
const NOTHING = new Set<unknown>([null, '', '그대로']);
/** 라이브러리 수정처럼 항목 전체를 남긴 기록은 길다. 원문은 detail에 그대로 있다 */
const MAX_DETAIL = 600;
function detailText(detail: string | null, names: Map<string, string>, people: Map<string, string>, /** 문장에 이미 적은 항목 */ told?: string): string | null {
  if (!detail) return null;
  let v: unknown;
  try { v = JSON.parse(detail); } catch { return detail; }
  const say = (x: unknown, k?: string): string => {
    if (x == null || x === '') return '없음';
    if (typeof x === 'boolean') return x ? '예' : '아니요';
    if (typeof x === 'number') return dec(x, 2);
    if (Array.isArray(x)) return x.length > 10 ? `${x.slice(0, 10).map((y) => say(y, k)).join(', ')} 외 ${x.length - 10}개` : x.map((y) => say(y, k)).join(', ') || '없음';
    if (typeof x === 'object') return pairs(x);
    // 문장으로 적은 값은 따옴표로 묶어 뒤의 쉼표와 섞이지 않게 한다
    return x === '*' ? '모든 법인' : /[.?!]$/.test(String(x)) ? `"${x}"` : (k && SAY[k]?.[String(x)]) ?? names.get(String(x)) ?? String(x);
  };
  const pairs = (o: object): string => Object.entries(o).filter(([k, x]) => !HIDDEN.has(k) && k !== told && !NOTHING.has(x) && !(Array.isArray(x) && !x.length) && !(x === 0 && COUNTS.has(k)))
    .map(([k, x]) => `${josa(KEY[k] ?? k, '은', '는')} ${(KEY[k] ?? k) === '담당자' ? people.get(String(x)) ?? say(x) : say(x, k)}`).join(', ');
  const text = v && typeof v === 'object' && !Array.isArray(v) ? pairs(v) : say(v);
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL)} (이하 줄임)` : text || null;
}
