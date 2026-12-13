import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['server/**/*.js'],
    extends: [
      js.configs.recommended,
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['src/**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'shared/**/*.ts', 'server/**/*.ts'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true }, project: false, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // Server TS compiles to CommonJS (spec #14 Q8/Q19) and pino /
      // ./logger use `export =` types, so `import = require(...)` is
      // the correct interop idiom there. Mirrors the override in the
      // root eslint.config.js; cross-referenced in
      // MIGRATION_WAIVERS.md (Waiver 1 note); revisited at Phase 4.
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
])
