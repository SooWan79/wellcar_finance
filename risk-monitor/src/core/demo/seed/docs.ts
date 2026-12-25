// 지난 며칠 동안 사람들이 올려 둔 증빙. 실제로 올린 것과 같은 대사 함수를 거쳐 만든다.
import type { AppContext } from '../../context.ts';
import { saveDoc, confirmDoc, findDoc, raiseAlert } from '../../services/docs.ts';
import type { Viewer } from '../../services/docs.ts';
import { findUser } from '../../services/users.ts';
import { writeAudit } from '../../api/kit.ts';
import { fromSample } from '../../docs/read.ts';
import { pastSamples } from '../../docs/samples.ts';
import { allowedCodes, entityTree } from '../../scope.ts';
import { addDays, isWeekend } from '../../time.ts';
import type { SeedEnv } from './env.ts';

interface Past { key: keyof ReturnType<typeof pastSamples>; by: string; ago: number; at: string; file: string; act?: 'confirm' | 'alert'; note?: string }

/** 오래된 것부터. ago는 오늘에서 거꾸로 센 날이고, 쉬는 날이면 그 앞 평일로 당긴다 */
const PAST: Past[] = [
  { key: 'used', by: 'kr40', ago: 7, at: '10:12:40', file: 'IMG_3187.jpg', act: 'confirm' },
  { key: 'tax', by: 'kr30', ago: 7, at: '14:35:08', file: '전자세금계산서.png' },
  { key: 'over', by: 'kr20', ago: 6, at: '09:48:21', file: 'IMG_2260.jpg', act: 'confirm', note: '가맹점에 전화해 물어보니 주문 한 가지를 취소하기 전에 뽑은 영수증이었습니다. 승인 금액은 카드 내역이 맞습니다.' },
  { key: 'short', by: 'kr10', ago: 5, at: '11:20:55', file: '거래명세서.png', act: 'alert', note: '자재창고에 확인했는데 모자란 수량을 나중에 받은 기록이 없습니다. 거래처에 납품 확인서를 요청했습니다.' },
  { key: 'bankbook', by: 'kr60', ago: 4, at: '16:02:13', file: '통장사본.jpg' },
  { key: 'invoice', by: 'kr20', ago: 3, at: '13:27:36', file: 'invoice_scan.png' },
  { key: 'late', by: 'kr40', ago: 2, at: '10:41:19', file: '단가계약서.jpg' },
  { key: 'none', by: 'kr50', ago: 1, at: '17:15:02', file: 'IMG_0452.jpg' },
];

const IP = '10.20.4.31';

export async function seedDocs(o: SeedEnv): Promise<void> {
  const papers = pastSamples(o.mart, o.today);
  const tree = entityTree(o.mart);
  const off = new Set(o.mart.all<{ d: string }>("SELECT holiday_date AS d FROM holidays WHERE country = 'KR'").map((r) => r.d));
  o.mart.tx(() => o.sys.tx(() => {
    for (const d of PAST) {
      const s = papers[d.key];
      const user = findUser(o.sys, d.by);
      if (!s || !user) continue;
      let day = addDays(o.today, -d.ago);
      while (isWeekend(day) || off.has(day)) day = addDays(day, -1);
      const at = `${day} ${d.at}`;
      const v: Viewer = { user, tree, codes: allowedCodes(tree, user) };
      const id = o.newId('doc');
      saveDoc({ mart: o.mart, sys: o.sys, today: o.today, tree }, { id, name: d.file, mime: /png$/.test(d.file) ? 'image/png' : 'image/jpeg', reading: fromSample(s), home: s.entity_code, codes: v.codes, by: user.id, at, sample: s });
      // 여기서 쓰는 것은 두 DB와 시각, 번호뿐이다
      const when = (time: string) => ({ ...o, now: () => time, today: () => o.today }) as unknown as AppContext;
      writeAudit(when(at), user, IP, '증빙 올리기', id, { 이름: d.file, 법인: s.entity_code });
      if (!d.act) continue;
      const later = `${day} ${d.at.slice(0, 3)}${String(Math.min(59, Number(d.at.slice(3, 5)) + 9)).padStart(2, '0')}${d.at.slice(5)}`;
      const ctx = when(later);
      const row = findDoc(ctx, v, id);
      if (d.act === 'confirm') { confirmDoc(ctx, v, row, d.note ?? null); writeAudit(ctx, user, IP, '증빙 확인', id, { 앞상태: row.status, 이유: d.note ?? null }); }
      else { const { alertId } = raiseAlert(ctx, v, row, d.note ?? null); writeAudit(ctx, user, IP, '증빙을 알림으로 남기기', id, { 알림: alertId, 새로만듦: true }); }
    }
  }));
}
