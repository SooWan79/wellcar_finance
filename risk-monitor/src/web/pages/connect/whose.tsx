// 여러 회사의 자료가 섞인 표가 여럿이면 이 법인을 적은 값을 한 번만 묻고, 맞춘 표에 모두 적용한다.
import { useState } from 'react';
import type { MapReview, TableMapping } from '../../../core/api/contract.ts';
import { filterBy, mixedIn, onlyOurs, sameCompany } from '../../../core/connect/company.ts';
import { int } from '../../../core/format.ts';
import { Btn, Check, Sheet, cx } from '../../ui/index.ts';

const FIRST = 12;
export function WhoseSheet({ name, names, taken, list, seen, tried, onPick }: { name: string; /** 이 법인의 이름과 코드. 같은 값이 있으면 미리 표시한다 */ names: string[]; /** 다른 법인의 연결이 이미 자기 자료로 받고 있는 값 */ taken: { value: string; name: string }[]; list: TableMapping[]; seen: MapReview; /** 고르지 않고 저장을 눌렀는지 */ tried: boolean; onPick: (next: TableMapping[], say: string, code?: string) => void }) {
  const mixed = mixedIn(list, seen.companies);
  const count = new Map<string, number>();
  for (const m of mixed) for (const v of seen.companies[m.target]) { const key = [...count.keys()].find((x) => sameCompany(x, v)) ?? v; count.set(key, (count.get(key) ?? 0) + 1); }
  const values = [...count].sort((a, b) => b[1] - a[1]).map(([v]) => v);
  const [picked, setPicked] = useState<string[]>(() => values.filter((v) => names.some((n) => sameCompany(n, v))));
  const [all, setAll] = useState(false);
  const none = tried && !picked.length;
  const by = (v: string) => [...new Set(taken.filter((t) => sameCompany(t.value, v)).map((t) => t.name))].slice(0, 2).join(', ');
  const only = () => onPick(onlyOurs(list, seen.companies, picked), `표 ${int(mixed.length)}개에서 ${values.filter((v) => picked.includes(v)).join(', ')}의 자료만 읽습니다.`, values.find((v) => picked.includes(v)));
  const whole = () => onPick(list.map((m) => (mixed.includes(m) ? { ...filterBy(m, null), whole: true } : m)), `표 ${int(mixed.length)}개를 모두 이 법인의 자료로 읽습니다.`);
  return (
    <Sheet title={`표 ${int(mixed.length)}개에 여러 회사의 자료가 함께 적혀 있습니다`} sub={`이 연결은 ${name}의 자료만 받습니다. 어느 값이 이 법인인지 한 번만 골라 주시면 표마다 그 자료만 읽습니다.`}>
      <fieldset className={cx('cn-who', none && 'field-bad')}><legend>이 법인을 적은 값</legend>
        <div>{(all ? values : values.slice(0, FIRST)).map((v) => <Check key={v} checked={picked.includes(v)} onToggle={(on) => setPicked(on ? [...picked, v] : picked.filter((x) => x !== v))}>{v}<small> 표 {int(count.get(v)!)}개{by(v) && `, 지금은 ${by(v)}의 자료로 받음`}</small></Check>)}</div>
        {values.length > FIRST && <Btn size="sm" kind="quiet" className="cn-more" onClick={() => setAll(!all)}>{all ? '줄여 보기' : `값 ${int(values.length)}가지 모두 보기`}</Btn>}
        {none && <p className="hint" role="alert">이 법인을 적은 값에 표시해 주세요. 정하지 않으면 수집이 멈춥니다.</p>}
        <span className="row"><Btn size="sm" kind="primary" disabled={!picked.length} onClick={only}>고른 값만 읽기</Btn><Btn size="sm" onClick={whole}>모두 이 법인의 자료입니다</Btn></span>
      </fieldset>
    </Sheet>
  );
}
