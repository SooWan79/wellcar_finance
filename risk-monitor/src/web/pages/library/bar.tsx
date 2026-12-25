// 고른 리스크를 한꺼번에 담는 아래 고정 줄
import { useEffect, useState } from 'react';
import type { LibraryRisk } from '../../../core/types.ts';
import { int } from '../../../core/format.ts';
import { useSession } from '../../lib/session.tsx';
import { Btn, Select } from '../../ui/index.ts';
import { useAdd, useTargets } from './add.ts';
import type { Places } from './places.ts';

export function PickBar({ all, places, picked, setPicked, to }: { all: LibraryRisk[]; places: Places | undefined; picked: Set<string>; setPicked: (s: Set<string>) => void; to: string }) {
  const { nameOf } = useSession();
  const targets = useTargets();
  const [code, setCode] = useState(to);
  useEffect(() => { if (to) setCode(to); }, [to]);
  const [add, busy] = useAdd();
  const ids = all.filter((r) => picked.has(r.id)).map((r) => r.id);
  const fresh = ids.filter((id) => !code || !places?.get(id)?.on.includes(code));
  const had = ids.length - fresh.length;
  return (
    <div className="lb-bar" role="region" aria-label="고른 리스크 담기">
      <p><strong>{int(ids.length)}개를 골랐습니다.</strong>{had > 0 && <span>{had === ids.length ? `모두 ${nameOf(code)}에 이미 담겨 있습니다.` : `${int(had)}개는 ${nameOf(code)}에 이미 담겨 있습니다.`}</span>}</p>
      <Btn kind="quiet" size="sm" onClick={() => setPicked(new Set())}>고르기 풀기</Btn>
      {targets.length > 1 && <Select aria-label="담을 회사" value={code} onPick={setCode} options={[{ value: '', label: '담을 회사를 고르세요' }, ...targets]} />}
      <Btn kind="primary" busy={busy} disabled={!code || !fresh.length} onClick={async () => { if (await add(code, fresh)) setPicked(new Set()); }}>{code && fresh.length ? `${nameOf(code)} Pool에 ${int(fresh.length)}개 담기` : '회사 Pool에 담기'}</Btn>
    </div>
  );
}
