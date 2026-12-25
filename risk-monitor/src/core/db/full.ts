// 저장 공간이 차서 쓰지 못한 오류인지 가린다. SQLite의 13번(SQLITE_FULL)과 운영체제의 ENOSPC를 본다
export function diskFull(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const { errcode, code } = e as Error & { errcode?: number; code?: string };
  return code === 'ENOSPC' || (errcode != null && (errcode & 255) === 13) || /database or disk is full/.test(e.message);
}
export const DISK_FULL = '서버의 저장 공간이 찼습니다. 관리자에게 알려 주세요.';
