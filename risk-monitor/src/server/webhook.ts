// 새 알림을 사내 메신저의 웹훅으로 보낸다. 실패하면 관리자가 읽고 고칠 수 있는 말로 까닭을 돌려준다.

/** 주소 뒷부분은 누구나 글을 올릴 수 있는 열쇠라 오류에 적지 않는다 */
export async function postWebhook(url: string, payload: unknown, timeoutMs = 5000): Promise<void> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs), redirect: 'error' }).catch((e: unknown) => {
    const { name, cause } = e as { name?: string; cause?: { message?: string } };
    throw new Error(name === 'TimeoutError' ? `받는 쪽이 ${timeoutMs / 1000}초 안에 답하지 않았습니다.` : cause?.message === 'unexpected redirect' ? '받는 쪽이 다른 주소로 넘기고 있습니다.' : '받는 쪽에 연결하지 못했습니다.');
  });
  if (!r.ok) throw new Error(`받는 쪽이 받아들이지 않았습니다(응답 코드 ${r.status}).`);
}
