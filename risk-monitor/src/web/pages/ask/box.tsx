// 질문을 적는 칸. 처음에는 크게, 노트를 연 뒤에는 화면 아래에 붙는다.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useSession } from '../../lib/session.tsx';
import { usePhone } from '../../lib/store.ts';
import { Btn, cx } from '../../ui/index.ts';
import { MAX_QUESTION, draftStore, stop } from './note.ts';

/** 데이터 사전에서 고른 이름을 넣을 칸. SQL을 고치는 중이면 SQL 칸이 받는다 */
interface Target { el: HTMLTextAreaElement; sql: boolean; set: (v: string) => void }
let target: Target | null = null;
let box: Target | null = null;
export const aimAt = (t: Target | null): void => { target = t; };
/** 커서 자리에 넣고 칸으로 돌아간다. 질문에는 우리말 이름을, SQL에는 원래 이름을 넣는다 */
export function insertName(label: string, name: string): void {
  const t = target?.el.isConnected ? target : box;
  if (!t) return;
  const { value, selectionStart: a, selectionEnd: b } = t.el;
  const word = t.sql ? name : label;
  const before = value.slice(0, a);
  const put = `${before && !/[\s(.,]$/.test(before) ? ' ' : ''}${word}${/^[\s),.]/.test(value.slice(b)) ? '' : ' '}`;
  t.set(before + put + value.slice(b));
  // 새 글자가 칸에 들어간 뒤에 커서를 옮긴다
  requestAnimationFrame(() => { t.el.focus(); const at = a + put.length; t.el.setSelectionRange(at, at); });
}

/** 금방 끝나는 답에는 멈추기 단추가 번쩍이지 않게 조금 기다렸다가 보인다 */
export function useSlow(on: boolean, ms = 300): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => { if (!on) { setSlow(false); return; } const t = setTimeout(() => setSlow(true), ms); return () => clearTimeout(t); }, [on, ms]);
  return on && slow;
}

export function QuestionBox({ big, running, onAsk, children }: { big?: boolean; running: boolean; onAsk: (q: string) => void; children?: ReactNode }) {
  const { scopeLabel } = useSession();
  const phone = usePhone();
  const text = draftStore.use();
  const slow = useSlow(running);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [text, phone]);
  useEffect(() => {
    const el = ref.current!;
    box = { el, sql: false, set: draftStore.set };
    // 휴대폰에서는 화면을 열자마자 자판이 올라오지 않게 한다
    if (!phone) el.focus({ preventScroll: true });
    return () => { if (box?.el === el) box = null; };
  }, [phone]);
  const ok = !!text.trim() && !running;
  const send = () => { if (!ok) return; onAsk(text); draftStore.set(''); };
  return (
    <form className={cx('ak-box', big && 'ak-big')} onSubmit={(e) => { e.preventDefault(); send(); }}>
      <textarea ref={ref} className="input" rows={big ? 2 : 1} value={text} maxLength={MAX_QUESTION} aria-label="질문" enterKeyHint="send"
        placeholder={big ? '예: 지난달 거래처별 매입 상위 10곳' : phone ? `${scopeLabel}에 이어서 묻기` : '이어서 물어보세요'}
        onFocus={() => aimAt(null)}
        onChange={(e) => draftStore.set(e.target.value)}
        onKeyDown={(e) => {
          // 한글을 조합하는 중의 Enter는 글자를 정하는 키다. 사파리는 조합이 끝난 뒤에 229로 온다
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          send();
        }} />
      {slow ? <Btn icon="stop" onClick={stop}>멈추기</Btn> : <Btn kind="primary" type="submit" icon="send" disabled={!ok}>묻기</Btn>}
      <p className="ak-where"><strong>{scopeLabel}</strong>의 자료에서 찾습니다.{text.length > MAX_QUESTION - 50 && ` ${text.length}/${MAX_QUESTION}자를 적었습니다.`}<span className="only-wide"> Enter로 묻고 Shift+Enter로 줄을 바꿉니다.</span></p>
      {children}
    </form>
  );
}
