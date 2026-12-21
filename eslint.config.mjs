// @ts-check
import tseslint from 'typescript-eslint';
import prettierConfig from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  // Global ignores — dist, generated, and experimental POC code
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/target/**',
      'pocs/**',
      '.agents/**',
      '.claude/**',
      'scripts/**',
      'Docs/Product/endurance-schedule-mockups/**',
      '**/*.d.ts',
      '**/src/generated/**',
      '**/playwright-report/**',
      '**/test-results/**',
    ],
  },

  // TypeScript-ESLint recommended rules for all .ts / .tsx files
  ...tseslint.configs.recommended,

  // React hooks rules — naming conventions are identical for Preact hooks
  {
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },

  // Disable all ESLint formatting rules — Prettier owns formatting
  prettierConfig,

  // Project-wide rule overrides
  {
    // Explicit, because nested configs (apps/server) leave typescript-eslint unable to infer it.
    languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },

  // Test & eval files: chai assertions (`expect(x).to.be.true`) read as unused
  // expressions, and test doubles use casts/`any` freely.
  {
    files: ['**/*.test.ts', '**/*.eval.ts', '**/test/**/*.ts', '**/tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-expressions': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
);
