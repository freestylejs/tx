import { oxlintConfig } from '@freestylejs/config/oxlint'
import { defineConfig } from 'oxlint'

/**
 * architecture §5: `model`, `frontend`, `compiler` and `typegen` are pure. They
 * never touch the file system or child processes, and never import Tailwind;
 * only `@tailwind-x/tailwind` runs Tailwind. Tests may read fixtures.
 */
const PURE_SOURCES = ['model', 'frontend', 'compiler', 'typegen'].map(
    (dir) => `packages/${dir}/src/**`
)

export default defineConfig({
    ...oxlintConfig,
    rules: {
        ...oxlintConfig.rules,
        // TX sorts arrays it has just built, in place, on hot paths; shared
        // arrays are readonly in their types, so mutation cannot leak.
        'unicorn/no-array-sort': 'off',
        // The residual ABI's tags (architecture §12).
        'no-underscore-dangle': [
            'warn',
            { allow: ['__txStyle', '__txVariable'] },
        ],
    },
    overrides: [
        ...(oxlintConfig.overrides ?? []),
        {
            files: PURE_SOURCES,
            rules: {
                'no-restricted-imports': [
                    'error',
                    {
                        paths: [
                            'fs',
                            'fs/promises',
                            'node:fs',
                            'node:fs/promises',
                            'child_process',
                            'node:child_process',
                            'tailwindcss',
                        ],
                        patterns: ['tailwindcss/*', '@tailwindcss/*'],
                    },
                ],
            },
        },
        {
            // An app entry imports its stylesheet, and the playground its font packages, for the side effect.
            files: ['examples/*/src/**', 'app/*/src/**'],
            rules: {
                'import/no-unassigned-import': [
                    'warn',
                    { allow: ['**/*.css', '@fontsource-variable/*'] },
                ],
            },
        },
        {
            // Vite's `?worker` suffix makes the module a worker constructor, which a static import check cannot see.
            files: ['app/*/src/monaco.ts'],
            rules: { 'import/default': 'off' },
        },
        {
            files: ['packages/*/src/**/__tests__/**'],
            rules: {
                'no-restricted-imports': 'off',
                // Tests keep small helpers next to the cases that use them.
                'unicorn/consistent-function-scoping': 'off',
                // `assert.*` from node:assert, and `assertX(...)` helpers that assert a whole case.
                'vitest/expect-expect': [
                    'error',
                    {
                        assertFunctionNames: [
                            'expect',
                            'assert',
                            'assert.**',
                            'assert*',
                        ],
                    },
                ],
            },
        },
    ],
})
