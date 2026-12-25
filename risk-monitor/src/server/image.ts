// 큰 사진 줄이기(서버). 세워 찍은 방향 표시(EXIF)도 이때 화소에 반영된다.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { AppContext } from '../core/context.ts';
import { READ_SIDE } from '../core/docs/files.ts';

export const fitImage: NonNullable<AppContext['fitImage']> = async (data, mime) => {
  const img = await loadImage(Buffer.from(data));
  const k = READ_SIDE / Math.max(img.width, img.height);
  if (k > 0.9) return { mime, data };
  const c = createCanvas(Math.round(img.width * k), Math.round(img.height * k));
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return { mime: 'image/jpeg', data: new Uint8Array(await c.encode('jpeg', 92)) };
};
