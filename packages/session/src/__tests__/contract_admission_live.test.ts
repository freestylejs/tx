import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { isBlocking } from '@tailwind-x/model'
import { edgeProject, linkPackage, type Edge } from '@tailwind-x/testkit'
import { expect, test } from 'vitest'
import { Session } from '../session.ts'
import { packageBin } from './support/package_bin.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const REPO = path.resolve(import.meta.dirname, '../../../..')
const cases = [
    {
        keys: ['backgroundImage'],
        value: "{ backgroundImage: 'bg-linear-45/oklch' }",
        admit: true,
    },
    {
        keys: ['backgroundImage'],
        value: "{ backgroundImage: 'bg-linear-25/srgb' }",
        admit: true,
    },
    {
        keys: ['backgroundImage'],
        value: "{ backgroundImage: 'bg-linear-60/oklch' }",
        admit: true,
    },
    {
        keys: ['backgroundImage'],
        value: "{ backgroundImage: 'bg-linear-60/srgb' }",
        admit: true,
    },
    {
        keys: ['backgroundImage'],
        value: "{ backgroundImage: 'bg-conic-17/oklch' }",
        admit: true,
    },
    {
        keys: ['backgroundImage'],
        value: "{ backgroundImage: '-bg-linear-45/oklch' }",
        admit: true,
    },
    {
        keys: ['backgroundImage'],
        value: "{ backgroundImage: 'bg-linear-45//oklch' }",
        admit: false,
    },
    {
        keys: ['backgroundImage'],
        value: "{ backgroundImage: 'bg-linear-foo/oklch' }",
        admit: false,
    },
    {
        keys: ['backgroundColor'],
        value: "{ backgroundImage: 'bg-linear-45/oklch' }",
        admit: false,
    },
    {
        keys: ['padding', 'margin'],
        value: "{ padding: 'numeric-pad-17/roomy' }",
        admit: true,
    },
    {
        keys: ['padding'],
        value: "{ padding: 'numeric-pad-17/roomy' }",
        admit: false,
    },
    {
        keys: ['padding', 'margin'],
        value: "{ padding: 'numeric-pad-17/unknown' }",
        admit: false,
    },
    {
        keys: ['padding', 'margin'],
        value: "{ padding: 'numeric-pad-1/roomy' }",
        admit: true,
    },
    {
        keys: ['padding', 'inset'],
        value: "{ padding: 'numeric-pad-17/close' }",
        admit: true,
    },
    {
        keys: ['padding', 'margin'],
        value: "{ padding: 'numeric-pad-17/close' }",
        admit: false,
    },
    {
        keys: ['padding', 'inset'],
        value: "{ padding: 'numeric-pad-1/close' }",
        admit: true,
    },
    {
        keys: ['padding', 'margin'],
        value: "{ padding: 'numeric-pad-1/close' }",
        admit: false,
    },
    {
        keys: ['transition'],
        value: "{ transitionDuration: 'duration-200', transitionTimingFunction: 'ease-in' }",
        admit: true,
    },
    {
        keys: ['flex'],
        value: "{ flexGrow: 'grow', flexShrink: 'shrink', flexBasis: 'basis-4' }",
        admit: true,
    },
    { keys: ['width'], value: "{ width: 'size-4' }", admit: false },
    { keys: ['width', 'height'], value: "{ width: 'size-4' }", admit: true },
    { keys: ['width'], value: "{ width: 'w-4' }", admit: true },
    { keys: ['fontSize'], value: "{ fontSize: 'text-sm/6' }", admit: false },
    {
        keys: ['fontSize', 'lineHeight'],
        value: "{ fontSize: 'text-sm/6' }",
        admit: true,
    },
    {
        keys: ['boxShadow'],
        value: "{ boxShadow: 'ring-black/5' }",
        admit: true,
    },
    { keys: ['overflow'], value: "{ overflow: 'truncate' }", admit: false },
    {
        keys: ['overflow', 'textOverflow', 'whiteSpace'],
        value: "{ overflow: 'truncate' }",
        admit: true,
    },
    {
        keys: ['color'],
        value: "{ color: 'placeholder-gray-400' }",
        admit: false,
    },
    { keys: ['boxShadow'], value: "{ boxShadow: 'ring-black' }", admit: true },
    {
        keys: ['color'],
        value: "{ $hover: { color: 'text-black' } }",
        admit: true,
    },
    {
        keys: ['color'],
        value: "{ $placeholder: { color: 'text-black' } }",
        admit: false,
    },
] as const

test.each(EDGES)(
    'generated contracts and compiler admit the same cases on Tailwind %s',
    async (edge) => {
        const files = Object.fromEntries(
            cases.map((example, index) => [
                `src/case-${index}.ts`,
                `import { tx } from '@tailwind-x/core'\nconst policy = tx.defineStyleContract('Case${index}.xstyle', { keys: ${JSON.stringify(example.keys)} })\nexport const value = policy.style(${example.value})\nexport const cls = tx.className(value)\n${example.admit ? `export const plain = tx.style(${example.value})\n` : ''}`,
            ])
        )
        const root = edgeProject(edge, {
            ...files,
            'package.json': JSON.stringify({
                name: 'contract-admission',
                type: 'module',
            }),
            'tx.config.ts':
                "export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n",
            'src/app.css':
                '@import "tailwindcss";\n@theme { --numeric-pad-1: 1px; --numeric-pad-2: 2px; --pad-mode-roomy: 3px; --pad-mode-compact: 1px; --pad-inset-close: 2px; }\n@utility numeric-pad-* { padding: --value(--numeric-pad-*); padding: calc(--value(integer) * 1px); margin: --modifier(--pad-mode-*); inset: --modifier(--pad-inset-*); }\n',
            'tsconfig.json': JSON.stringify({
                compilerOptions: {
                    strict: true,
                    noEmit: true,
                    skipLibCheck: true,
                    target: 'ES2022',
                    module: 'ESNext',
                    moduleResolution: 'Bundler',
                    types: [],
                },
                include: ['src', '.tx/env.d.ts'],
            }),
        })
        linkPackage(root, '@tailwind-x/core', path.join(REPO, 'packages/core'))
        const session = await Session.start({ root, css: 'served' })
        try {
            await session.prepare()
            const revision = await session.build()
            const refused = [
                ...new Set(
                    revision.diagnostics
                        .filter(isBlocking)
                        .map((d) =>
                            path.basename(d.location?.file ?? 'unknown')
                        )
                ),
            ].sort()
            const expected = cases
                .flatMap((example, index) =>
                    example.admit ? [] : [`case-${index}.ts`]
                )
                .sort()
            expect(refused).toEqual(expected)
            const checkers = [
                ['tsc6', '@typescript/typescript6'],
                ['tsc', 'typescript'],
            ] as const
            const results = checkers.map(([binary, name]) => {
                const check = spawnSync(
                    process.execPath,
                    [
                        packageBin(name, binary),
                        '-p',
                        'tsconfig.json',
                        '--pretty',
                        'false',
                    ],
                    { cwd: root, encoding: 'utf8' }
                )
                if (check.error || check.status === null)
                    throw check.error ?? Error('checker did not exit')
                const output = check.stdout + check.stderr
                const diagnostics = [
                    ...new Set(
                        [
                            ...output.matchAll(
                                /(?:src\/)?(case-\d+\.ts)\(\d+,\d+\): error TS\d+/gu
                            ),
                        ].flatMap((match) => (match[1] ? [match[1]] : []))
                    ),
                ].sort()
                return { binary, diagnostics }
            })
            expect(results).toEqual([
                { binary: 'tsc6', diagnostics: expected },
                { binary: 'tsc', diagnostics: expected },
            ])
        } finally {
            await session.dispose()
        }
    },
    240_000
)
