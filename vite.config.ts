import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// `SQUELCH_RADIO=anchor:7355 pnpm dev` opens the page being worked on at http://localhost:5174 with the radio of
// another computer (`squelch serve` there): hot reload here, real signals from there.
const radio = process.env.SQUELCH_RADIO;
const toRadio = {
  target: `http://${radio}`,
  // the radio takes commands only from its own page
  configure: (proxy: { on: (e: 'proxyReq', f: (req: { setHeader: (k: string, v: string) => void }) => void) => void }) => proxy.on('proxyReq', (req) => {
    req.setHeader('origin', `http://${radio}`);
    req.setHeader('host', radio!);
  }),
};

export default defineConfig({
  root: 'ui',
  plugins: [svelte({ configFile: false })],
  clearScreen: false,
  server: { port: 5174, strictPort: true, proxy: radio ? { '^/(call|feed|sound|pair|hello|recordings)(/|\\?|$)': toRadio } : undefined },
  // maplines (US states + roads, ~1.6 MB) loads from disk in the app, so web download size does not apply
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 2000 },
  test: { root: '.', include: ['ui/src/**/*.test.ts'] },
});
