const js = require('@eslint/js');
const globals = require('globals');
const reactHooks = require('eslint-plugin-react-hooks');
const reactRefreshModule = require('eslint-plugin-react-refresh');
// CJS namespace interop: the plugin object with `rules` lives on `.default`.
const reactRefresh = reactRefreshModule.default || reactRefreshModule;
const tseslint = require('typescript-eslint');

// `typescript-eslint`'s recommended preset is a flat-config array whose
// rule-bearing entries carry no `files` of their own, so merging their
// rules per block below (instead of spreading the array) keeps each
// block's application explicit. The merge order matches the preset:
// eslint-recommended (e.g. `no-undef` off for TS) under recommended.
const tsRecommendedRules = Object.assign(
  {},
  ...tseslint.configs.recommended.filter((entry) => entry.rules).map((entry) => entry.rules)
);

const tsLanguageOptions = (globalsSet) => ({
  parser: tseslint.parser,
  ecmaVersion: 'latest',
  sourceType: 'module',
  globals: globalsSet,
  parserOptions: {
    ecmaFeatures: { jsx: true },
    project: false,
    tsconfigRootDir: __dirname
  }
});

const tsBlockRules = {
  ...js.configs.recommended.rules,
  ...tsRecommendedRules,
  // Core rule false-positives on TS type-level parameters (e.g.
  // interface function signatures); the TS rule above stays on.
  'no-unused-vars': 'off'
};

const jsBlock = (files, sourceType, globalsSet) => ({
  files,
  languageOptions: {
    ecmaVersion: 'latest',
    sourceType,
    globals: globalsSet
  },
  rules: { ...js.configs.recommended.rules }
});

module.exports = [
  {
    ignores: [
      '**/node_modules/**',
      // Frontend build output and the compiled server artifact
      // (Q8: tsc -> app/server-dist/**); sources are the .ts files
      // under app/src, app/server, app/shared and tests.
      '**/dist/**',
      '**/server-dist/**',
      'app/server/data/geoip/**'
    ]
  },
  // Tooling/scripts JS at the repo root and under scripts/ (CommonJS:
  // the root package.json is `"type": "commonjs"`).
  jsBlock(['*.js', 'scripts/**/*.js'], 'commonjs', { ...globals.node }),
  // Vite config (ESM: app/package.json is `"type": "module"`).
  jsBlock(['app/vite.config.js'], 'module', { ...globals.node }),
  // Plain-JS characterization tests.
  jsBlock(['tests/**/*.js'], 'module', { ...globals.node, ...globals.browser }),
  // Server TS (compiles to CommonJS, Q8/Q19): no-require-imports
  // stays off here only -- see the Q19 amendment recorded on spec
  // #14 and MIGRATION_WAIVERS.md (closed Waiver 1).
  {
    files: ['app/server/**/*.ts'],
    plugins: { '@typescript-eslint': tseslint.plugin },
    languageOptions: tsLanguageOptions({ ...globals.node }),
    rules: {
      ...tsBlockRules,
      '@typescript-eslint/no-require-imports': 'off'
    }
  },
  // Frontend TS/TSX.
  {
    files: ['app/src/**/*.{ts,tsx}'],
    plugins: {
      '@typescript-eslint': tseslint.plugin,
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh
    },
    languageOptions: tsLanguageOptions({ ...globals.browser }),
    rules: {
      ...tsBlockRules,
      ...reactHooks.configs.flat.recommended.rules,
      'react-refresh/only-export-components': [
        'error',
        { allowConstantExport: true }
      ]
    }
  },
  // Shared contracts consumed by both the frontend and server.
  {
    files: ['app/shared/**/*.ts'],
    plugins: { '@typescript-eslint': tseslint.plugin },
    languageOptions: tsLanguageOptions({ ...globals.node, ...globals.browser }),
    rules: { ...tsBlockRules }
  },
  // TypeScript tests.
  {
    files: ['tests/**/*.{ts,tsx}'],
    plugins: {
      '@typescript-eslint': tseslint.plugin,
      'react-hooks': reactHooks
    },
    languageOptions: tsLanguageOptions({ ...globals.node, ...globals.browser }),
    rules: {
      ...tsBlockRules,
      ...reactHooks.configs.flat.recommended.rules
    }
  }
];
