// 그룹 리스크 주간 브리핑과 종합 점검. 둘 다 이미 나온 알림과 지표에서 출발해 가장 무거운 곳으로 내려간다.
import { LEVEL_LABEL } from '../../types.ts';
import type { ProcessCode, Severity } from '../../types.ts';
import { scoreLevel } from '../../detect/engine.ts';
import type { Row } from '../../db/types.ts';
import { int, josa, monthKo, won } from '../../format.ts';
import { addDays, addMonths, diffDays, monthOf, weekStart } from '../../time.ts';
import { LEAD, PRIORITY } from '../../services/alert-items.ts';
import { finding, inList, lit } from '../inquiry.ts';
import type { Draft, Inquiry, Look, Period } from '../inquiry.ts';
import { METRIC_IDS, METRIC_SQL, PROCESS_NAME, PROCESS_SQL, SEVERITY_SQL, VALUE_SQL, firstAction, maxBy, names, ofWhich, quote, sum, valued } from '../say.ts';
import type { Book } from './book.ts';

interface Hot extends Row { entity_code: string; process: ProcessCode; severity: Severity; indicator_id: string; ref_id: string; 알림번호: string; 법인: string; 지표: string; 제목: string; 설명: string; 상대: string | null; 관련금액: number | null; 발생일: string; 처리상태: string }
const HOT = `SELECT a.entity_code, a.process, a.severity, a.indicator_id, a.ref_id, a.alert_id AS 알림번호, e.short_name AS 법인, ${SEVERITY_SQL('a.severity')} AS 심각도, a.indicator_name AS 지표, a.title AS 제목, a.summary AS 설명, a.party AS 상대, a.amount_krw AS 관련금액, a.event_date AS 발생일, a.status AS 처리상태
FROM risk_alerts a JOIN entities e ON e.entity_code = a.entity_code`;
const HOT_KEYS = ['entity_code', 'process', 'severity', 'indicator_id', 'ref_id'];
/** 알림 화면의 '먼저 볼 순서'와 같은 순서 */
const rank = (q: Inquiry): string => `${PRIORITY.replaceAll(':today', lit(q.today))} DESC, a.severity DESC, a.event_date DESC, a.alert_id`;
const LABELS = { 새알림: { label: '새 알림', format: 'int' as const }, 무거운알림: { label: '경고와 위험', format: 'int' as const }, 앞기간: { label: '바로 앞 기간', format: 'int' as const } };

/** 상대나 거래가 같은 알림. 여러 지표가 같은 곳을 가리키면 우연일 가능성이 낮다 */
async function around(q: Inquiry, top: Hot): Promise<Look<Row & { 관계: string }>> {
  const same = top.상대 ? `a.party = ${lit(top.상대)}` : `a.ref_id = ${lit(top.ref_id)}`;
  return q.look<Row & { 관계: string }>({
    tool: 'get_alerts', as: `'${top.제목}'에 얽힌 알림`,
    title: top.상대 ? `${josa(top.상대, '과', '와')} 얽힌 다른 알림이 있는지 봅니다` : `${top.법인}에서 같은 유형이 되풀이되는지 봅니다`,
    why: `${top.알림번호}번이 가장 무거워 이 건을 파고듭니다. 한 건만 튄 것인지, 같은 곳에서 여러 징후가 나온 것인지에 따라 대응이 달라집니다.`,
    sql: `SELECT a.alert_id AS 알림번호, CASE WHEN ${same} THEN '같은 상대' ELSE '같은 유형' END AS 관계, a.indicator_name AS 지표, a.title AS 제목, a.summary AS 설명, a.event_date AS 발생일, a.amount_krw AS 관련금액, a.status AS 처리상태
FROM risk_alerts a WHERE a.entity_code = ${lit(top.entity_code)} AND (${same} OR a.indicator_id = ${lit(top.indicator_id)}) ORDER BY 관계, a.event_date DESC, a.alert_id`,
    chart: { type: 'table' },
    tell: (r) => {
      const [a, b] = [r.filter((x) => x.관계 === '같은 상대').length, r.filter((x) => x.관계 === '같은 유형').length];
      if (a > 1) return `같은 상대에서 알림이 ${a}건 나왔습니다. 여러 지표가 같은 곳을 가리킵니다.`;
      return b ? `같은 상대의 다른 알림은 없지만 같은 유형이 ${b}건 더 있습니다.` : '이 건 말고 같은 상대나 같은 유형의 알림은 없습니다.';
    },
  });
}

interface Late extends Row { entity_code: string; 법인: string; 기한넘김: number; 무거운건: number; 가장오래된기한: string }
async function late(q: Inquiry, where: string): Promise<Look<Late>> {
  return q.look<Late>({
    tool: 'get_alerts', as: '처리 기한이 지난 알림', title: '처리 기한이 지났는데 끝나지 않은 알림을 셉니다', keys: ['entity_code'],
    sql: `SELECT e.entity_code, e.short_name AS 법인, count(*) AS 기한넘김, sum(a.severity >= 3) AS 무거운건, min(a.due_date) AS 가장오래된기한
FROM risk_alerts a JOIN entities e ON e.entity_code = a.entity_code WHERE a.status <> '종결' AND a.due_date < ${lit(q.today)}${where} GROUP BY e.entity_code ORDER BY 기한넘김 DESC, 법인`,
    hints: { 기한넘김: { label: '기한 지난 알림', format: 'int' }, 무거운건: { label: '그 가운데 경고 이상', format: 'int' }, 가장오래된기한: { label: '가장 오래된 기한' } },
    chart: { type: 'hbar', x: '법인', y: ['기한넘김'], format: 'int' },
    tell: (r) => (r.length ? `기한이 지난 알림이 ${int(sum(r, (x) => x.기한넘김))}건이고, ${r.length > 1 ? `${josa(r[0].법인, '이', '가')} ${r[0].기한넘김}건으로 가장 많습니다.` : `가장 오래된 기한은 ${q.day(r[0].가장오래된기한)}입니다.`}` : '기한이 지난 알림은 없습니다.'),
  });
}

interface Moved extends Row { entity_code: string; indicator_id: string; 법인: string; 지표: string; 앞달: number | string | null; 이번값: number | string; 단계: string; 앞단계: string }
const LEVEL_SQL = (c: string): string => `CASE ${c} WHEN 3 THEN '위험' WHEN 2 THEN '경고' WHEN 1 THEN '주의' ELSE '정상' END`;
/** 마지막으로 끝난 달에 단계가 오른 비율 지표. 오른 것이 없으면 지금 나쁜 것을 보여 준다 */
async function metrics(q: Inquiry, month: string, fields: ProcessCode[]): Promise<Look<Moved>> {
  const ids = METRIC_IDS.filter((i) => !fields.length || fields.includes(i.slice(0, 3) as ProcessCode));
  return q.look<Moved>({
    tool: 'get_kri', as: `${monthKo(month)}에 기준을 벗어난 비율 지표`, title: `${monthKo(month)} 비율 지표 가운데 나빠진 것을 찾습니다`, why: '알림은 한 건씩 나오지만 비율 지표는 회사 전체의 흐름을 보여 줍니다.', keys: ['entity_code', 'indicator_id'],
    sql: `SELECT k.entity_code, k.indicator_id, e.short_name AS 법인, ${METRIC_SQL('k.indicator_id')} AS 지표, ${VALUE_SQL('p')} AS 앞달, ${VALUE_SQL('k')} AS 이번값, ${LEVEL_SQL('k.level')} AS 단계, ${LEVEL_SQL('coalesce(p.level, 0)')} AS 앞단계
FROM kri_values k JOIN entities e ON e.entity_code = k.entity_code LEFT JOIN kri_values p ON p.entity_code = k.entity_code AND p.indicator_id = k.indicator_id AND p.month = ${lit(addMonths(month, -1))}
WHERE k.month = ${lit(month)} AND k.level >= 1 AND k.indicator_id IN ${inList(ids)} ORDER BY k.level - coalesce(p.level, 0) DESC, k.level DESC, 법인, 지표`,
    hints: { 앞달: { label: '그 앞달 값', format: 'num' }, 이번값: { label: '이번 값', format: 'num' }, 앞단계: { label: '그 앞달 단계' } }, chart: { type: 'table' },
    tell: (r) => {
      const up = r.filter(rose);
      if (!r.length) return '기준을 벗어난 비율 지표는 없습니다.';
      return up.length ? `단계가 오른 지표가 ${up.length}개입니다. ${up[0].법인}의 ${josa(plain(up[0].지표), '이', '가')} 눈에 띕니다.` : `기준을 벗어난 지표가 ${r.length}개 있지만, 앞달보다 단계가 오른 것은 없습니다.`;
    },
  });
}
const STAGE = ['정상', '주의', '경고', '위험'];
const rose = (r: Moved): boolean => STAGE.indexOf(r.단계) > STAGE.indexOf(r.앞단계);
const plain = (s: string): string => s.replace(/\(.*\)$/, '');
const change = (r: Moved): string => `${r.법인}의 ${josa(plain(r.지표), '이', '가')}${r.앞달 == null ? '' : ` ${valued(r.앞달, r.지표)}에서`} ${josa(valued(r.이번값, r.지표), '으로', '로')}`;

function metricFinding(q: Inquiry, k: Look<Moved>, month: string): ReturnType<typeof finding> | null {
  const up = k.rows.filter(rose);
  // 한 법인에 몰려 있어도 여러 법인이 보이게 고른다
  const pool = up.length ? up : k.rows;
  const show = [...pool.filter((r, i) => pool.findIndex((x) => x.entity_code === r.entity_code) === i), ...pool].filter((r, i, all) => all.indexOf(r) === i).slice(0, 3);
  if (!show.length) return null;
  const level = Math.max(...show.map((r) => STAGE.indexOf(r.단계)), 1);
  const ids = [...new Set(show.flatMap((r) => q.alertIds({ indicators: [r.indicator_id], entity: r.entity_code, limit: 2 })))];
  return up.length
    ? finding(`${names(up.map((r) => r.법인))}의 비율 지표가 나빠졌습니다`, `${monthKo(month)}에 단계가 오른 지표가 ${up.length}개입니다. ${up.length > show.length ? '그 가운데 ' : ''}${show.map(change).join(', ')} 바뀌었습니다. 한 건의 거래가 아니라 업무 전체의 흐름이 바뀐 것일 수 있어 원인을 따로 살펴야 합니다.`, level as Severity, null, k.ids, ids)
    : finding(`기준을 벗어난 채 머무는 비율 지표가 ${k.rows.length}개입니다`, `${show.map((r) => `${r.법인} ${plain(r.지표)} ${valued(r.이번값, r.지표)}`).join(', ')}${k.rows.length > show.length ? ' 등' : ''}입니다. 앞달보다 단계가 오르지는 않았지만 기준을 벗어난 상태가 이어지고 있습니다.`, level as Severity, null, k.ids, ids);
}

export const weekly: Book = {
  id: 'weekly', needs: 'kri_values', title: '그룹 리스크 주간 브리핑', minutes: 3, days: 7,
  desc: '지난 한 주에 새로 나온 알림, 위험도가 오른 법인, 기한이 지난 건을 한 번에 정리합니다.',
  goal: '이번 주에 새로 나온 리스크를 정리하고, 가장 먼저 확인할 건과 그 까닭을 알려 주세요.',
  plan: ['새 알림을 법인별로 세기', '위험도가 오른 법인 찾기', '먼저 볼 알림 추리기', '가장 무거운 건 파고들기', '기한이 지난 알림 확인', '비율 지표의 변화 확인', '처리 속도 확인'],
  async run(q) {
    const p = q.period;
    const span = diffDays(p.from, p.to) + 1;
    const before: Period = { from: addDays(p.from, -span), to: addDays(p.from, -1), label: '바로 앞 기간' };
    const word = q.periodGiven ? p.label : '지난 7일';

    const earlier = (n: number): string => (n ? `${int(n)}건이었습니다` : '없었습니다');
    const flow = (came: number, closed: number): string => (came && closed ? `${int(came)}건이 새로 나오고 ${int(closed)}건을 끝냈습니다` : came ? `${int(came)}건이 새로 나왔고 끝낸 것은 없습니다` : `새로 나온 것은 없고 ${int(closed)}건을 끝냈습니다`);
    const kindNow = `CASE WHEN ${q.within('a.detected_at', p)} THEN a.indicator_name END`;
    interface Fresh extends Row { entity_code: string; 법인: string; 새알림: number; 무거운알림: number; 앞기간: number; 유형수: number; kinds: string }
    const fresh = await q.look<Fresh>({
      tool: 'get_alerts', as: `${word} 동안 새로 나온 알림`, title: `${word} 동안 새로 나온 알림을 ${q.single ? '셉니다' : '법인별로 셉니다'}`, keys: ['entity_code', 'kinds'], hints: { ...LABELS, 유형수: { label: '새 알림의 유형 수', format: 'int' } },
      sql: `SELECT e.entity_code, e.short_name AS 법인, sum(${q.within('a.detected_at', p)}) AS 새알림, sum(a.severity >= 3 AND ${q.within('a.detected_at', p)}) AS 무거운알림, sum(${q.within('a.detected_at', before)}) AS 앞기간, count(DISTINCT ${kindNow}) AS 유형수, json_group_array(DISTINCT ${kindNow}) AS kinds
FROM risk_alerts a JOIN entities e ON e.entity_code = a.entity_code WHERE a.detected_at >= ${lit(before.from)} AND a.detected_at < ${lit(addDays(p.to, 1))} GROUP BY e.entity_code ORDER BY 무거운알림 DESC, 새알림 DESC, 법인`,
      chart: { type: 'bar', x: '법인', y: ['새알림', '앞기간'], format: 'int' },
      tell: (r) => (sum(r, (x) => x.새알림) ? `새 알림이 ${int(sum(r, (x) => x.새알림))}건 나왔고 ${ofWhich(sum(r, (x) => x.새알림), sum(r, (x) => x.무거운알림))} 바로 앞 같은 기간에는 ${earlier(sum(r, (x) => x.앞기간))}.` : '새로 나온 알림이 없습니다.'),
    });
    const total = sum(fresh.rows, (r) => r.새알림);
    const heavy = sum(fresh.rows, (r) => r.무거운알림);
    const prev = sum(fresh.rows, (r) => r.앞기간);

    interface Score extends Row { entity_code: string; 법인: string; 위험도: number; 앞선위험도: number | null; 변화: number; 미해결건수: number }
    const score = await q.look<Score>({
      tool: 'compare_entities', as: '법인별 위험도와 변화', title: '위험도가 얼마나 달라졌는지 견줍니다', why: '새 알림이 많아도 예전 건이 함께 정리됐다면 위험도는 오르지 않습니다.', keys: ['entity_code'],
      sql: `SELECT e.entity_code, e.short_name AS 법인, round(n.score, 0) AS 위험도, round(o.score, 0) AS 앞선위험도, round(n.score, 0) - round(coalesce(o.score, 0), 0) AS 변화, n.open_count AS 미해결건수
FROM risk_scores n JOIN entities e ON e.entity_code = n.entity_code LEFT JOIN risk_scores o ON o.entity_code = n.entity_code AND o.process = 'ALL' AND o.score_date = (SELECT max(score_date) FROM risk_scores WHERE score_date < ${lit(p.from)})
WHERE n.process = 'ALL' AND n.score_date = (SELECT max(score_date) FROM risk_scores WHERE score_date <= ${lit(p.to)}) ORDER BY n.score DESC, 법인`,
      hints: { 위험도: { format: 'int' }, 앞선위험도: { label: '기간 시작 때 위험도', format: 'int' }, 변화: { format: 'int' } }, chart: { type: 'bar', x: '법인', y: ['위험도', '앞선위험도'], format: 'int' },
      tell: (r) => {
        const up = maxBy(r, (x) => x.변화);
        if (!up) return '위험도 기록이 아직 없습니다.';
        return up.변화 > 0 ? `${josa(up.법인, '이', '가')} ${int(up.앞선위험도 ?? 0)}점에서 ${int(up.위험도)}점으로 가장 많이 올랐습니다.` : `위험도가 오른 법인은 없습니다. 가장 높은 곳은 ${r[0].법인} ${int(r[0].위험도)}점입니다.`;
      },
    });

    const hot = await q.look<Hot>({
      tool: 'get_alerts', as: '먼저 볼 새 알림', keys: HOT_KEYS, title: `새 알림 가운데 ${heavy ? '경고 이상인 것을' : '금액이 큰 것을'} 추립니다`,
      // 상황판 첫 줄과 같은 건이 나오게, 아직 아무도 손대지 않은 것부터 본다
      sql: `${HOT} WHERE ${q.within('a.detected_at', p)}${heavy ? ' AND a.severity >= 3' : ''} ORDER BY ${LEAD.replaceAll(':today', lit(q.today))} LIMIT 40`, chart: { type: 'table' },
      tell: (r) => (r.length ? `${['신규', '소명완료'].includes(r[0].처리상태) ? '아직 처리를 시작하지 않은 것 가운데 ' : ''}${r[0].법인}의 ${quote(r[0].제목, '이', '가')} 가장 무겁습니다.` : '추릴 알림이 없습니다.'),
    });
    const top = hot.rows[0];
    // 새 알림이 없으면 열려 있는 알림에서 가장 무거운 것을 본다
    const oldest = top ? null : await q.look<Hot>({
      tool: 'get_alerts', as: '아직 열려 있는 알림', keys: HOT_KEYS, title: '새 알림이 없어, 아직 끝나지 않은 알림을 봅니다',
      sql: `${HOT} WHERE a.status <> '종결' ORDER BY ${rank(q)} LIMIT 20`, chart: { type: 'table' },
      tell: (r) => (r.length ? `열려 있는 알림 가운데 ${r[0].법인}의 ${quote(r[0].제목, '이', '가')} 가장 무겁습니다.` : '열려 있는 알림도 없습니다.'),
    });
    const lead = top ?? oldest?.rows[0];
    const tied = lead ? await around(q, lead) : null;
    const over = await late(q, '');
    const month = addMonths(monthOf(p.to), p.to === q.today || p.to < `${monthOf(p.to)}-28` ? -1 : 0);
    const kri = await metrics(q, month, []);

    interface Pace extends Row { 주: string; 새알림: number; 종결: number }
    const since = addDays(weekStart(p.to), -49);
    const pace = await q.look<Pace>({
      tool: 'get_alerts', as: '주마다 새로 나온 알림과 끝낸 알림', title: '나오는 속도와 끝내는 속도를 견줍니다', why: '끝내는 수가 새로 나오는 수보다 적으면 밀린 건이 쌓입니다.',
      sql: `WITH w AS (SELECT date(detected_at, 'weekday 0', '-6 days') AS 주, 1 AS n, 0 AS c FROM risk_alerts WHERE detected_at >= ${lit(since)} AND detected_at < ${lit(addDays(p.to, 1))}
  UNION ALL SELECT date(closed_at, 'weekday 0', '-6 days'), 0, 1 FROM risk_alerts WHERE status = '종결' AND closed_at >= ${lit(since)} AND closed_at < ${lit(addDays(p.to, 1))})
SELECT 주, sum(n) AS 새알림, sum(c) AS 종결 FROM w GROUP BY 주 ORDER BY 주`,
      hints: { 주: { label: '주(월요일)', format: 'date' }, 새알림: { label: '새 알림', format: 'int' }, 종결: { label: '끝낸 알림', format: 'int' } }, chart: { type: 'line', x: '주', y: ['새알림', '종결'], format: 'int' },
      tell: (r) => { const [a, b] = [sum(r, (x) => x.새알림), sum(r, (x) => x.종결)]; return a || b ? `최근 여덟 주 동안 ${flow(a, b)}. ${b < a ? '밀린 건이 늘고 있습니다.' : '나온 만큼 끝내고 있습니다.'}` : '최근 여덟 주 동안 나오거나 끝낸 알림이 없습니다.'; },
    });

    const findings = [];
    const kin = new Set(tied?.rows.filter((r) => r.관계 === '같은 상대').map((r) => r.알림번호));
    if (lead) {
      findings.push(finding(`${lead.법인}: ${lead.제목}`, `${lead.설명}${kin.size > 1 ? ` 같은 상대에서 나온 알림이 모두 ${kin.size}건이라 함께 살펴보는 편이 좋습니다.` : ''}`, lead.severity, lead.관련금액, [...(top ? hot.ids : oldest?.ids ?? []), ...(tied?.ids ?? [])], [...new Set([lead.알림번호, ...[...kin].map(String)])]));
      q.act(lead.entity_code, lead.process, lead.severity >= 4 ? 1 : 3, `${lead.알림번호}번 건: ${firstAction(lead.indicator_id, lead.process)}`);
    }
    // 앞의 건과 다른 이야기를 꼽는다. 같은 송금을 자금 지표도 잡았다고 두 번 적으면 다른 건이 가려진다
    const second = hot.rows.find((r) => (r.entity_code !== lead?.entity_code || r.process !== lead?.process) && !kin.has(r.알림번호));
    if (second && second.severity >= 3) {
      findings.push(finding(`${second.법인}: ${second.제목}`, second.설명, second.severity, second.관련금액, hot.ids, [second.알림번호]));
      q.act(second.entity_code, second.process, second.severity >= 4 ? 1 : 3, `${second.알림번호}번 건: ${firstAction(second.indicator_id, second.process)}`);
    }
    const riser = maxBy(score.rows, (r) => r.변화);
    if (riser && riser.변화 >= 5) {
      const f = fresh.rows.find((r) => r.entity_code === riser.entity_code);
      const mine = hot.rows.filter((r) => r.entity_code === riser.entity_code);
      const kinds = (JSON.parse(f?.kinds ?? '[]') as (string | null)[]).filter((k) => k != null);
      findings.push(finding(`${riser.법인}의 위험도가 ${int(riser.앞선위험도 ?? 0)}점에서 ${int(riser.위험도)}점으로 올랐습니다`, `${f?.새알림 ? `${word} 동안 새 알림이 ${int(f.새알림)}건 나왔고 ${ofWhich(f.새알림, f.무거운알림)}` : `${word} 동안 새로 나온 알림은 없습니다.`} 끝나지 않은 알림은 모두 ${int(riser.미해결건수)}건입니다.${kinds.length ? ` 새로 나온 것은 ${names(kinds, '가지')}입니다.` : ''}`, riser.위험도 >= 70 ? 4 : riser.위험도 >= 45 ? 3 : 2, null, [...score.ids, ...fresh.ids], mine.slice(0, 6).map((r) => r.알림번호)));
    }
    if (over.rows.length) {
      const n = sum(over.rows, (r) => r.기한넘김);
      const heavyLate = sum(over.rows, (r) => r.무거운건);
      findings.push(finding(`처리 기한이 지난 알림이 ${int(n)}건 쌓였습니다`, `${ofWhich(n, heavyLate)} ${over.rows.length > 1 ? `${josa(over.rows[0].법인, '이', '가')} ${over.rows[0].기한넘김}건으로 가장 많고, ` : ''}가장 오래된 것은 ${q.day(over.rows.map((r) => r.가장오래된기한).sort()[0])}이 기한이었습니다. 기한이 지난 건은 돈을 돌려받거나 증빙을 찾기가 점점 어려워집니다.`, heavyLate ? 3 : 2, null, [...over.ids, ...pace.ids]));
      q.act(over.rows[0].entity_code, null, 5, `기한이 지난 ${over.rows[0].법인} 알림 ${over.rows[0].기한넘김}건을 다시 나누어 맡기고, 새 기한을 적습니다.`);
    }
    const m = metricFinding(q, kri, month);
    if (m) findings.push(m);

    const [open, done] = [sum(pace.rows, (r) => r.새알림), sum(pace.rows, (r) => r.종결)];
    return {
      title: q.single ? `${q.name(q.codes[0])} 리스크 주간 브리핑` : q.entities.some((e) => !e.parent_code) ? '그룹 리스크 주간 브리핑' : '담당 법인 리스크 주간 브리핑',
      headline: lead ? (top ? `${word} 동안 새 알림이 ${int(total)}건 나왔고, ${lead.법인}의 ${quote(lead.제목, '을', '를')} 가장 먼저 확인해야 합니다.` : `${word} 동안 새 알림은 없었고, 남은 건 가운데 ${lead.법인}의 ${quote(lead.제목, '이', '가')} 가장 무겁습니다.`) : `${word} 동안 새로 나온 알림이 없고 열려 있는 알림도 없습니다.`,
      summary: [
        total ? `${word} 동안 새 알림이 ${int(total)}건 나왔고 ${ofWhich(total, heavy)} 바로 앞 같은 기간에는 ${earlier(prev)}.` : `${word} 동안 새로 나온 알림은 없습니다.`,
        ...(lead ? [`가장 급한 것은 ${lead.법인}의 ${lead.상대 ? `${lead.상대} 건` : `'${lead.제목}' 건`}${lead.관련금액 ? `으로, 관련 금액은 ${won(lead.관련금액)}입니다.` : '입니다.'}`] : []),
        ...(over.rows.length ? [`처리 기한이 지난 알림은 ${int(sum(over.rows, (r) => r.기한넘김))}건입니다.`] : ['처리 기한이 지난 알림은 없습니다.']),
        ...(open || done ? [`최근 여덟 주 동안 ${flow(open, done)}.`] : []),
      ],
      findings,
      limits: ['이 브리핑은 탐지에서 나온 알림을 정리한 것입니다. 알림이 됐다고 모두 문제인 것은 아니며, 담당자가 확인하기 전까지는 확인이 필요한 건입니다.'],
    };
  },
};

export const overall: Book = {
  id: 'overall', needs: 'kri_values', title: '종합 점검', minutes: 3, days: 90,
  desc: '위험도가 가장 높은 법인과 업무를 찾아 그곳부터 살펴봅니다.',
  goal: '지금 가장 위험한 법인과 업무를 찾아 무엇을 확인해야 하는지 알려 주세요.',
  plan: ['법인과 업무별 위험도 확인', '가장 높은 곳의 알림 읽기', '얽힌 알림 찾기', '다른 법인에도 있는지 확인', '비율 지표 확인', '기한이 지난 알림 확인'],
  async run(q, fields): Promise<Draft> {
    const only = fields.length ? ` AND process IN ${inList(fields)}` : '';
    const area = fields.length ? names(fields.map((f) => PROCESS_NAME[f]), '개 업무') : '';
    interface Cell extends Row { entity_code: string; process: ProcessCode; 법인: string; 업무: string; 위험도: number; 미해결건수: number }
    const map = await q.look<Cell>({
      tool: 'compare_entities', as: '법인과 업무별 위험도', title: area ? `${area} 업무의 위험도를 ${q.single ? '봅니다' : '법인끼리 견줍니다'}` : '법인과 업무별 위험도를 한눈에 봅니다', keys: ['entity_code', 'process'],
      sql: `SELECT s.entity_code, s.process, e.short_name AS 법인, ${PROCESS_SQL('s.process')} AS 업무, round(s.score, 0) AS 위험도, s.open_count AS 미해결건수 FROM risk_scores s JOIN entities e ON e.entity_code = s.entity_code
WHERE s.process <> 'ALL'${only.replace('process', 's.process')} AND s.score_date = (SELECT max(score_date) FROM risk_scores) ORDER BY s.score DESC, 법인, 업무`,
      hints: { 위험도: { format: 'int' } }, chart: q.single ? { type: 'hbar', x: '업무', y: ['위험도'], format: 'int' } : fields.length === 1 ? { type: 'hbar', x: '법인', y: ['위험도'], format: 'int' } : { type: 'heat', x: '업무', y: ['위험도'], series: '법인', format: 'int' },
      tell: (r) => (r.length ? r.length > 1 ? `${r[0].법인}의 ${josa(r[0].업무, '이', '가')} ${int(r[0].위험도)}점으로 가장 높습니다.` : `${r[0].법인}의 ${r[0].업무} 위험도는 ${int(r[0].위험도)}점입니다.` : '끝나지 않은 알림이 없어 위험도가 매겨진 곳이 없습니다.'),
    });
    const cell = map.rows[0];
    const hot = await q.look<Hot>({
      tool: 'get_alerts', as: cell ? `${cell.법인} ${cell.업무}의 열린 알림` : '최근 알림', keys: HOT_KEYS,
      title: cell ? `${cell.법인}의 ${cell.업무} 알림을 무거운 순서로 읽습니다` : '최근에 나온 알림이 있었는지 봅니다', why: cell ? '위험도가 가장 높은 곳이라 여기부터 파고듭니다.' : '열린 건이 없으므로 이미 끝난 건까지 넓혀 봅니다.',
      sql: `${HOT} WHERE ${cell ? `a.entity_code = ${lit(cell.entity_code)} AND a.process = ${lit(cell.process)} AND a.status <> '종결'` : `${q.within('a.event_date')}${only.replace('process', 'a.process')}`} ORDER BY ${rank(q)}`, chart: { type: 'table' },
      tell: (r) => (r.length ? `${r.length > 1 ? `${r.length}건 가운데 ` : ''}${quote(r[0].제목, '이', '가')} 가장 무겁습니다.` : '이 기간에 나온 알림이 없습니다.'),
    });
    const top = hot.rows[0];
    const tied = top ? await around(q, top) : null;
    interface Kind extends Row { process: ProcessCode; 지표: string; 열린알림: number; 법인수: number; 관련금액: number }
    const spread = await q.look<Kind>({
      tool: 'get_alerts', as: `${area || '모든 업무'}의 열린 알림을 지표별로`, title: q.single ? '열린 알림을 지표별로 나눕니다' : '다른 법인에도 같은 문제가 있는지 지표별로 나눕니다', why: '여러 법인에서 함께 나오는 유형은 한 사람의 실수가 아니라 절차의 빈틈일 수 있습니다.', keys: ['process'],
      sql: `WITH one AS (SELECT indicator_name, process, entity_code, ref_type, ref_id, count(*) AS n, max(CASE WHEN ref_type = 'kri' THEN 0 ELSE abs(coalesce(amount_krw, 0)) END) AS amt FROM risk_alerts WHERE status <> '종결'${only} GROUP BY indicator_name, process, entity_code, ref_type, ref_id)
SELECT process, indicator_name AS 지표, sum(n) AS 열린알림, count(DISTINCT entity_code) AS 법인수, sum(amt) AS 관련금액 FROM one GROUP BY process, indicator_name ORDER BY 법인수 DESC, 열린알림 DESC, 지표`,
      hints: { 열린알림: { label: '열린 알림', format: 'int' }, 법인수: { label: '나온 법인 수', format: 'int' } }, chart: { type: 'hbar', x: '지표', y: ['열린알림'], format: 'int' },
      tell: (r) => (!r.length ? '열린 알림이 없습니다.' : r[0].법인수 > 1 ? `${quote(r[0].지표, '은', '는')} ${r[0].법인수}개 법인에서 함께 나왔습니다.` : `지표 ${r.length}개에서 알림이 열려 있고, 여러 법인에서 함께 나온 유형은 없습니다.`),
    });
    const month = addMonths(monthOf(q.today), -1);
    const kri = await metrics(q, month, fields);
    const over = await late(q, only.replace('process', 'a.process'));

    const findings = [];
    if (top && cell) {
      const kin = tied?.rows.filter((r) => r.관계 === '같은 상대') ?? [];
      const next = hot.rows.find((r) => r !== top && !kin.some((k) => k.알림번호 === r.알림번호));
      findings.push(finding(`${top.법인}: ${top.제목}`, `${top.설명}${kin.length > 1 ? ` 같은 상대에서 알림이 ${kin.length}건 나왔습니다.` : ''}`, top.severity, top.관련금액, [...hot.ids, ...(tied?.ids ?? [])], [...new Set([top.알림번호, ...kin.map((r) => String(r.알림번호))])]));
      findings.push(finding(`${cell.법인}의 ${cell.업무} 위험도가 ${int(cell.위험도)}점입니다`, `끝나지 않은 알림이 ${int(cell.미해결건수)}건 있습니다. ${next ? `${quote(next.제목, '도', '도')} 함께 봐야 합니다. ` : ''}위험도는 열린 알림이 얼마나 무겁고 최근에 생겼는지를 합쳐 매긴 점수이며, 지금은 ${LEVEL_LABEL[scoreLevel(cell.위험도)]} 단계입니다.`, cell.위험도 >= 70 ? 4 : cell.위험도 >= 45 ? 3 : 2, null, [...map.ids, ...hot.ids], hot.rows.slice(0, 6).map((r) => r.알림번호)));
      q.act(top.entity_code, top.process, top.severity >= 4 ? 1 : 3, `${top.알림번호}번 건: ${firstAction(top.indicator_id, top.process)}`);
    }
    const wide = spread.rows.find((r) => r.법인수 > 1);
    if (wide) findings.push(finding(`'${wide.지표}' 유형이 ${wide.법인수}개 법인에서 나왔습니다`, `열린 알림이 ${int(wide.열린알림)}건이고${wide.관련금액 ? ` 관련 금액은 ${won(wide.관련금액)}입니다` : ' 여러 법인에 걸쳐 있습니다'}. 법인마다 따로 고치기보다 그룹 공통 절차를 함께 살펴보는 편이 낫습니다.`, 2, wide.관련금액 || null, spread.ids));
    const m = metricFinding(q, kri, month);
    if (m) findings.push(m);
    if (over.rows.length) {
      findings.push(finding(`처리 기한이 지난 알림이 ${int(sum(over.rows, (r) => r.기한넘김))}건입니다`, `${ofWhich(sum(over.rows, (r) => r.기한넘김), sum(over.rows, (r) => r.무거운건))} ${over.rows.length > 1 ? `${josa(over.rows[0].법인, '이', '가')} ${over.rows[0].기한넘김}건으로 가장 많습니다.` : `가장 오래된 기한은 ${q.day(over.rows[0].가장오래된기한)}입니다.`}`, 2, null, over.ids));
      q.act(over.rows[0].entity_code, fields[0] ?? null, 5, `기한이 지난 ${over.rows[0].법인} 알림 ${over.rows[0].기한넘김}건의 진행 상황을 확인하고 새 기한을 적습니다.`);
    }
    return {
      title: `${q.single ? `${q.name(q.codes[0])} ` : ''}${area ? `${area} 점검` : '종합 점검'}`,
      headline: cell && top ? `${cell.법인}의 ${cell.업무} 위험도가 ${int(cell.위험도)}점${map.rows.length > 1 ? '으로 가장 높고' : '이고'}, 그중 '${top.제목}'부터 확인해야 합니다.` : `${area ? `${area} 업무에서 ` : ''}끝나지 않은 알림이 없습니다.`,
      summary: [
        ...(cell ? [`${cell.법인}의 ${cell.업무} 업무에 끝나지 않은 알림이 ${int(cell.미해결건수)}건 있고, 위험도는 ${int(cell.위험도)}점입니다.`] : [`${area || '모든'} 업무에 열려 있는 알림이 없습니다.`]),
        ...(top ? [`그중 가장 무거운 건은 '${top.제목}'입니다.`] : []),
        ...(wide ? [`'${wide.지표}' 유형은 ${wide.법인수}개 법인에서 함께 나왔습니다.`] : []),
        over.rows.length ? `처리 기한이 지난 알림은 ${int(sum(over.rows, (r) => r.기한넘김))}건입니다.` : '처리 기한이 지난 알림은 없습니다.',
      ],
      findings,
      limits: ['위험도는 탐지에서 나온 알림으로 매긴 점수입니다. 리스크 Pool에 담지 않아 탐지하지 않는 리스크는 점수에 나타나지 않습니다.'],
    };
  },
};
