import { dirname } from 'path';
import { fileURLToPath } from 'url';

import { FlatCompat } from '@eslint/eslintrc';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import importPlugin from 'eslint-plugin-import';
import unusedImportPlugin from 'eslint-plugin-unused-imports';
import globals from 'globals';

import editionIsolationRule from './eslint/rules/edition-isolation.mjs';
import mobileLayoutRule from './eslint/rules/mobile-layout.mjs';
import tenantDbIsolationRule from './eslint/rules/tenant-db-isolation.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends('next/core-web-vitals', 'next/typescript', 'prettier'),
  {
    ignores: [
      'node_modules',
      '.next',
      '.next-stack',
      'out',
      'public',
      'src/generated',
      'next-env.d.ts',
      'src/drizzle/',
      // Salidas de las pruebas (reportes de Playwright, capturas, estado del stack).
      'test-results',
      'tests/stack/.run',
      'tests/load/results',
    ],
  },
  {
    languageOptions: {
      parser: tsParser,
      sourceType: 'module',
      globals: {
        ...globals.jest,
        ...globals.node,
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
      'unused-imports': unusedImportPlugin,
      import: importPlugin,
      'tenant-isolation': {
        rules: {
          'no-cross-database-query': tenantDbIsolationRule,
        },
      },
      editions: {
        rules: {
          'no-cross-edition-import': editionIsolationRule,
        },
      },
      mobile: {
        rules: {
          'no-overflowing-classes': mobileLayoutRule,
        },
      },
    },
    rules: {
      'tenant-isolation/no-cross-database-query': 'error',
      'mobile/no-overflowing-classes': 'error',
      'editions/no-cross-edition-import': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', args: 'none' },
      ],
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', args: 'none' }],
      '@typescript-eslint/no-require-imports': 'off',

      'unused-imports/no-unused-imports': 'warn',
      'react/function-component-definition': [
        'warn',
        {
          namedComponents: 'function-declaration',
        },
      ],
      'import/no-default-export': 'off',
      'import/no-named-as-default-member': 'off',
      'import/named': 'off',
      'import/namespace': 'off',
      'import/default': 'off',
      'import/no-unresolved': 'off',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../*', './*'],
              message: 'Usage of relative parent imports is not allowed.',
            },
          ],
        },
      ],
      'import/order': [
        'warn',
        {
          groups: [
            'type',
            'builtin',
            'object',
            'external',
            'internal',
            'parent',
            'sibling',
            'index',
          ],
          pathGroups: [
            {
              pattern: '@/*',
              group: 'external',
              position: 'after',
            },
          ],
          'newlines-between': 'always',
        },
      ],
    },
  },
  {
    // Scripts que corren con node pelado: los alias @/ y @tests/ no resuelven.
    files: ['eslint.config.mjs', 'eslint/**/*.mjs', 'tests/eslint/**/*.mjs', 'tests/stack/**/*.mjs'],
    rules: {
      'no-restricted-imports': 'off',
    },
  },
  {
    // El `use` de las fixtures de Playwright no es el hook de React.
    files: ['tests/e2e/**/*.ts'],
    rules: {
      'react-hooks/rules-of-hooks': 'off',
    },
  },
];

export default eslintConfig;
