// 직접 만드는 리스크의 입력값과 검사. 한도는 서버(services/library.ts)와 같고, 잘못된 칸 옆에 까닭을 보이려고 먼저 따진다.
import type { LibraryRisk, RiskControl } from '../../../core/types.ts';
import { josa } from '../../../core/format.ts';

export interface Form {
  name: string; statement: string; type: string; industries: string[]; chains: string[]; process: string; subprocess: string; causes: string; impacts: string;
  likelihood: number; impact: number; controls: RiskControl[]; links: string[]; regulations: string; where: 'all' | 'overseas' | 'domestic'; countries: string[];
}
export type Errors = Partial<Record<keyof Form, string>>;
export const LINK_MAX = 20;

export function toForm(r: LibraryRisk | undefined, copy: boolean): Form {
  if (!r) return { name: '', statement: '', type: '부정', industries: ['COMMON'], chains: [], process: '', subprocess: '', causes: '', impacts: '', likelihood: 3, impact: 3, controls: [], links: [], regulations: '', where: 'all', countries: [] };
  return {
    name: copy ? '' : r.name, statement: r.statement, type: r.type, industries: r.industries, chains: r.chains, process: r.process, subprocess: r.subprocess, causes: r.causes.join('\n'), impacts: r.impacts.join('\n'),
    likelihood: r.likelihood, impact: r.impact, controls: r.controls, links: [...r.indicators, ...r.detectors], regulations: r.regulations.join('\n'), where: r.overseas ? 'overseas' : r.domestic ? 'domestic' : 'all', countries: r.countries ?? [],
  };
}
const rows = (s: string): string[] => [...new Set(s.split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean))];

export function check(f: Form): Errors {
  const e: Errors = {};
  const length = (k: 'name' | 'statement' | 'subprocess', label: string, min: number, max: number) => {
    const n = f[k].replace(/\s+/g, ' ').trim().length;
    if (!n && min) e[k] = `${josa(label, '을', '를')} 적어 주세요.`;
    else if (n < min) e[k] = `${min}자 이상 적어 주세요. 지금 ${n}자입니다.`;
    else if (n > max) e[k] = `${max}자까지 적을 수 있습니다. ${n - max}자를 줄여 주세요.`;
  };
  const list = (k: 'causes' | 'impacts' | 'regulations', label: string, need: boolean) => {
    const v = rows(f[k]);
    const long = v.findIndex((x) => x.length > 100);
    if (need && !v.length) e[k] = `${josa(label, '을', '를')} 한 줄 이상 적어 주세요.`;
    else if (v.length > 10) e[k] = `10줄까지 적을 수 있습니다. 지금 ${v.length}줄입니다.`;
    else if (long >= 0) e[k] = `${long + 1}번째 줄이 깁니다. 한 줄은 100자까지입니다.`;
  };
  length('name', '이름', 2, 60);
  length('statement', '설명', 10, 300);
  length('subprocess', '세부 업무', 0, 40);
  list('causes', '원인', true);
  list('impacts', '영향', true);
  list('regulations', '관련 법규', false);
  if (!f.industries.length) e.industries = '산업을 하나 이상 골라 주세요.';
  if (!f.chains.length) e.chains = '밸류체인 단계를 하나 이상 골라 주세요.';
  if (!f.process) e.process = '업무 프로세스를 골라 주세요.';
  if (f.controls.some((c) => !c.name.trim())) e.controls = '내용이 빈 통제가 있습니다. 적거나 그 줄을 지워 주세요.';
  else if (f.controls.some((c) => c.name.trim().length > 200)) e.controls = '통제 내용은 200자까지 적을 수 있습니다.';
  if (f.links.filter((x) => !x.startsWith('AI-')).length > LINK_MAX) e.links = `지표는 ${LINK_MAX}개까지 이을 수 있습니다.`;
  return e;
}
export function toBody(f: Form, isAi: (id: string) => boolean): Record<string, unknown> {
  return {
    name: f.name, statement: f.statement, type: f.type, industries: f.industries, chains: f.chains, process: f.process, subprocess: f.subprocess, causes: rows(f.causes), impacts: rows(f.impacts),
    likelihood: f.likelihood, impact: f.impact, controls: f.controls, indicators: f.links.filter((x) => !isAi(x)), detectors: f.links.filter(isAi), regulations: rows(f.regulations),
    ...(f.where === 'overseas' ? { overseas: true, countries: f.countries } : f.where === 'domestic' ? { domestic: true } : {}),
  };
}
