// 직접 만든 리스크 항목의 저장과 검사. 기본 라이브러리는 코드에 있어 고치지 않는다.
import type { AppContext } from '../context.ts';
import { badRequest, conflict, forbidden, notFound } from '../context.ts';
import type { EntityNode, LibraryItem } from '../api/contract.ts';
import type { LibraryRisk, RiskType } from '../types.ts';
import { HOLIDAY_COUNTRIES } from '../calendar/holidays.ts';
import { DETECTOR, INDICATOR } from '../detect/catalog.ts';
import { customIndicators } from '../detect/config.ts';
import { josa } from '../format.ts';
import { CHAINS, INDUSTRIES, LIB_PROCESSES } from '../library/axes.ts';
import { BASE_RISKS, allRisks, riskMap } from '../library/index.ts';
import { getSetting, setSetting } from '../sys/schema.ts';

export type RiskInput = Omit<LibraryRisk, 'id' | 'custom'>;
const RISK_TYPES: RiskType[] = ['부정', '재무보고', '운영', '준법', '전략'];
/** 해외 리스크에 적을 수 있는 나라. 법인을 등록할 때 고를 수 있는 나라와 같다 */
const ABROAD = HOLIDAY_COUNTRIES.filter((c) => c !== 'KR').map((code) => ({ code }));
/** 한 항목에 이을 수 있는 지표와 탐지기의 수 */
const MAX_LINKS = 20;

/** 라이브러리 전체와, 볼 수 있는 법인 가운데 어디에 담겨 있는지 */
export function libraryItems(ctx: AppContext, codes: string[]): LibraryItem[] {
  const at = new Map<string, { on: string[]; off: string[] }>();
  for (const r of ctx.sys.all<{ risk_id: string; entity_code: string; status: string }>('SELECT risk_id, entity_code, status FROM pool_items WHERE entity_code IN (SELECT value FROM json_each(:codes)) ORDER BY entity_code', { codes: JSON.stringify(codes) })) {
    const x = at.get(r.risk_id) ?? { on: [], off: [] };
    (r.status === '적용' ? x.on : x.off).push(r.entity_code);
    at.set(r.risk_id, x);
  }
  return allRisks(ctx.sys).map((r) => ({ ...r, ...(at.get(r.id) ?? { on: [], off: [] }) }));
}

const isBase = (id: string): boolean => BASE_RISKS.some((r) => r.id === id);
const same = (a: string, b: string): boolean => a.replace(/\s/g, '') === b.replace(/\s/g, '');

/** 앞뒤 공백을 떼고 줄바꿈과 겹친 공백을 하나로 만든 뒤 길이를 본다 */
function line(label: string, v: string, min: number, max: number): string {
  const s = v.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  if (!s && min > 0) throw badRequest(`${josa(label, '을', '를')} 적어 주세요.`);
  if (s.length < min || s.length > max) throw badRequest(`${josa(label, '은', '는')} ${min > 1 ? `${min}자 이상 ` : ''}${max}자 이하로 적어 주세요.`);
  return s;
}
function lines(label: string, v: string[], max: number, length: number, need = false): string[] {
  const out = [...new Set(v.filter((s) => s.trim()).map((s) => line(label, s, 1, length)))];
  if (need && !out.length) throw badRequest(`${josa(label, '을', '를')} 하나 이상 적어 주세요.`);
  if (out.length > max) throw badRequest(`${josa(label, '은', '는')} ${max}개까지 적을 수 있습니다.`);
  return out;
}
function codes<T extends string>(label: string, v: string[], known: { code: T }[]): T[] {
  const out = [...new Set(v)];
  const bad = out.find((x) => !known.some((k) => k.code === x));
  if (bad !== undefined) throw badRequest(`${label} 목록에 없는 값입니다: ${bad.slice(0, 40)}`);
  if (!out.length) throw badRequest(`${josa(label, '을', '를')} 하나 이상 골라 주세요.`);
  return out as T[];
}
function links(label: string, v: string[], exists: (id: string) => boolean): string[] {
  const out = [...new Set(v)];
  const bad = out.filter((id) => !exists(id));
  if (bad.length) throw badRequest(`없는 ${label}입니다: ${bad.slice(0, 3).map((s) => s.slice(0, 40)).join(', ')}`);
  if (out.length > MAX_LINKS) throw badRequest(`${josa(label, '은', '는')} ${MAX_LINKS}개까지 이을 수 있습니다.`);
  return out;
}
export function score(label: string, v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 5) throw badRequest(`${josa(label, '은', '는')} 1부터 5까지의 정수로 적어 주세요.`);
  return v;
}

function clean(ctx: AppContext, r: RiskInput): RiskInput {
  const customs = new Set(customIndicators(ctx.sys).map((c) => c.id));
  if (!RISK_TYPES.includes(r.type)) throw badRequest(`리스크 유형은 ${RISK_TYPES.join(', ')} 가운데 하나여야 합니다.`);
  if (r.overseas && r.domestic) throw badRequest('해외법인 전용과 국내 법인 전용을 함께 고를 수 없습니다.');
  if (r.countries?.length && !r.overseas) throw badRequest('해당하는 나라는 해외법인에 특히 중요한 리스크에만 적을 수 있습니다.');
  return {
    name: line('리스크 이름', r.name, 2, 60), statement: line('리스크 설명', r.statement, 10, 300), type: r.type,
    industries: codes('산업', r.industries, INDUSTRIES), chains: codes('밸류체인', r.chains, CHAINS), process: codes('업무 프로세스', [r.process], LIB_PROCESSES)[0], subprocess: line('세부 업무', r.subprocess, 0, 40),
    causes: lines('원인', r.causes, 10, 100, true), impacts: lines('영향', r.impacts, 10, 100, true),
    likelihood: score('발생가능성', r.likelihood), impact: score('영향', r.impact),
    controls: r.controls.map((c) => ({ name: line('통제 내용', c.name, 1, 200), type: c.type, method: c.method })),
    indicators: links('지표', r.indicators, (id) => Object.hasOwn(INDICATOR, id) || customs.has(id)), detectors: links('탐지기', r.detectors, (id) => Object.hasOwn(DETECTOR, id)),
    regulations: lines('근거 규정', r.regulations, 10, 100),
    ...(r.overseas ? { overseas: true } : {}), ...(r.countries?.length ? { countries: codes('나라', r.countries, ABROAD) } : {}), ...(r.domestic ? { domestic: true } : {}),
  };
}

/** 고치거나 지울 수 있는 항목인지 본다 */
export function findCustom(ctx: AppContext, id: string): LibraryRisk {
  if (isBase(id)) throw forbidden('기본 라이브러리 항목은 고치거나 지울 수 없습니다. 내용을 바꿔 쓰려면 새 항목으로 만들어 주세요.');
  const r = riskMap(ctx.sys).get(id);
  if (!r) throw notFound('찾는 리스크가 없습니다.');
  return r;
}

function checkName(ctx: AppContext, name: string, id: string | null): void {
  const twin = allRisks(ctx.sys).find((r) => r.id !== id && same(r.name, name));
  if (twin) throw conflict(`같은 이름의 리스크가 이미 있습니다(${twin.id}).`);
}

export function createRisk(ctx: AppContext, input: RiskInput, by: string): LibraryRisk {
  const r = clean(ctx, input);
  checkName(ctx, r.name, null);
  return ctx.sys.tx(() => {
    // 지운 번호를 다시 쓰면 예전에 받아 둔 엑셀이 엉뚱한 리스크를 가리킨다. 그래서 마지막 번호를 따로 적어 둔다
    const last = Math.max(getSetting(ctx.sys, 'customRiskSeq', 0), ...allRisks(ctx.sys).map((x) => Number(/^R-USR-(\d+)$/.exec(x.id)?.[1] ?? 0)));
    const id = `R-USR-${String(last + 1).padStart(3, '0')}`;
    setSetting(ctx.sys, 'customRiskSeq', last + 1);
    ctx.sys.run('INSERT INTO custom_risks (id, data, created_by, created_at) VALUES (:id, :data, :by, :at)', { id, data: JSON.stringify({ id, ...r }), by, at: ctx.now() });
    return { id, ...r, custom: true };
  });
}

/** 이 리스크를 담은 법인. 볼 수 없는 법인은 수만 센다 */
function usedBy(ctx: AppContext, id: string, tree: EntityNode[], mine: string[], onlyApplied = false): { names: string[]; hidden: number } {
  const used = ctx.sys.all<{ entity_code: string }>(`SELECT entity_code FROM pool_items WHERE risk_id = :id${onlyApplied ? " AND status = '적용'" : ''}`, { id }).map((r) => r.entity_code);
  return { names: tree.filter((e) => used.includes(e.entity_code) && mine.includes(e.entity_code)).map((e) => e.entity_name), hidden: used.filter((c) => !mine.includes(c)).length };
}

export function updateRisk(ctx: AppContext, old: LibraryRisk, input: RiskInput, tree: EntityNode[], mine: string[]): LibraryRisk {
  const r = clean(ctx, input);
  checkName(ctx, r.name, old.id);
  // 연결 지표를 바꾸면 이 리스크를 담은 모든 법인의 탐지가 켜지거나 꺼진다
  const links = (x: RiskInput): string => JSON.stringify([...x.indicators, ...x.detectors].sort());
  const { hidden } = usedBy(ctx, old.id, tree, mine, true);
  if (hidden && links(r) !== links(old)) throw forbidden(`담당하지 않는 법인 ${hidden}곳의 Pool에서도 이 리스크를 쓰고 있어 연결 지표를 바꿀 수 없습니다. 그룹 리스크관리 담당자에게 요청해 주세요.`);
  ctx.sys.run('UPDATE custom_risks SET data = :data WHERE id = :id', { id: old.id, data: JSON.stringify({ id: old.id, ...r }) });
  return { id: old.id, ...r, custom: true };
}

export function removeRisk(ctx: AppContext, id: string, tree: EntityNode[], mine: string[]): void {
  const { names, hidden } = usedBy(ctx, id, tree, mine);
  if (names.length || hidden) {
    const shown = names.length > 3 ? `${names.slice(0, 3).join(', ')} 등 ${names.length}곳` : names.join(', ');
    const where = [shown, hidden ? `담당하지 않는 법인 ${hidden}곳` : ''].filter(Boolean).join(', 그리고 ');
    throw conflict(`${where}의 Pool에 들어 있어 지울 수 없습니다. 먼저 그 Pool에서 빼 주세요.`);
  }
  ctx.sys.run('DELETE FROM custom_risks WHERE id = :id', { id });
}
