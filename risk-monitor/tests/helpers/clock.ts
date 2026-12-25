/**
 * 걸린 시간(ms)을 잰다. 컴퓨터가 다른 일로 바빠 기다린 시간은 빼려고, 흐른 시간과 이 시험이 쓴 계산 시간 가운데 짧은 쪽을 쓴다.
 * const took = stopwatch(); …; took()
 */
export function stopwatch(): () => number {
  const at = performance.now();
  const used = process.cpuUsage();
  return () => { const u = process.cpuUsage(used); return Math.min(performance.now() - at, (u.user + u.system) / 1000); };
}
