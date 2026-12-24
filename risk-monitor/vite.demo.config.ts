import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** 자료 모양이나 계산이 바뀌면 브라우저에 남은 예전 데모 상태를 버리도록 core의 내용으로 판 번호를 만든다 */
function buildId(): string {
  const h = createHash('sha256');
  const dir = join(import.meta.dirname, 'src/core');
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort()) h.update(f.slice(dir.length)).update(readFileSync(f));
  return h.digest('hex').slice(0, 12);
}

export default defineConfig({
  plugins: [react()],
  define: { __BUILD__: JSON.stringify(buildId()) },
  build: {
    outDir: 'dist/demo-build', emptyOutDir: true, target: 'es2022', cssCodeSplit: false, modulePreload: false, assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 6000,
    rolldownOptions: { input: 'demo.html', output: { codeSplitting: false } },
  },
  server: { port: 5174 },
});
