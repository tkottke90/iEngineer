import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';

// Vitest bundles through Vite, so `dedupe` gives these tests (and @testing-library/preact) this package's Preact 11;
// plain Node would load the Preact 10 the root hoists (npm's pick for @testing-library/preact).
export default defineConfig({
  plugins: [preact()],
  resolve: { dedupe: ['preact'] },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['test/**/*.test.tsx'],
    server: { deps: { inline: ['@testing-library/preact'] } },
  },
});
