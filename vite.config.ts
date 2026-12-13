import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  root: 'ui',
  plugins: [svelte({ configFile: false })],
  clearScreen: false,
  server: { port: 5174, strictPort: true },
  // maplines (US states + roads, ~1.6 MB) loads from disk in the app, so web download size does not apply
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 2000 },
  test: { root: '.', include: ['ui/src/**/*.test.ts'] },
});
