// 90일보다 오래된 이상거래(H00). 지난 추이 그래프와 성과 화면이 비어 보이지 않게 법인마다 조금씩 심는다.
import { addDays, addMonths, monthStart } from '../../time.ts';
import {
  abroadSwipe, barSwipe, bigAdjustment, costlyMeal, duplicatePayment, earlyRevenue, freeDiscount, giftCard, holidaySwipe, lateOrder, longOvertime, mismatch, nearLimitOrder, nightSwipe, noOrderInvoice, offHoursEntry, overContractPrice,
  payBeforeReceipt, priceJump, roundEntry, selfApprovedEntry, selfApprovedPayment, singleBid, soloTransfer, splitSwipe, vagueEntry,
} from './plant.ts';
import type { Planter } from './plant.ts';
import type { Ctx } from './world.ts';

/** 거래량 1인 법인에서 한 해에 나올 만한 건수. 심각한 것일수록 드물다 */
const USUAL: [Planter, number][] = [
  [noOrderInvoice, 1.6], [nearLimitOrder, 1], [mismatch, 1.3], [lateOrder, 1.3], [priceJump, 0.8], [singleBid, 0.5], [overContractPrice, 0.6], [payBeforeReceipt, 0.6], [selfApprovedPayment, 0.5], [soloTransfer, 0.3], [duplicatePayment, 0.2],
  [freeDiscount, 0.8], [earlyRevenue, 0.4], [offHoursEntry, 0.8], [roundEntry, 0.9], [vagueEntry, 0.7], [selfApprovedEntry, 0.5], [holidaySwipe, 1.7], [nightSwipe, 1.1], [barSwipe, 0.3], [abroadSwipe, 0.2], [splitSwipe, 0.5], [costlyMeal, 0.6], [giftCard, 0.3], [longOvertime, 0.8], [bigAdjustment, 0.3],
];

export function plantHistory(c: Ctx): void {
  const { w, rng } = c;
  // 추이 그래프는 최근 13개월을 그린다. 90일 창과 겹치지 않게 며칠 띄운다
  const to = addDays(w.today, -94);
  const early = { id: 'H00', from: monthStart(addMonths(w.last, -11)), to };
  // 위험도 흐름은 12주 전부터 그리므로 그때 아직 열려 있었을 건을 절반쯤 이 구간에 모은다
  const late = { id: 'H00', from: addDays(to, -56), to };
  for (const [plant, rate] of USUAL) {
    const expected = rate * (0.3 + 0.7 * c.e.volume);
    const n = Math.floor(expected) + (rng.chance(expected % 1) ? 1 : 0);
    const recent = Math.floor(n / 2) + (n % 2 && rng.chance(0.5) ? 1 : 0);
    if (n > recent) plant(c, { ...early, n: n - recent });
    if (recent) plant(c, { ...late, n: recent });
  }
}
