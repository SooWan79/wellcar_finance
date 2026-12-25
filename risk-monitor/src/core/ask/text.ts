// 질문을 읽기 좋게 다듬고, 알아들은 부분을 지워 가며 읽는 도구

/** 알아들은 자리를 채워 두는 글자. 낱말이 이어 붙지 않게 하면서 남은 말을 찾을 수 있다 */
export const EATEN = '\u0001';

const TYPOS: [RegExp, string][] = [
  [/거레처|거래쳐|거래터/g, '거래처'], [/메출|매츌|매줄/g, '매출'], [/메입/g, '매입'], [/지굽|지급엑/g, '지급'], [/베트냄|배트남|벳남/g, '베트남'], [/케미컬/g, '케미칼'], [/법인까드|범인카드/g, '법인카드'],
  [/영업이윤/g, '영업이익'], [/연장 ?근노/g, '연장근로'], [/체와 ?재고/g, '체화 재고'], [/쑤조우|소주(?= ?(법인|공장))|수저우/g, '쑤저우'], [/인도네시야/g, '인도네시아'], [/퇴직금액/g, '퇴직 금액'], [/몇건/g, '몇 건'], [/갯수/g, '개수'],
  [/수이계약|수의계악/g, '수의계약'], [/송쟝/g, '송장'], [/얼마에요/g, '얼마예요'], [/리테일러/g, '리테일'], [/ㅋ+|ㅎ+|ㅠ+/g, ' '],
];
/** 입말을 사전에 있는 말로 바꾼다 */
const SPOKEN: [RegExp, string][] = [
  [/다달이|매달/g, '월별로'], [/해마다/g, '연도별로'], [/(어떻게|얼마나) ?(변(하|했|화|해)|바뀌|달라)[가-힣]*( ?(있|왔)[가-힣]*)?/g, '추이'], [/(?<![가-힣0-9])인당/g, '1인당'], [/총액|총 ?금액/g, '합계 금액'],
  [/(?<![가-힣])(샀|사 ?들였|사들인|사 ?온|구매했)[가-힣]*/g, '매입'], [/(?<![가-힣])(팔았|팔렸)[가-힣]*/g, '매출'], [/(?<![가-힣])썼[가-힣]*/g, '쓴'],
  [/새로 ?(거래)?(를|을)? ?(시작한|튼|생긴|들어온|등록한|맺은) ?(거래처|업체|협력사|곳|데)?(?! ?알림)/g, '신규 거래처'], [/품질 ?클레임/g, '클레임'], [/이력/g, '내역'], [/현금(이|은)? ?(많은|적은|부족한|모자란)/g, '보유 현금이 $2'], [/부족한|모자란/g, '적은'], [/(오래|오랫동안) ?(안|못) ?(팔린|나간|움직인) ?재고/g, '장기 체화 재고'],
  [/(영수증|증빙)(을|이|도)? ?안 ?(붙은|붙인|낸|첨부한|첨부된|올린|올라온)/g, '영수증이 없는'], [/로그인(을|에)? ?(자꾸|계속|여러 ?번|자주) ?실패(하는|한)/g, '로그인 실패가 많은'], [/로그인(을|에)? ?실패(하는|한)/g, '로그인 실패'],
  [/(심야|휴일|주말)(에)? ?사용(?! ?(금)?액|.*알림)/g, '$1 카드 사용'], [/장기 ?연체(된)?(?!.*알림)/g, '90일 넘게 연체된'], [/휴업 ?중대재해(?!.*알림)/g, '휴업재해 중대재해'],
  [/1인당 ?([^ ]+(?: ?원)? ?(?:이상|넘[가-힣]{1,3}|초과한?)) ?접대비/g, '1인당 접대비 $1'],
  [/(자기|본인|스스로|혼자)(가|이|서)? ?[가-힣]{2,4}(고|해서|한 ?걸|한 ?것을) ?(자기|본인|스스로|직접|혼자)?(가|이|서)? ?승인(한|하는)/g, '등록한 사람이 직접 승인한'],
  [/기한(이|을)? ?(지났는데|넘었는데|지나도록)( ?아직)?/g, '기한이 지난'], [/아직 ?(안|못) ?(준|낸|갚은|나간)|(안|못) ?준(?= )/g, '미지급'], [/아직 ?(안|못) ?(받은|들어온)/g, '미수'],
];
const ENGLISH: [RegExp, string][] = [
  [/\b(accounts )?payables?\b/g, '미지급'], [/\b(accounts )?receivables?\b/g, '미수금'], [/\bpayments?\b/g, '지급'], [/\bpurchase orders?\b|\bpos?\b/g, '발주'], [/\bpurchases?\b/g, '매입'], [/\binvoices?\b/g, '송장'], [/\bsales\b|\brevenue\b/g, '매출'],
  [/\boperating (margin)\b/g, '영업이익률'], [/\boperating (profit|income)\b/g, '영업이익'], [/\bcorporate cards?\b|\bcards?\b/g, '법인카드'], [/\balerts?\b/g, '알림'], [/\binventory\b/g, '재고'], [/\breturns?\b/g, '반품'], [/\bdiscounts?\b/g, '할인율'], [/\bovertime\b/g, '연장근로'],
  [/\b(by|per) vendors?\b/g, '거래처별'], [/\b(by|per) customers?\b/g, '고객별'], [/\b(by|per) (entity|company)\b/g, '법인별'], [/\b(by month|monthly|per month)\b/g, '월별'], [/\b(by quarter|quarterly)\b/g, '분기별'], [/\b(by|per) (dept|department)s?\b/g, '부서별'],
  [/\bvendors?\b/g, '거래처'], [/\bcustomers?\b/g, '고객'], [/\blast month\b/g, '지난달'], [/\bthis month\b/g, '이번 달'], [/\blast year\b/g, '작년'], [/\bthis year\b/g, '올해'], [/\blast quarter\b/g, '지난 분기'], [/\btop\b/g, '상위'], [/\bvietnam\b/g, '베트남'], [/\bhow (much|many)\b/g, '얼마'], [/\b(show|me|the|of|in|for|list|total|amount|please|by|per|which|who|with|from|and|all|our|to|what|is|are|were|was)\b/g, ' '],
];

/** 로마자의 성조와 꾸밈 부호를 뗀다. 우리말 글자는 그대로 둔다 */
export const plain = (s: string): string => s.replace(/[\u00c0-\u024f\u1e00-\u1eff]/g, (c) => (c === 'đ' || c === 'Đ' ? 'd' : c.normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
/** 이름을 견줄 때 쓰는 모양: 소문자, 부호와 빈칸 없음, 법인격 표기 없음 */
export const nameKey = (s: string): string => plain(s.normalize('NFC')).toLowerCase().replace(/주식회사|유한회사|\(주\)|㈜|\(유\)|co\.?,? *ltd\.?|\binc\b\.?|\bgmbh\b|\bllc\b|\bltd\b\.?|\bcorp\b\.?/g, '').replace(/[^0-9a-z가-힣]/g, '');

export function normalize(q: string): string {
  let s = plain(q.normalize('NFC')).toLowerCase().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[?!？！"'“”‘’`;()[\]{}]/g, ' ').replace(/[…⋯]/g, ' ').replace(/[–—～〜]/g, '~').replace(/\.(?=\s|$)/g, ' ').replace(/,(?!\d{3})/g, ' ').replace(/(\d),(?=\d{3})/g, '$1').replace(/[·/]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [a, b] of TYPOS) s = s.replace(a, b);
  for (const [a, b] of SPOKEN) s = s.replace(a, b);
  if (/[a-z]{2}/.test(s)) for (const [a, b] of ENGLISH) s = s.replace(a, b);
  return s.replace(/\s+/g, ' ').trim();
}

const PARTICLES = '들|의|은|는|이|가|을|를|에|에서|에서는|에게|한테|께|로|으로|와|과|랑|이랑|하고|만|도|인|이나|나|보다|까지|부터|마다|별|별로|간|당|쪽|측|중|중에|중에서|님|이야|야|이에요|예요|에요|입니다|이죠|죠|인가요|인가|인지|이지|지|인데|였|이었|한|된|했|됐|할|될|하는|되는|하고|되고|해|돼|건|건들|분|상|이며|며|이고|고|및|내|처럼|에도|으론|론|엔|에는|씩|가운데|들은|들이|요|이요|란|이란|이라는|라는|한테서|같은';
const TAIL = new RegExp(`^(?:${PARTICLES}){1,3}(?![가-힣a-z0-9])`);

/** 낱말이 여기서 끝나도 되는지. 뒤에 조사만 있거나 아무것도 없어야 한다 */
export const endsWell = (s: string, at: number): boolean => at >= s.length || !/[가-힣a-z0-9]/.test(s[at]) || (/[a-z0-9]/.test(s[at - 1]) && /[가-힣]/.test(s[at])) || TAIL.test(s.slice(at, at + 12));

/** 뜻 사전의 낱말을 정규식으로. 빈칸은 없어도 되고, 낱말 앞은 비어 있어야 한다 */
export const wordRegex = (word: string): RegExp => new RegExp(`(?<![가-힣a-z0-9])(?:${word.replace(/\[[^\]]*\]|\\s| (?!\?)/g, (m) => (m === ' ' ? ' ?' : m))})`, 'g');

export class Reading {
  s: string;
  constructor(s: string) { this.s = s; }
  /** 알아들은 자리로 표시한다 */
  eat(start: number, end: number): void { this.s = this.s.slice(0, start) + EATEN.repeat(end - start) + this.s.slice(end); }
  /** 맞는 첫 자리를 찾아 지우고 돌려준다 */
  take(re: RegExp): RegExpExecArray | null {
    const m = new RegExp(re.source, re.flags.replace('g', '')).exec(this.s);
    if (m) this.eat(m.index, m.index + m[0].length);
    return m;
  }
  /** 자리를 아예 없앤다. '지급 기한이 60일 넘게 지난'에서 날수를 빼면 '지급 기한이 지난'으로 읽힌다 */
  cut(re: RegExp): RegExpExecArray | null {
    const m = new RegExp(re.source, re.flags.replace('g', '')).exec(this.s);
    if (m) this.s = `${this.s.slice(0, m.index)} ${this.s.slice(m.index + m[0].length)}`.replace(/ {2,}/g, ' ');
    return m;
  }
  has(re: RegExp): boolean { return new RegExp(re.source, re.flags.replace('g', '')).test(this.s); }
}

const FILL = `알려|알려줘|보여|보여줘|보여줄|보여주는|뽑아|뽑아줘|찾아|찾아줘|찾아서|정리|정리해|정리해줘|조회|확인|부탁|부탁해|부탁드려|부탁드립니다|좀|한번|혹시|그냥|바로|빨리|자세히|간단히|간단하게|줘|주세요|주십시오|줄래|줄|드려|해|해줘|해서|하면|하자|하는|한|할|된|되는|되어|돼|됐|됐나|된건|있는|있던|있을|있나|있는지|있어|있는가|있니|있지|있으면|있었|있었나|있었던|없나|없는지|없니|얼마|얼마나|얼마야|얼마지|얼만|얼마였|몇|무엇|무엇인|뭐|뭐야|뭐지|뭔지|뭔가|뭔데|어디|어디야|어디지|어디인|어딘|어느|어떤|어떻게|어때|누구|누구야|누구지|누군|누가|언제|왜|궁금|궁금해|궁금한데|싶어|싶은데|싶다|싶습니다|보고|볼|보는|본|봐|봐줘|볼래|볼까|보자|보니|보기|나와|나온|나오는|나타내|그려|그려줘|나눠|나눠서|나누어|나눈|묶어|묶어서|쪼개|구분|구분해|구분해서|각|각각|각각의|전체|전부|모두|모든|총|총합|합|합계|합산|합쳐|더한|다|내역|내용|목록|리스트|명단|현황|상황|자료|데이터|정보|결과|통계|수치|값|금액|액수|돈|건|건수|개수|횟수|수|것|거|게|건가|건지|곳|분|명|개|가지|정도|기준|기준으로|관련|관련된|관한|대한|대해|대해서|따른|따라|통해|위해|경우|때|동안|동안의|사이|기간|현재|지금|당시|발생|발생한|생긴|일어난|들어온|나간|보낸|받은|쓴|쓰인|쓰는|사용|사용한|사용된|이용한|결제한|결제된|긁은|올라온|올린|올라간|등록된|등록한|처리된|처리한|잡힌|잡은|이루어진|진행된|진행한|맺은|체결한|체결된|한것|거래|거래한|거래가|처리|발생액|규모|수준|비교|비교해|비교해서|비교한|대비|대비해|대비한|순|순서|순서로|순위|순으로|차례|차례로|랭킹|정렬|정렬해|추이|추세|흐름|변화|그래프|그래프로|차트|차트로|표로|표|그리고|또|또는|및|와|과|이|그|저|요|좀더|더|제일|가장|매우|아주|너무|특히|주로|우리|저희|회사|그룹|사내|안|못|않|않은|아니|아닌|말고|빼고|외|이제|이번엔|그럼|그러면|그렇다면|거기서|여기서|거기에|여기에|그중|그중에|그중에서|이중|이중에|이중에서|다시|이걸|그걸|이거|그거|이것|그것|이것을|위|위에서|방금|아까|만|좀만|정확히|대략|약|쯤|가량|별|별로|마다|인|인데|이야|야|이고|이며|라면|이라면|좋아|좋겠어|좋겠|좋을|원해|필요|필요해|필요한|급해|감사|감사합니다|고마워|안녕|안녕하세요|하고|하고싶|도|기록|기록된|사례|케이스|해당|해당하는|속하는|포함|포함한|포함해|포함해서|모아|모아줘|모아서|계산|계산해|계산해줘|집계|집계해|집계해줘|분석|분석해|분석해줘|살펴|살펴봐|보고서|요약|요약해|요약해줘|설명|설명해|설명해줘|요청|최근|최신|요즘|가능|가능해|가능한가|가능하면|드는|든|들어간|걸린|생각|나는|내가|제가|저는|나|내|제|때문|이상한|님|네|예|응|음|아|어|자|월별로도|동향|실적|현|날|날짜|하루|매|아직|것만|해준|중에|가운데|중에서|씩|자꾸|자주|계속|새로|한데|어디야|얼마씩|데|대로|구요|시켜|있잖아|매일|당|인지|건들|순번`;
const VERB_END = /(?:주세요|주십시오|줄래요?|줘봐|줘요?|까요?|나요?|어요?|아요|해요|했어요?|세요|예요|이에요|에요|습니까|입니까|합니다|됩니다|입니다|습니다|래요?|지요?|죠|네요?|거든|거야|거예요|[건은는인]가요?|[는은인]지|니|냐|다|요|라)$/;
const LONG = new Set(FILL.split('|').filter((w) => w.length > 1));
const SHORT = new Set([...FILL.split('|').filter((w) => w.length === 1), ...PARTICLES.split('|'), '서', '며', '면', '고', '게', '는', '던', '었', '았', '겠', '니', '냐', '까', '니다', '습니다', '세요', '어요', '아요', '네', '래', '었던', '했던', '됐던', '일']);
/** 아는 조각만으로 이루어진 말인지. 정규식으로 겹쳐 쓰면 긴 글자에서 끝없이 되짚으므로 차례로 채운다 */
function covered(w: string, needLong: boolean): boolean {
  if (w.length > 40) return false;
  const ok: (0 | 1 | 2)[] = [needLong ? 1 : 2];
  for (let i = 1; i <= w.length; i += 1) {
    ok[i] = 0;
    for (let n = 1; n <= Math.min(8, i); n += 1) {
      const from = ok[i - n];
      if (!from) continue;
      const piece = w.slice(i - n, i);
      if (LONG.has(piece)) { ok[i] = 2; break; }
      if (SHORT.has(piece) && from > ok[i]) ok[i] = from;
    }
  }
  return ok[w.length] === 2;
}

/** 뜻 없이 붙는 말인지. glued는 알아들은 말 바로 뒤에 붙어 있었는지 */
const isFiller = (w: string, glued = false): boolean => covered(w, w.length > 1 && !glued) || (w.length >= 3 && covered(w.replace(VERB_END, ''), !glued));
/** '줄었나요'처럼 움직임을 묻는 말. 이름이 아니라서 찾아볼 필요가 없다 */
export const isVerb = (w: string): boolean => /(?:까요|나요|었어|았어|했어|해요|어요|아요|습니까|습니다|하는지|는지|은지|던가요?|했는데|할까|한지|하죠|했죠)$/.test(w);

/** 알아듣지 못하고 남은 말들. 앞말에 붙은 조사는 뺀다 */
export function leftovers(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(/[가-힣a-z0-9][가-힣a-z0-9.\-]*/g)) {
    let w = m[0];
    const glued = s[(m.index ?? 0) - 1] === EATEN;
    w = w.replace(/^[.\-]+|[.\-]+$/g, '');
    if (!w || isFiller(w, glued)) continue;
    out.push(w);
  }
  return out;
}
/** 이름을 찾아볼 때 뒤에 붙은 조사를 뗀 모양들. 긴 것부터 */
export function stems(w: string): string[] {
  const out = [w];
  for (const p of ['에서는', '에서', '이라는', '라는', '으로', '에게', '한테', '하고', '이랑', '까지', '들의', '의', '은', '는', '이', '가', '을', '를', '에', '로', '와', '과', '랑', '만', '도', '별']) if (w.length > p.length + 1 && w.endsWith(p)) out.push(w.slice(0, -p.length));
  return [...new Set(out)];
}
