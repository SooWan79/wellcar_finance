// 비밀번호 규칙. 처음 설정, 본인이 바꿀 때, 관리자가 정할 때 모두 이 규칙을 쓴다.
export const PASSWORD_MIN = 10;

const COMMON = ['password', 'passw0rd', 'qwerty', 'admin', 'administrator', 'welcome', 'letmein', 'iloveyou', 'changeme', 'master', 'root', 'guest', 'user', 'login', 'test', 'demo', 'abc', 'a', 'riskmonitor', '비밀번호', '관리자'];
const ROWS = ['01234567890', '09876543210', 'abcdefghijklmnopqrstuvwxyz', 'zyxwvutsrqponmlkjihgfedcba', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1q2w3e4r5t6y7u8i9o0p', 'qwer1234', 'asdf1234'];

/** 받을 수 없는 비밀번호면 그 까닭 */
export function weakPassword(p: string, login = ''): string | null {
  if (p.length < PASSWORD_MIN) return `비밀번호는 ${PASSWORD_MIN}자 이상으로 정해 주세요.`;
  if (p.length > 200) return '비밀번호는 200자 안으로 정해 주세요.';
  const s = p.toLowerCase();
  if (login && s.includes(login.toLowerCase())) return '비밀번호에 아이디를 넣지 말아 주세요.';
  // 흔한 낱말 앞뒤에 숫자나 기호만 붙인 것도 금세 알아맞힌다
  const core = s.replace(/^[^a-z가-힣]+|[^a-z가-힣]+$/g, '');
  if (new Set(s).size < 4 || COMMON.includes(core) || ROWS.some((r) => r.includes(s)) || /^(.{1,4})\1+$/.test(s) || /^[\d\s.\-/]+$/.test(s)) return '알아맞히기 쉬운 비밀번호입니다. 숫자만 쓰거나 이어진 글자, 흔한 낱말을 쓰지 말고 다시 정해 주세요.';
  return null;
}
