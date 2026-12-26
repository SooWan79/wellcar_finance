// 법인카드
import type { Ctx } from '../kit.ts';
import { intQuery, myCodes, router, scopeCodes } from '../kit.ts';
import { badRequest } from '../../context.ts';
import { cardPerson, cardSummary, cardTransactions, pickMonth } from '../../services/cards.ts';
import { seesPii } from '../../services/pii.ts';

export const cards = router();

const SORTS = ['recent', 'amount', 'risk'] as const;

function text(c: Ctx, key: string): string | undefined {
  const v = c.req.query(key)?.trim();
  if (v && v.length > 100) throw badRequest('찾을 말은 100자까지 적을 수 있습니다.');
  return v || undefined;
}
/** 고르지 않았으면 undefined, 범위 밖이면 오류 */
function numberIn(c: Ctx, key: string, max: number, label: string): number | undefined {
  const v = c.req.query(key);
  if (!v) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > max) throw badRequest(`${label} 값이 올바르지 않습니다.`);
  return n;
}

cards.get('/summary', (c) => {
  const codes = new Set(scopeCodes(c));
  const ctx = c.get('ctx');
  const asked = c.req.query('month');
  return c.json(cardSummary(ctx, c.get('tree').filter((e) => codes.has(e.entity_code)), pickMonth(ctx, myCodes(c), asked), !!asked));
});

cards.get('/transactions', (c) => {
  const ctx = c.get('ctx');
  const sort = SORTS.find((s) => s === (c.req.query('sort') || 'recent'));
  if (!sort) throw badRequest('정렬 기준이 올바르지 않습니다.');
  return c.json(cardTransactions(ctx, scopeCodes(c), {
    month: pickMonth(ctx, myCodes(c), c.req.query('month')), q: text(c, 'q'), category: text(c, 'category'), flag: text(c, 'flag'), emp: text(c, 'emp'), merchant: text(c, 'merchant'),
    weekday: numberIn(c, 'weekday', 6, '요일'), hour: numberIn(c, 'hour', 23, '시각'), sort, page: intQuery(c, 'page', 1, 1, 100_000), size: intQuery(c, 'size', 30, 1, 100), pii: seesPii(ctx, c.get('user')),
  }));
});

cards.get('/people/:entity/:emp', (c) => {
  const [ctx, mine] = [c.get('ctx'), myCodes(c)];
  return c.json(cardPerson(ctx, mine, c.req.param('entity'), c.req.param('emp'), pickMonth(ctx, mine, c.req.query('month')), seesPii(ctx, c.get('user'))));
});
