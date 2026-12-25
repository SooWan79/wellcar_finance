// 밸류체인과 업무 프로세스가 만나는 칸마다 리스크가 몇 개인지. 칸을 누르면 그 리스크만 남는다.
import { useEffect, useMemo, useRef } from 'react';
import type { LibraryRisk } from '../../../core/types.ts';
import { CHAINS, LIB_PROCESSES } from '../../../core/library/axes.ts';
import { int } from '../../../core/format.ts';
import { patchQuery } from '../../lib/router.ts';
import { Btn, HeatGrid, Sheet } from '../../ui/index.ts';
import type { Filter } from './filter.ts';

export function Matrix({ list, f }: { /** 밸류체인과 업무만 뺀 나머지 조건으로 거른 것 */ list: LibraryRisk[]; f: Filter }) {
  const box = useRef<HTMLDivElement>(null);
  const values = useMemo(() => CHAINS.map((c) => LIB_PROCESSES.map((p) => list.filter((r) => r.process === p.code && r.chains.includes(c.code)).length)), [list]);
  // HeatGrid는 진하기만 보인다. 칸에 숫자를 적고, 고른 칸을 표시하고, 빈 칸은 건너뛰게 한다
  useEffect(() => {
    box.current?.querySelectorAll<HTMLButtonElement>('.heatgrid tbody button').forEach((b, i) => {
      const [r, c] = [Math.floor(i / LIB_PROCESSES.length), i % LIB_PROCESSES.length];
      const n = values[r][c];
      b.dataset.n = n ? String(n) : '';
      b.tabIndex = n ? 0 : -1;
      b.disabled = !n;
      b.setAttribute('aria-pressed', String(f.chain === CHAINS[r].code && f.process === LIB_PROCESSES[c].code));
    });
  });
  const pick = (r: number, c: number) => {
    const [chain, process] = [CHAINS[r].code, LIB_PROCESSES[c].code];
    patchQuery(f.chain === chain && f.process === process ? { chain: null, process: null, page: null } : { chain, process, page: null });
  };
  const top = values.flatMap((row, r) => row.map((n, c) => ({ n, r, c }))).sort((a, b) => b.n - a.n)[0];
  const same = values.flat().filter((n) => n === top.n).length;
  const on = f.chain || f.process;
  const chain = CHAINS.find((c) => c.code === f.chain)?.short;
  const process = LIB_PROCESSES.find((p) => p.code === f.process)?.short;
  const left = list.filter((r) => (!f.chain || (r.chains as string[]).includes(f.chain)) && (!f.process || r.process === f.process)).length;
  const title = on ? `${[chain && `${chain} 단계`, process && `${process} 업무`].filter(Boolean).join('의 ')} 리스크가 ${int(left)}개 있습니다`
    : top.n && same > 1 ? `한 칸에 가장 많은 수는 ${int(top.n)}개이고, 그런 칸이 ${int(same)}곳입니다`
    : top.n ? `리스크가 가장 많은 칸은 ${CHAINS[top.r].short} 단계의 ${LIB_PROCESSES[top.c].short} 업무로 ${int(top.n)}개입니다` : '조건에 맞는 리스크가 없습니다';
  return (
    <Sheet className="lb-matrix" title={title} sub={on ? '아래 목록에 그 리스크만 보입니다.' : '세로는 밸류체인 단계, 가로는 업무 프로세스입니다. 칸을 누르면 그 리스크만 남습니다.'}
      actions={on ? <Btn size="sm" onClick={() => patchQuery({ chain: null, process: null, page: null })}>칸 고르기 풀기</Btn> : undefined}>
      <div ref={box}><HeatGrid label="밸류체인별, 업무 프로세스별 리스크 수" rows={CHAINS.map((c) => c.short)} cols={LIB_PROCESSES.map((p) => p.short)} values={values} format="int" onPick={pick} cell={25} /></div>
    </Sheet>
  );
}
