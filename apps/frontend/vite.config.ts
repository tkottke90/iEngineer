import { defineConfig, loadEnv } from 'vite';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { authGate } from './vite/auth-gate.ts';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, '');
  const apiTarget = env.API_URL ?? 'http://localhost:3000';

  const { version } = JSON.parse(
    readFileSync(path.join(import.meta.dirname, 'package.json'), 'utf8'),
  ) as { version: string };

  return {
    define: { __APP_VERSION__: JSON.stringify(version) },
    // preset-vite aliases react / react-dom to preact/compat for us
    // Prefresh (HMR) off: its lastSeen map keeps every rendered vnode, ~700 KB/s on a live Spotter until the tab
    // crashes (Docs/Specs/frontend-dev-memory-leak.md). A code change reloads the page instead.
    plugins: [preact({ prefreshEnabled: false }), tailwindcss(), authGate(apiTarget)],
    resolve: {
      alias: { '@': path.resolve(import.meta.dirname, 'src') },
      // The root hoists Preact 10 (the version npm picks for lucide-preact and @preact/signals); they must use this
      // app's Preact 11.
      dedupe: ['preact'],
    },
    server: {
      host: '0.0.0.0',
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true },
        // The session cookie rides the upgrade, so the socket knows who is signed in.
        '/ws': { target: apiTarget, changeOrigin: true, ws: true },
        // Overlays for OBS (and the editor's previews): a copied URL uses the page's origin.
        '/o': { target: apiTarget, changeOrigin: true },
        // The agents' MCP endpoint.
        '/mcp': { target: apiTarget },
      },
    },
    build: { outDir: 'dist', emptyOutDir: true },
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.{ts,tsx}', 'vite/**/*.test.ts'],
      setupFiles: ['src/test-setup.ts'],
      // Bundled through Vite so the dedupe above applies; Node would resolve the root's Preact 10.
      server: { deps: { inline: ['lucide-preact', '@preact/signals', '@preact/signals-core'] } },
    },
  };
});
