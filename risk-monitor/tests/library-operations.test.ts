import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RISKS } from '../src/core/library/risks/operations.ts';
import { CHAINS, INDUSTRIES, LIB_PROCESSES } from '../src/core/library/axes.ts';
import { DETECTOR, INDICATOR, INDICATORS } from '../src/core/detect/catalog.ts';
import { DEMO_ENTITIES } from '../src/core/demo/entities.ts';
import { SCENARIOS } from '../src/core/demo/scenarios.ts';
import { recommendFor } from '../src/core/pool/recommend.ts';
import type { IndustryCode, LibraryRisk } from '../src/core/types.ts';

const PROCESSES = ['P2P', 'O2C', 'INV', 'CTR', 'EHS', 'LOG', 'PRJ', 'CSV', 'MKT', 'RND'];
const MONITORED = ['P2P', 'O2C', 'INV', 'CTR', 'EHS'];
const MY_INDICATORS = INDICATORS.filter((x) => MONITORED.includes(x.process)).map((x) => x.id);
const MY_DETECTORS = ['AI-PAY', 'AI-BEN', 'AI-DUP'];

/** 조건에 맞지 않는 항목을 모두 모아 한 번에 보여 준다 */
const none = (bad: (r: LibraryRisk) => unknown, message: string) =>
  assert.deepEqual(RISKS.filter((r) => bad(r)).map((r) => r.id), [], message);
const count = (industry: IndustryCode) => RISKS.filter((r) => r.industries.includes(industry)).length;

test('항목은 80~90개이고 id는 프로세스와 맞으며 겹치지 않는다', () => {
  assert.ok(RISKS.length >= 80 && RISKS.length <= 90, `${RISKS.length}개`);
  none((r) => !new RegExp(`^R-${r.process}-\\d{2}$`).test(r.id), 'id 형식');
  assert.equal(new Set(RISKS.map((r) => r.id)).size, RISKS.length, 'id 중복');
  assert.equal(new Set(RISKS.map((r) => r.name)).size, RISKS.length, '이름 중복');
  for (const p of PROCESSES) {
    const nos = RISKS.filter((r) => r.process === p).map((r) => Number(r.id.slice(-2)));
    assert.ok(nos.length >= 5, `${p} ${nos.length}개`);
    assert.deepEqual(nos, nos.map((_, i) => i + 1), `${p} 번호가 이어지지 않음`);
  }
  none((r) => !PROCESSES.includes(r.process), '맡지 않은 프로세스');
});

test('업종 고유 항목이 업종마다 충분하고 공통과 섞이지 않는다', () => {
  for (const i of ['MFG', 'CHEM', 'CONST', 'RETAIL', 'PHARMA', 'LOGIS'] as IndustryCode[]) assert.ok(count(i) >= 5, `${i} ${count(i)}개`);
  for (const i of ['FIN', 'IT'] as IndustryCode[]) assert.ok(count(i) >= 3, `${i} ${count(i)}개`);
  none((r) => r.industries.includes('COMMON') && r.industries.length > 1, '공통과 업종을 함께 적음');
});

test('코드 값이 분류 축과 지표 카탈로그에 있다', () => {
  const has = (axis: { code: string }[], code: string) => axis.some((x) => x.code === code);
  none((r) => !has(LIB_PROCESSES, r.process), '프로세스');
  none((r) => !r.industries.length || r.industries.some((x) => !has(INDUSTRIES, x)), '업종');
  none((r) => r.chains.length < 1 || r.chains.length > 2 || r.chains.some((x) => !has(CHAINS, x)), '밸류체인');
  none((r) => r.indicators.some((x) => !INDICATOR[x]) || r.detectors.some((x) => !DETECTOR[x]), '지표와 탐지기');
  none((r) => new Set(r.indicators).size !== r.indicators.length || new Set(r.detectors).size !== r.detectors.length, '같은 지표를 두 번 이음');
  none((r) => ![1, 2, 3, 4, 5].includes(r.likelihood) || ![1, 2, 3, 4, 5].includes(r.impact), '고유위험 점수');
  none((r) => r.domestic && r.overseas, '국내 전용이면서 해외 중요');
});

test('문장이 정한 길이와 말투를 지킨다', () => {
  none((r) => r.name.length < 8 || r.name.length > 26, '이름 길이');
  none((r) => r.statement.length < 60 || r.statement.length > 120, '설명 길이');
  none((r) => !/니다\.$/.test(r.statement) || r.statement.indexOf('.') !== r.statement.length - 1, '설명은 존댓말 한 문장');
  none((r) => !r.subprocess, '하위 프로세스');
  none((r) => r.causes.length < 2 || r.causes.length > 4 || r.impacts.length < 2 || r.impacts.length > 4, '원인과 영향 개수');
  // 법 이름에는 원래 가운뎃점이 들어가므로 regulations는 빼고 본다
  const texts = (r: LibraryRisk) => [r.name, r.statement, r.subprocess, ...r.causes, ...r.impacts, ...r.controls.map((c) => c.name)];
  none((r) => texts(r).some((t) => /[→·ㆍ—–!A-Za-z]/.test(t)), '화살표, 가운뎃점, 긴 줄표, 영어 약어');
});

test('통제는 2~4개이고 예방과 적발, 자동과 수동이 섞여 있다', () => {
  none((r) => r.controls.length < 2 || r.controls.length > 4, '통제 개수');
  none((r) => !r.controls.some((c) => c.type === '예방') || !r.controls.some((c) => c.type === '적발'), '예방과 적발');
  none((r) => r.controls.some((c) => !/다$/.test(c.name) || c.name.length < 20), '통제는 활동을 적은 한 문장');
  none((r) => new Set(r.controls.map((c) => c.method)).size < 2, '자동과 수동');
});

test('고유위험 점수가 한쪽에 몰리지 않는다', () => {
  for (const key of ['likelihood', 'impact'] as const) {
    const by = new Map<number, number>();
    for (const r of RISKS) by.set(r[key], (by.get(r[key]) ?? 0) + 1);
    assert.ok(by.size >= 4, `${key} 점수 종류 ${by.size}`);
    assert.ok(Math.max(...by.values()) <= RISKS.length / 2, `${key} 한 점수에 절반 넘게 몰림`);
  }
});

test('맡은 프로세스의 지표와 탐지기가 모두 이어져 있다', () => {
  const linked = new Set(RISKS.flatMap((r) => [...r.indicators, ...r.detectors]));
  assert.deepEqual([...MY_INDICATORS, ...MY_DETECTORS].filter((id) => !linked.has(id)), []);
});

test('이야기에 심은 지표마다 그 법인에 추천되는 항목이 있다', () => {
  const mine = new Set([...MY_INDICATORS, ...MY_DETECTORS]);
  const plants = SCENARIOS.flatMap((s) => s.plants).filter((p) => mine.has(p.indicator));
  assert.ok(plants.length > 30, `${plants.length}건`);
  const missing = plants.filter((p) => {
    const entity = DEMO_ENTITIES.find((e) => e.entity_code === p.entity)!;
    return !recommendFor(entity, RISKS).some(({ risk }) => [...risk.indicators, ...risk.detectors].includes(p.indicator));
  });
  assert.deepEqual(missing.map((p) => `${p.entity} ${p.indicator}`), []);
});
