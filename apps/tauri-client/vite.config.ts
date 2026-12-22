import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';

// The Tauri client's frontend dev server. Pinned to 1420 to match
// `devUrl` in src-tauri/tauri.conf.json and to avoid colliding with the
// web app's dev server (Vite default 5173). strictPort fails fast rather
// than silently picking another port that Tauri would then wait on forever.
export default defineConfig({
  clearScreen: false,
  plugins: [preact(), tailwindcss()],
  resolve: {
    // The root hoists Preact 10 (the version npm picks for packages such as @testing-library/preact); they must use
    // this app's Preact 11.
    dedupe: ['preact'],
  },
  server: {
    port: 1420,
    strictPort: true,
  },
});
