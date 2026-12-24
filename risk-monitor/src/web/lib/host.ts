// 브라우저가 해 주는 일 중 환경마다 다른 것(파일 저장, 복사)
type Save = (name: string, data: Blob) => Promise<void>;
let save: Save = async (name, data) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
};
export const setSaver = (f: Save): void => { save = f; };
export const saveFile = (name: string, data: Blob | Uint8Array | string, type = 'application/octet-stream'): Promise<void> => save(name, data instanceof Blob ? data : new Blob([data as BlobPart], { type }));

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    // 권한이 없는 틀 안에서는 옛 방식으로 복사한다
    const t = document.createElement('textarea');
    t.value = text;
    t.style.cssText = 'position:fixed;opacity:0';
    document.body.append(t);
    t.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* 복사 불가 */ }
    t.remove();
    return ok;
  }
}
