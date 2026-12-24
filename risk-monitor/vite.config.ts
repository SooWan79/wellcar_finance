import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** 글꼴 패키지가 함께 넣는 옛 형식(woff)은 뺀다. 요즘 브라우저는 모두 woff2를 읽는다 */
export const woff2Only = (): Plugin => ({
  name: 'woff2-only', enforce: 'pre',
  transform: (code, id) => (/@fontsource.*\.css/.test(id) ? code.replace(/,\s*url\([^)]*\.woff\)\s*format\('woff'\)/g, '') : null),
});

export default defineConfig({
  plugins: [woff2Only(), react()],
  build: { outDir: 'dist/web', emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
  // RM_API로 다른 포트의 서버를 볼 수 있다. 여럿이 동시에 띄울 때는 RM_VITE_CACHE도 나눈다
  cacheDir: process.env.RM_VITE_CACHE ?? 'node_modules/.vite',
  server: { port: 5173, hmr: process.env.RM_NO_HMR ? false : undefined, watch: { ignored: ['**/dist/**', '**/data/**'] }, proxy: { '/api': process.env.RM_API ?? 'http://127.0.0.1:8080' } },
});
