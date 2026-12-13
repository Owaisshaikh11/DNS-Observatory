const js = require('@eslint/js');
const globals = require('globals');
const reactHooks = require('eslint-plugin-react-hooks');
const reactRefreshModule = require('eslint-plugin-react-refresh');
// CJS namespace interop: the plugin object with `rules` lives on `.default`.
const reactRefresh = reactRefreshModule.default || reactRefreshModule;
const tseslint = require('typescript-eslint');

module.exports = [
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'app/server/data/geoip/**',
      // Phase 1 interim tsc emit-in-place output (Phase 4 moves this
      // to app/server-dist/** per Q8); sources are the .ts files.
      'app/server/lib/types.js',
      'app/server/lib/dns-writer.js',
      'app/server/lib/dns-parser.js',
      'app/server/lib/dns-cache.js',
      'app/server/geoip-service.js',
      'app/server/logger.js',
      'app/server/root-hints.js',
      'app/server/dns-iterative.js',
      'app/shared/contracts.js'
    ]
  },
  // Node backend files (app server)
  {
    files: ['app/server/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
        ...globals.jest,
      }
    },
    rules: {
      ...js.configs.recommended.rules
    }
  },
  // React frontend files
  {
    files: ['app/src/**/*.{js,jsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh
    },
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser
      },
      parserOptions: {
        ecmaFeatures: {
          jsx: true
        }
      }
    },
    rules: {
      ...js.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true }
      ]
    }
  },
  // TypeScript files (converted app code, shared contracts, TS tests)
  {
    files: ['app/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}'],
    plugins: {
      '@typescript-eslint': tseslint.plugin,
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh
    },
    languageOptions: {
      parser: tseslint.parser,
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node
      },
      parserOptions: {
        ecmaFeatures: {
          jsx: true
        },
        project: false,
        tsconfigRootDir: __dirname
      }
    },
    rules: {
      ...js.configs.recommended.rules,
      ...tseslint.configs.recommended.rules,
      // Core rule false-positives on TS type-level parameters (e.g.
      // interface function signatures); the TS rule above stays on.
      'no-unused-vars': 'off',
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true }
      ],
      // Server TS compiles to CommonJS (spec #14 Q8/Q19) and pino /
      // ./logger use `export =` types, so `import = require(...)` is
      // the correct interop idiom there. Cross-referenced in
      // MIGRATION_WAIVERS.md (Waiver 1 note); revisited at Phase 4.
      '@typescript-eslint/no-require-imports': 'off'
    }
  },
  // Vitest characterization tests (plain JS)
  {
    files: ['tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node
      }
    },
    rules: {
      ...js.configs.recommended.rules
    }
  }
];
