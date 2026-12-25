import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RISKS as FINANCE } from '../src/core/library/risks/finance.ts';
import { RISKS as PEOPLE } from '../src/core/library/risks/people.ts';
import { RISKS as OPERATIONS } from '../src/core/library/risks/operations.ts';
import { CHAINS, INDUSTRIES } from '../src/core/library/axes.ts';
import { DETECTOR, DETECTORS, INDICATOR, INDICATORS } from '../src/core/detect/catalog.ts';
import { HOLIDAY_COUNTRIES } from '../src/core/calendar/holidays.ts';
import { recommendFor, scoreRisk } from '../src/core/pool/recommend.ts';
import type { Entity } from '../src/core/types.ts';
import { DEMO_ENTITIES } from '../src/core/demo/entities.ts';
import { SCENARIOS } from '../src/core/demo/scenarios.ts';

const RISKS = [...FINANCE, ...PEOPLE];
const OWNED = { finance: ['R2R', 'TRY', 'TAX', 'SUB', 'FAM', 'STR'], people: ['HRM', 'CRD', 'ITG', 'CMP'] };
const MONITORED = ['R2R', 'TRY', 'SUB', 'HRM', 'CRD', 'ITG', 'CMP'];
const processOf = (id: string) => (INDICATOR[id] ?? DETECTOR[id]).process as string;

test('항목은 90~100개이고 id 형식이 맞으며 겹치지 않는다', () => {
  assert.ok(RISKS.length >= 90 && RISKS.length <= 100, `${RISKS.length}개`);
  assert.equal(new Set(RISKS.map((r) => r.id)).size, RISKS.length);
  assert.equal(new Set(RISKS.map((r) => r.name)).size, RISKS.length);
  assert.equal(new Set(RISKS.map((r) => r.statement)).size, RISKS.length);
  for (const [list, owned] of [[FINANCE, OWNED.finance], [PEOPLE, OWNED.people]] as const) {
    for (const r of list) {
      assert.match(r.id, new RegExp(`^R-${r.process}-\\d{2}$`));
      assert.ok(owned.includes(r.process), r.id);
    }
    for (const p of owned) assert.ok(list.some((r) => r.process === p), p);
  }
});

test('산업, 밸류체인, 지표, 탐지기 코드가 모두 정의에 있다', () => {
  const industries = new Set<string>(INDUSTRIES.map((x) => x.code));
  const chains = new Set<string>(CHAINS.map((x) => x.code));
  for (const r of RISKS) {
    assert.ok(r.industries.length > 0 && r.industries.every((x) => industries.has(x)), r.id);
    if (r.industries.includes('COMMON')) assert.deepEqual(r.industries, ['COMMON'], r.id);
    assert.ok(r.chains.length >= 1 && r.chains.length <= 2 && r.chains.every((x) => chains.has(x)), r.id);
    for (const id of r.indicators) assert.ok(INDICATOR[id], `${r.id} ${id}`);
    for (const id of r.detectors) assert.ok(DETECTOR[id], `${r.id} ${id}`);
    assert.ok(!(r.domestic && r.overseas), `${r.id} 국내 전용이면서 해외 중점일 수 없다`);
  }
});

test('문장 길이와 표현, 원인·영향·통제 개수가 기준에 맞는다', () => {
  for (const r of RISKS) {
    assert.ok(r.name.length >= 8 && r.name.length <= 24, `${r.id} 이름 ${r.name.length}자`);
    assert.ok(r.statement.length >= 60 && r.statement.length <= 120, `${r.id} 설명 ${r.statement.length}자`);
    assert.match(r.statement, /^[^.]+니다\.$/, `${r.id} 설명은 한 문장`);
    for (const list of [r.causes, r.impacts, r.controls]) assert.ok(list.length >= 2 && list.length <= 4, r.id);
    assert.equal(new Set(r.controls.map((c) => c.type)).size, 2, `${r.id} 예방과 적발이 섞여야 한다`);
    assert.equal(new Set(r.controls.map((c) => c.method)).size, 2, `${r.id} 자동과 수동이 섞여야 한다`);
    for (const c of r.controls) assert.match(c.name, /다$/, `${r.id} ${c.name}`);
    const text = [r.name, r.statement, r.subprocess, ...r.causes, ...r.impacts, ...r.controls.map((c) => c.name)].join(' ');
    assert.doesNotMatch(text, /[→·—!]/, r.id);
  }
});

test('고유위험 점수가 1~5 안에서 고르게 흩어진다', () => {
  for (const r of RISKS) for (const v of [r.likelihood, r.impact]) assert.ok(Number.isInteger(v) && v >= 1 && v <= 5, r.id);
  const pairs = new Map<string, number>();
  for (const r of RISKS) pairs.set(`${r.likelihood}x${r.impact}`, (pairs.get(`${r.likelihood}x${r.impact}`) ?? 0) + 1);
  assert.ok(pairs.size >= 8, [...pairs.keys()].join(' '));
  assert.ok(Math.max(...pairs.values()) <= RISKS.length * 0.25);
});

test('해외법인 고유 10개, 업종마다 2개, 법인카드 10개 이상이다', () => {
  assert.ok(RISKS.filter((r) => r.overseas).length >= 10);
  assert.ok(RISKS.filter((r) => r.process === 'CRD').length >= 10);
  for (const i of INDUSTRIES) if (i.code !== 'COMMON') assert.ok(RISKS.filter((r) => r.industries.includes(i.code)).length >= 2, i.name);
});

test('맡은 프로세스의 지표와 탐지기가 모두 한 항목 이상에 이어진다', () => {
  const linked = new Set(RISKS.flatMap((r) => [...r.indicators, ...r.detectors]));
  const missing = [...INDICATORS, ...DETECTORS].filter((x) => MONITORED.includes(x.process) && !linked.has(x.id)).map((x) => x.id);
  assert.deepEqual(missing, []);
});

test('데모 이상거래마다 그 법인에 추천되는 항목이 있다', () => {
  const missing: string[] = [];
  let checked = 0;
  for (const e of DEMO_ENTITIES) {
    const covered = new Set(recommendFor(e, RISKS).flatMap((s) => [...s.risk.indicators, ...s.risk.detectors]));
    for (const p of SCENARIOS.flatMap((s) => s.plants).filter((x) => x.entity === e.entity_code && MONITORED.includes(processOf(x.indicator)))) {
      checked++;
      if (!covered.has(p.indicator)) missing.push(`${e.entity_code} ${p.indicator}`);
    }
  }
  assert.deepEqual(missing, []);
  assert.ok(checked > 60, `${checked}건 확인`);
});

// 국내에는 없고 등록할 수 있는 나라만 적어야 그 나라의 법인에 권할 수 있다
const ABROAD = HOLIDAY_COUNTRIES.filter((c) => c !== 'KR');
const overseas = (country: string): Entity => ({ entity_code: 'E1', entity_type: 'OVERSEAS', country, country_name: `${country} 나라`, industry: 'RETAIL' }) as Entity;

test('나라를 적은 리스크는 모두 해외 리스크이고, 적은 나라는 법인을 등록할 수 있는 나라다', () => {
  const some = [...RISKS, ...OPERATIONS].filter((r) => r.countries);
  assert.ok(some.length > 0);
  for (const r of some) {
    assert.ok(r.overseas && r.countries!.length && new Set(r.countries).size === r.countries!.length, r.id);
    assert.deepEqual(r.countries!.filter((c) => !ABROAD.includes(c)), [], r.id);
  }
});

test('한 나라의 제도에서 생기는 리스크는 그 나라 법인에만 권하고, 나머지 해외 리스크는 나라 이름을 대지 않는다', () => {
  const all = [...RISKS, ...OPERATIONS];
  for (const c of ABROAD) {
    const got = new Map(recommendFor(overseas(c), all).map((s) => [s.risk.id, s]));
    for (const r of all.filter((x) => x.overseas && got.has(x.id))) assert.equal(got.get(r.id)!.reasons.some((x) => x.includes(`${c} 나라`)), !!r.countries, `${c} ${r.id}`);
    for (const r of all.filter((x) => x.countries && !x.countries.includes(c))) assert.deepEqual([got.has(r.id), scoreRisk(overseas(c), r).mandatory], [false, false], `${c} ${r.id}`);
  }
  // 돈을 나라 밖으로 보내기 어려운 나라에만 묶인 자금을 꼭 필요하다고 권한다
  const stuck = (c: string) => recommendFor(overseas(c), all).find((s) => s.risk.id === 'R-TRY-09');
  assert.deepEqual([stuck('VN')?.mandatory, stuck('VN')?.reasons.includes('VN 나라 법인에서 특히 살펴볼 유형')], [true, true]);
  for (const c of ['US', 'DE', 'JP', 'SG', 'GB']) assert.equal(stuck(c), undefined, c);
  // 유럽의 화학물질 규정은 유럽 법인에만 맞는다
  const chem = all.find((r) => r.id === 'R-CMP-11')!;
  assert.deepEqual(['DE', 'PL', 'US', 'VN', 'GB'].map((c) => scoreRisk({ ...overseas(c), industry: chem.industries[0] as Entity['industry'] }, chem).score > 0), [true, true, false, false, false]);
});

test('본사는 계열사를 관리하는 쪽이라 나라를 적은 자회사 관리 리스크도 함께 본다', () => {
  const hq = { entity_type: 'HQ', country: 'KR', country_name: '대한민국', industry: 'HOLD' } as Entity;
  const r = { ...RISKS.find((x) => x.id === 'R-SUB-03')!, countries: ['VN'] };
  assert.ok(scoreRisk(hq, r).reasons.includes('해외법인을 관리하는 본사가 함께 볼 리스크'));
  assert.equal(scoreRisk(hq, { ...r, process: 'TRY' }).score, 0);
});

test('통제 글은 모두 존댓말로 쓴다', () => {
  const plain = [...RISKS, ...OPERATIONS].flatMap((r) => r.controls.filter((c) => !/니다\.?$/.test(c.name)).map((c) => `${r.id} ${c.name}`));
  assert.deepEqual(plain, []);
});
