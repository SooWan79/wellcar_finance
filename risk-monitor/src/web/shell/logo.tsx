export function Logo({ text = true }: { text?: boolean }) {
  return (
    <span className="logo">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><path d="M4 18.5 16.200 6.300l3.500 3.500L7.500 22 3 23z" fill="var(--logo-blue)" /><path d="m16.200 6.300 3-3c.6-.6 1.500-.6 2.100 0l1.400 1.400c.6.6.6 1.500 0 2.100l-3 3z" fill="var(--logo-red)" /></svg>
      {text && <span>리스크 상시모니터링</span>}
    </span>
  );
}
