// 목표를 적고 시작하는 칸. 심층 분석과 대시보드 만들기가 함께 쓴다.
import type { ReactNode } from 'react';
import { useSession } from '../../lib/session.tsx';
import { Area, Btn, Field } from '../../ui/index.ts';
import type { IconName } from '../../ui/index.ts';
import { MAX_GOAL } from './text.tsx';

export function GoalBox({ label, placeholder, value, onChange, action, icon, onStart, hint, rows = 3, children }: { label: string; placeholder: string; value: string; onChange: (v: string) => void; action: string; icon: IconName; onStart: () => void; hint: ReactNode; rows?: number; children?: ReactNode }) {
  const { scopeLabel } = useSession();
  const ok = value.trim().length >= 2;
  return (
    <form className="ag-goal" onSubmit={(e) => { e.preventDefault(); if (ok) onStart(); }}>
      <Field label={label}>
        <Area rows={rows} value={value} maxLength={MAX_GOAL} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && ok) { e.preventDefault(); onStart(); } }} />
      </Field>
      <div className="ag-go">
        <p className="muted small"><strong>{scopeLabel}</strong>의 자료를 봅니다. {hint}</p>
        <Btn kind="primary" type="submit" icon={icon} disabled={!ok}>{action}</Btn>
      </div>
      {children}
    </form>
  );
}
