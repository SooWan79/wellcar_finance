// 라이브러리 목록에 붙는 '담은 회사'. 볼 수 있는 법인의 Pool만 세고, 담거나 빼면 바로 바뀐다.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { LibraryItem } from '../src/core/api/contract.ts';
import { demoApp } from './helpers/demo.ts';
import type { DemoApp } from './helpers/demo.ts';

describe('라이브러리의 담은 회사', () => {
  let a: DemoApp;
  before(async () => { a = await demoApp(); });
  after(() => a.close());
  const list = async (user: string): Promise<LibraryItem[]> => (await a.call<LibraryItem[]>(user, 'GET', '/api/library')).json;
  const pools = (codes: string[] | null, state: string): Map<string, string[]> => {
    const m = new Map<string, string[]>();
    for (const r of a.ctx.sys.all<{ entity_code: string; risk_id: string }>('SELECT entity_code, risk_id FROM pool_items WHERE status = :state ORDER BY entity_code', { state })) if (!codes || codes.includes(r.entity_code)) m.set(r.risk_id, [...(m.get(r.risk_id) ?? []), r.entity_code]);
    return m;
  };

  for (const [user, codes] of [['admin', null], ['kr10', ['KR10', 'CN12', 'IN14', 'US13', 'VN11']], ['vn11', ['VN11']]] as const) {
    test(`${user}에게는 자기 범위의 회사만 보인다`, async () => {
      const items = await list(user);
      const on = pools(codes ? [...codes] : null, '적용');
      const off = pools(codes ? [...codes] : null, '제외');
      assert.ok(items.some((r) => r.on.length > 0));
      for (const r of items) {
        assert.deepEqual([...r.on].sort(), on.get(r.id) ?? [], `${r.id} 적용`);
        assert.deepEqual([...r.off].sort(), off.get(r.id) ?? [], `${r.id} 제외`);
      }
    });
  }
});
