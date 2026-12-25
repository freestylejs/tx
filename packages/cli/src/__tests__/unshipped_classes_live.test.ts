/**
 * TX1908 for both targets of `tx package`, over the real session: an entry's `cssCandidates` and the classes Tailwind
 * takes from its `@source inline()` (Tailwind 4.1+), braces and variants expanded and `not inline()` applied, that no
 * packaged module applies. One warning per entry, also with both targets and for a class listed both ways.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Session } from '@tailwind-x/session'
import { type Edge, edgeProject, type ProjectFiles } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'
import {
    configuredPackage,
    type PackageTargets,
} from './support/package_config.ts'

const TARGETS: readonly PackageTargets[] = [
    { linked: 'dist/linked' },
    { precompiled: 'dist/precompiled' },
    { linked: 'dist/linked', precompiled: 'dist/precompiled' },
]

interface Reported {
    readonly code: string
    readonly message: string
}

function library(
    edge: Edge,
    styles: string,
    cssCandidates: readonly string[],
    files: ProjectFiles = {}
): string {
    return edgeProject(edge, {
        'tx.config.ts': `export default {
    entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], cssCandidates: ${JSON.stringify(cssCandidates)} } },
}\n`,
        'src/styles.css': styles,
        'src/card.ts': `import { tx } from '@tailwind-x/core'\nexport const card = tx.style({ padding: 'p-6', display: 'flex' })\n`,
        'package.json': JSON.stringify({
            name: '@acme/ui',
            version: '1.2.3',
            dependencies: { '@tailwind-x/runtime': '^1.0.0' },
        }),
        ...files,
    })
}

async function warnings(
    root: string,
    targets: PackageTargets
): Promise<string[]> {
    const out: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => out.push(text),
        },
        cwd: root,
        env: {},
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(configuredPackage(root, targets, '--format', 'json'))
    assert.equal(code, 0, out.join(''))
    const report = JSON.parse(out.join('')) as {
        diagnostics: readonly Reported[]
    }
    return report.diagnostics
        .filter((item) => item.code === 'TX1908')
        .map((item) => item.message.split(': ').at(-1) ?? '')
}

for (const edge of ['4.0.0', '4.3.5'] as const)
    describe(
        `TX1908 for cssCandidates on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('every target warns once, naming those no module applies', async () => {
                const root = library(edge, '@import "tailwindcss";\n', [
                    'underline',
                    'flex',
                    'mt-2',
                ])
                for (const targets of TARGETS)
                    assert.deepEqual(
                        await warnings(root, targets),
                        ['mt-2 underline'],
                        JSON.stringify(targets)
                    )
            })

            test('an entry whose modules apply every class warns of none', async () => {
                const root = library(edge, '@import "tailwindcss";\n', ['flex'])
                for (const targets of TARGETS)
                    assert.deepEqual(await warnings(root, targets), [])
            })
        }
    )

for (const edge of ['4.1.10', '4.2.4', '4.3.5'] as const)
    describe(
        `TX1908 for @source inline() on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('every target names the inline classes no module applies; a class listed both ways is named once', async () => {
                const root = library(
                    edge,
                    `@import "tailwindcss";
@import "./safelist.css";
@source inline("underline flex");
@source inline("{hover:,}mt-{1..2}");
@source inline("[&_.italic]:m-[3px] group-hover:p-1.5 nonsense-class");
@source not inline("mt-2");
@layer components { .italic { font-style: italic; } .underline { color: red; } }
`,
                    ['underline', 'not-italic'],
                    { 'src/safelist.css': '@source inline("2xl:block");\n' }
                )
                for (const targets of TARGETS)
                    assert.deepEqual(
                        await warnings(root, targets),
                        [
                            '2xl:block [&_.italic]:m-[3px] group-hover:p-1.5 hover:mt-1 hover:mt-2 mt-1 not-italic underline',
                        ],
                        JSON.stringify(targets)
                    )
                const css = fs.readFileSync(
                    path.join(root, 'dist/app.css'),
                    'utf8'
                )
                assert.match(css, /\.\\32 xl\\:block/u)
            })

            test('an inline class of a prefixed library, and one a module applies', async () => {
                const root = library(
                    edge,
                    '@import "tailwindcss" prefix(tw);\n@source inline("tw:underline tw:flex");\n',
                    [],
                    {
                        'src/card.ts': `import { tx } from '@tailwind-x/core'\nexport const card = tx.style({ padding: 'tw:p-6', display: 'tw:flex' })\n`,
                    }
                )
                assert.deepEqual(await warnings(root, TARGETS[2]!), [
                    'tw:underline',
                ])
            })
        }
    )
