// 받침에 맞춘 조사. 문장에는 ‘은(는)’, ‘을(를)’처럼 적어 두고, 내보내기 직전에 say()로 앞말에 맞는 하나만 남깁니다.

// 마지막 글자의 받침 번호. 0이면 받침 없음, 8이면 ㄹ
const READ = { 0: 21, 1: 8, 3: 16, 6: 1, 7: 8, 8: 8, L: 8, M: 16, N: 4, R: 8 }; // 숫자와 영문자는 읽는 소리로 봅니다
const finalOf = (c) => {
  const code = c.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28;
  return READ[c.toUpperCase()] || 0;
};
const lastOf = (word) => String(word).trim().replace(/[’”'")\]]+$/, '').at(-1) || '';

export const josa = (word, withFinal, without) => (finalOf(lastOf(word) || ' ') ? withFinal : without);

const PAIRS = { '은(는)': ['은', '는'], '을(를)': ['을', '를'], '이(가)': ['이', '가'], '과(와)': ['과', '와'], '이(라)': ['이라', '라'] };
export const say = (text) => String(text ?? '').replace(/([^\s’”'")\]])([’”'")\]]*)(은\(는\)|을\(를\)|이\(가\)|과\(와\)|이\(라\)|\(으\)로)/g, (_, c, close, p) => {
  const f = finalOf(c);
  return c + close + (p === '(으)로' ? (f && f !== 8 ? '으로' : '로') : PAIRS[p][f ? 0 : 1]);
});

// 기록에 남기는 이름. 현업은 같은 직책이 여럿일 수 있어 부서를 붙입니다.
export const signOf = (u) => (u.dept && u.role === 'sme' ? `${u.name}(${u.dept})` : u.name);
