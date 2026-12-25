// 새로 설치한 회사가 바로 쓸 수 있게 넣어 두는 기본 자료: 법인이 있는 나라의 공휴일과 직무분리 규칙.
import type { AppContext } from '../context.ts';
import type { Db } from '../db/types.ts';
import { FULL_YEAR, HOLIDAY_COUNTRIES, HOLIDAY_YEARS, holidaysOf } from '../calendar/holidays.ts';
import { getSetting, setSetting } from '../sys/schema.ts';

const IS_BASE = 'EXISTS (SELECT 1 FROM base_holidays b WHERE b.country = h.country AND b.holiday_date = h.holiday_date)';

/**
 * 기본 자료로 넣은 날을 따로 적어 두고, 회사가 휴일 표를 올리면 그 순간 회사 것이 앞서게 한다.
 * 한 해에 FULL_YEAR일 이상 올리면 그해 표를 통째로 올린 것으로 본다. 수집은 같은 날을 덮어쓰기만 하므로, 회사 표에 없는 기본 휴일은 여기서 지운다.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS base_holidays (country TEXT NOT NULL, holiday_date TEXT NOT NULL, PRIMARY KEY (country, holiday_date));
DROP TRIGGER IF EXISTS own_holidays;
CREATE TRIGGER own_holidays AFTER INSERT ON holidays BEGIN
  DELETE FROM base_holidays WHERE country = NEW.country AND holiday_date = NEW.holiday_date;
  DELETE FROM holidays WHERE country = NEW.country AND substr(holiday_date, 1, 4) = substr(NEW.holiday_date, 1, 4)
    AND holiday_date IN (SELECT holiday_date FROM base_holidays WHERE country = NEW.country)
    AND ${FULL_YEAR} <= (SELECT count(*) FROM holidays h WHERE h.country = NEW.country AND substr(h.holiday_date, 1, 4) = substr(NEW.holiday_date, 1, 4) AND NOT ${IS_BASE});
END;`;

/** 그 나라의 공휴일을 넣는다. 회사가 올린 행은 건드리지 않고, 앞서 넣은 기본 자료는 새 판으로 바꾼다 */
export function seedHolidays(mart: Db, country: string): void {
  if (!HOLIDAY_COUNTRIES.includes(country)) return;
  mart.exec(SCHEMA);
  mart.tx(() => {
    const p = { c: country };
    mart.run('DELETE FROM holidays WHERE country = :c AND holiday_date IN (SELECT holiday_date FROM base_holidays WHERE country = :c)', p);
    mart.run('DELETE FROM base_holidays WHERE country = :c', p);
    const own = new Set(mart.all<{ d: string }>('SELECT holiday_date AS d FROM holidays WHERE country = :c', p).map((r) => r.d));
    const full = (day: string): boolean => [...own].filter((d) => d.slice(0, 4) === day.slice(0, 4)).length >= FULL_YEAR;
    for (let y = HOLIDAY_YEARS.from; y <= HOLIDAY_YEARS.to; y += 1) {
      const days = holidaysOf(country, y).filter(([d]) => !own.has(d) && !full(d)); // 미국은 새해 첫날의 대체 휴일이 앞선 해 12월 31일일 수 있다
      mart.insertMany('holidays', ['country', 'holiday_date', 'holiday_name'], days.map(([d, name]) => [country, d, name]));
      mart.insertMany('base_holidays', ['country', 'holiday_date'], days.map(([d]) => [country, d]));
    }
  });
}

/** 함께 가지면 안 되는 권한 조합. 권한 이름은 회사마다 달라 연결할 때 이 이름으로 옮기거나 규칙 표를 새로 올린다 */
export const BASE_SOD: [id: string, a: string, b: string, risk: string][] = [
  ['SOD-01', '거래처등록', '지급실행', '거래처를 만들어 스스로 돈을 보낼 수 있습니다.'], ['SOD-02', '발주작성', '발주승인', '발주를 내고 직접 승인할 수 있습니다.'], ['SOD-03', '송장입력', '지급실행', '없는 송장을 넣고 지급까지 끝낼 수 있습니다.'],
  ['SOD-04', '전표작성', '전표승인', '장부를 고치고 직접 승인할 수 있습니다.'], ['SOD-05', '급여마스터', '급여지급', '직원 정보를 바꿔 급여를 빼돌릴 수 있습니다.'], ['SOD-06', '발주작성', '재고조정', '받지 않은 물건을 재고 조정으로 감출 수 있습니다.'],
];

/** 한 번만 넣는다. 회사가 규칙을 지우거나 바꾼 뒤에 되살리지 않기 위해서다 */
function seedSod(mart: Db, sys: Db): void {
  if (getSetting(sys, 'sodSeeded', false)) return;
  if (!mart.get('SELECT 1 FROM sod_rules')) mart.insertMany('sod_rules', ['rule_id', 'role_a', 'role_b', 'risk_desc'], BASE_SOD);
  setSetting(sys, 'sodSeeded', true);
}

/** 서버를 켤 때마다 부른다. 새 판에 더해진 해의 공휴일도 이때 들어간다 */
export function seedBasics({ mart, sys }: Pick<AppContext, 'mart' | 'sys'>): void {
  for (const { country } of mart.all<{ country: string }>('SELECT DISTINCT country FROM entities')) seedHolidays(mart, country);
  seedSod(mart, sys);
}
