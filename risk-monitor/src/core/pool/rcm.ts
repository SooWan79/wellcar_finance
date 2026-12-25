// 통제기술서(엑셀) 만들고 읽기. 화면에서 바로 부르므로 탐지 엔진을 끌고 오지 않게 한다.
import type { PoolImportRow, PoolItem, PoolView } from '../api/contract.ts';
import type { SheetData } from '../connect/xlsx-write.ts';
import { badRequest } from '../context.ts';
import { INDUSTRY_NAME, LIB_PROCESSES, PROCESS_NAME } from '../library/axes.ts';
import { ENTITY_TYPE_LABEL, LEVEL_LABEL } from '../types.ts';
import { BANDS, SCORING } from './bands.ts';

/** '4', '04', '4점', '４'를 숫자로. 읽을 수 없으면 NaN */
export const numberOf = (s: string): number => { const m = /^0*(\d+)(?:\.0+)?점?$/.exec(s.normalize('NFKC').trim()); return m ? Number(m[1]) : NaN; };

const COL = { id: '리스크 번호', status: '적용 여부', likelihood: '발생가능성(1~5)', impact: '영향도(1~5)', note: '메모' } as const;
const COVERAGE: Record<PoolItem['coverage'], string> = { auto: '지표로 상시 점검', partial: '일부만 상시 점검', start: '운영을 시작하면 상시 점검', data: '자료를 연결하면 상시 점검', manual: '담당자가 직접 평가' };
const numbered = (v: string[]): string | null => (v.length ? v.map((s, i) => (v.length > 1 ? `${i + 1}) ${s}` : s)).join(' \n') : null);

export function rcmSheet(v: PoolView): SheetData[] {
  const columns: [string, number, (x: PoolItem) => string | number | null][] = [
    [COL.id, 13, (x) => x.risk.id], ['리스크 이름', 30, (x) => x.risk.name], ['업무 프로세스', 16, (x) => PROCESS_NAME[x.risk.process]], ['세부 업무', 18, (x) => x.risk.subprocess || null], ['리스크 유형', 13, (x) => x.risk.type],
    ['리스크 설명', 50, (x) => x.risk.statement], ['원인', 40, (x) => numbered(x.risk.causes)], ['예상되는 영향', 40, (x) => numbered(x.risk.impacts)],
    ['통제 활동', 50, (x) => numbered(x.risk.controls.map((c) => `${c.name} (${c.type}, ${c.method})`))],
    [COL.likelihood, 16, (x) => x.likelihood], [COL.impact, 13, (x) => x.impact], ['고유위험 점수', 14, (x) => x.inherent], ['현재 점수', 11, (x) => x.current], ['현재 단계', 11, (x) => LEVEL_LABEL[x.level]],
    ['담당자', 14, (x) => x.owner_name], ['점검 방식', 26, (x) => (x.status === '적용' ? COVERAGE[x.coverage] : null)], ['연결 지표', 34, (x) => numbered(x.indicators.map((i) => `${i.name} (${i.id})`))], ['열린 알림', 11, (x) => x.open],
    ['근거 규정', 34, (x) => numbered(x.risk.regulations)], [COL.status, 11, (x) => x.status], [COL.note, 40, (x) => x.note], ['담은 날', 12, (x) => x.added_at.slice(0, 10) || null],
  ];
  const e = v.entity;
  const guide: (string | number | null)[][] = [
    ['안내', '대상 법인', `${e.entity_name} (${e.entity_code}, ${ENTITY_TYPE_LABEL[e.entity_type]}, ${INDUSTRY_NAME[e.industry]})`],
    ['안내', '고칠 수 있는 열', `${COL.likelihood}, ${COL.impact}, ${COL.status}, ${COL.note}만 읽습니다. 나머지 열은 참고용이라 고쳐도 반영하지 않습니다.`],
    ['안내', '항목 더하기', '새 줄에 라이브러리의 리스크 번호만 적어도 됩니다. 점수를 비우면 라이브러리 점수를 씁니다.'],
    ['안내', '빈 칸과 빠진 줄', '빈 칸은 바꾸지 않습니다. 줄을 지워도 Pool에서 빠지지 않습니다. 빼려면 화면에서 빼거나 적용 여부를 제외로 바꿔 주세요.'],
    ['안내', '담당자', '담당자는 화면에서 정합니다.'],
    ['안내', '현재 점수', SCORING],
    [COL.status, '적용', '이 법인에서 관리하는 리스크입니다. 연결된 지표로 날마다 점검합니다.'],
    [COL.status, '제외', '검토했지만 이 법인에는 맞지 않는 리스크입니다. 메모에 까닭을 적어야 합니다.'],
    ...['5년에 한 번도 일어나기 어렵습니다.', '몇 년에 한 번 일어날 수 있습니다.', '1년에 한 번쯤 일어날 수 있습니다.', '1년에 여러 번 일어날 수 있습니다.', '거의 달마다 일어날 수 있습니다.'].map((d, i) => [COL.likelihood, i + 1, d]),
    ...['업무에 거의 지장이 없습니다.', '한 부서 안에서 해결할 수 있습니다.', '법인의 손익이나 일정에 영향을 줍니다.', '법인의 재무제표나 대외 신뢰에 큰 영향을 줍니다.', '그룹 전체의 손실, 제재, 인명 피해로 이어질 수 있습니다.'].map((d, i) => [COL.impact, i + 1, d]),
    ...BANDS.map(([min, level], i) => ['현재 단계', LEVEL_LABEL[level], `${min}점부터 ${i ? BANDS[i - 1][0] - 1 : 25}점까지입니다.`]),
    ...LIB_PROCESSES.map((p) => ['업무 프로세스', p.name, p.desc]),
  ];
  return [
    { name: '통제기술서', columns: columns.map(([header, width]) => ({ header, width })), rows: v.items.map((x) => columns.map(([, , get]) => get(x))), print: { wide: 2, repeat: 2 } },
    { name: '작성 안내', columns: [{ header: '구분', width: 18 }, { header: '값', width: 22 }, { header: '설명', width: 100 }], rows: guide },
  ];
}

type SheetRow = Record<string, unknown>;
const ALIASES: Record<keyof typeof COL, string[]> = {
  id: ['리스크번호', '리스크id', '리스크코드', 'riskid', 'risk_id'], status: ['적용여부', '상태', 'status'], likelihood: ['발생가능성', '발생가능성점수', 'likelihood'], impact: ['영향도', '영향점수', 'impact'], note: ['메모', '비고', 'note'],
};
/** 열 이름에서 띄어쓰기와 괄호 안 설명을 뗀다 */
const headKey = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/\(.*?\)|\s/g, '');
const finder = (rows: SheetRow[], k: keyof typeof COL): string | undefined => {
  const heads = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return heads.find((h) => ALIASES[k].includes(headKey(h)));
};

/** 올린 파일의 여러 시트 가운데 통제기술서를 고른다 */
export const pickRcm = <T extends { rows: SheetRow[] }>(sheets: T[]): T | undefined => sheets.find((s) => finder(s.rows, 'id'));

/** 엑셀 한 시트의 행에서 올릴 값만 꺼낸다. 값이 맞는지는 서버가 행마다 따진다 */
export function parseRcm(rows: SheetRow[]): PoolImportRow[] {
  const id = finder(rows, 'id');
  if (!id) throw badRequest(`'${COL.id}' 열을 찾지 못했습니다. 내려받은 통제기술서의 첫 줄에 있는 열 이름을 그대로 두고 올려 주세요.`);
  const [status, likelihood, impact, note] = (['status', 'likelihood', 'impact', 'note'] as const).map((k) => finder(rows, k));
  const text = (r: SheetRow, k: string | undefined): string | null => (k === undefined || r[k] == null ? null : String(r[k]).trim() || null);
  const num = (r: SheetRow, k: string | undefined): number | string | null => { const s = text(r, k); if (s == null) return null; const n = numberOf(s); return Number.isNaN(n) ? s : n; };
  return rows.filter((r) => Object.values(r).some((v) => v != null && String(v).trim() !== ''))
    .map((r) => ({ risk_id: text(r, id) ?? '', likelihood: num(r, likelihood), impact: num(r, impact), note: text(r, note), status: text(r, status) }));
}
