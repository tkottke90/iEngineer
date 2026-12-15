import { defineConfig, loadEnv } from 'vite';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { authGate } from './vite/auth-gate.ts';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, '');
  const apiTarget = env.API_URL ?? 'http://localhost:3000';

  return {
    // preset-vite aliases react / react-dom to preact/compat for us
    plugins: [preact(), tailwindcss(), authGate(apiTarget)],
    resolve: {
      alias: { '@': path.resolve(import.meta.dirname, 'src') },
      // The root has Preact 10 (the hub); hoisted packages such as lucide-preact must use this app's Preact 11.
      dedupe: ['preact'],
    },
    server: {
      host: '0.0.0.0',
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true },
        // The session cookie rides the upgrade, so the socket knows who is signed in.
        '/ws': { target: apiTarget, changeOrigin: true, ws: true },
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
