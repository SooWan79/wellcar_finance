// 상황판
import { router, scopeCodes } from '../kit.ts';
import { buildDashboard } from '../../services/dashboard.ts';

export const dashboard = router();

dashboard.get('/', (c) => {
  const codes = new Set(scopeCodes(c));
  return c.json(buildDashboard(c.get('ctx'), c.get('tree').filter((e) => codes.has(e.entity_code))));
});
