import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { onTestFinished, test } from 'vitest'
import { compileSources } from './support/sources.ts'

const base = `import { tx } from '@tailwind-x/core'
export const button = tx.style({ padding: 'p-4' })
export const appearance = tx.defineStyleContract('appearance', { keys: ['padding'] })
export default 'not a style'
`
const other = `import { tx } from '@tailwind-x/core'
export const button = tx.style({ padding: 'p-4' })
`
const facts = {
    'p-4': {
        key: 'padding',
        cells: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
    },
    'pt-2': { key: 'padding', cells: ['paddingTop'] },
} as const

interface Case {
    readonly name: string
    readonly files: Readonly<Record<string, string>>
    readonly exported: boolean
    readonly member?: string
}

const graphs: readonly Case[] = [
    {
        name: 'explicit',
        files: {
            'barrel.mjs': "export { button, appearance } from './base.mjs'",
        },
        exported: true,
    },
    {
        name: 'star',
        files: { 'barrel.mjs': "export * from './base.mjs'" },
        exported: true,
    },
    {
        name: 'multi-hop',
        files: {
            'barrel.mjs': "export * from './hop.mjs'",
            'hop.mjs': "export * from './base.mjs'",
        },
        exported: true,
    },
    {
        name: 'diamond',
        files: {
            'barrel.mjs':
                "export * from './left.mjs'; export * from './right.mjs'",
            'left.mjs': "export { button, appearance } from './base.mjs'",
            'right.mjs': "export * from './base.mjs'",
        },
        exported: true,
    },
    {
        name: 'cyclic diamond',
        files: {
            'barrel.mjs':
                "export * from './hop.mjs'; export * from './base.mjs'",
            'hop.mjs':
                "export * from './barrel.mjs'; export * from './base.mjs'",
        },
        exported: true,
    },
    {
        name: 'explicit precedence',
        files: {
            'barrel.mjs':
                "export * from './base.mjs'; export * from './other.mjs'; export { button } from './base.mjs'",
        },
        exported: true,
    },
    {
        name: 'distinct bindings with equal style',
        files: {
            'barrel.mjs':
                "export * from './base.mjs'; export * from './other.mjs'",
        },
        exported: false,
    },
    {
        name: 'cycle without export',
        files: {
            'barrel.mjs': "export * from './hop.mjs'",
            'hop.mjs': "export * from './barrel.mjs'",
        },
        exported: false,
    },
    {
        name: 'default excluded',
        files: { 'barrel.mjs': "export * from './base.mjs'" },
        exported: false,
        member: 'default',
    },
]

for (const graph of graphs)
    test(`ESM designation agrees with Node for ${graph.name}`, () => {
        const files = { 'base.mjs': base, 'other.mjs': other, ...graph.files }
        // Same export graph; Node does not need the facade to resolve its bindings.
        const native = Object.fromEntries(
            Object.entries(files).map(([file, source]) => [
                file,
                source.replace(
                    "import { tx } from '@tailwind-x/core'",
                    'const tx = { style: (s) => s.padding, defineStyleContract: (n) => n }'
                ),
            ])
        )
        const root = mkdtempSync(path.join(tmpdir(), 'tx-esm-'))
        onTestFinished(() => rmSync(root, { recursive: true, force: true }))
        for (const [file, source] of Object.entries(native))
            writeFileSync(path.join(root, file), source)
        const member = graph.member ?? 'button'
        const uri = pathToFileURL(path.join(root, 'barrel.mjs')).href
        const result = execFileSync(
            process.execPath,
            [
                '--input-type=module',
                '-e',
                `import * as ns from ${JSON.stringify(uri)}; console.log(Object.hasOwn(ns, ${JSON.stringify(member)}))`,
            ],
            { encoding: 'utf8' }
        ).trim()
        assert.equal(result, String(graph.exported))
        const compiled = compileSources(
            {
                ...files,
                'app.mjs': `import { tx } from '@tailwind-x/core'
import * as ns from './barrel.mjs'
export const shown = tx.className(ns[${JSON.stringify(member)}])
`,
            },
            facts
        )
        if (graph.exported) {
            assert.deepEqual(compiled.allCodes, [])
            assert.match(compiled.out('app.mjs'), /shown = "p-4"/u)
            const named = compileSources(
                {
                    ...files,
                    'app.mjs': `import { tx } from '@tailwind-x/core'
import { button, appearance } from './barrel.mjs'
const override = appearance.style({ padding: 'pt-2' })
export const shown = tx.className(button, override)
`,
                },
                facts
            )
            assert.deepEqual(named.allCodes, [])
            assert.match(named.out('app.mjs'), /shown = "pt-2"/u)
        } else {
            assert.ok(
                compiled.program.diagnostics.some(
                    (d) => d.code === 'TX1006' && d.location?.file === 'app.mjs'
                )
            )
        }
    })
