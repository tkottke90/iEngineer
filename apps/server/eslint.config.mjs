// @ts-check
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import prettierConfig from 'eslint-config-prettier';

// ESLint resolves the nearest config per file, so this replaces the root config for apps/server.
export default defineConfig(
  { ignores: ['dist/**', 'node_modules/**', 'logs/**', '**/*.d.ts'] },

  tseslint.configs.recommended,

  // Prettier owns formatting
  prettierConfig,

  {
    // Explicit, because with the root config also loaded typescript-eslint cannot infer it.
    languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },

  // Chai assertions (`expect(x).to.be.true`) read as unused expressions.
  {
    files: ['**/*.test.ts', 'test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-expressions': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
);
