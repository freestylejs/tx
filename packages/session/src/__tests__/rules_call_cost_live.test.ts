import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

// Session reference F: unused candidates are answered from a query
// compiler of that call alone, so a `rules` call costs what it asks, not what the state was asked before. After a
// whole-catalogue call, one new candidate costs at most twice what it costs before any call. Plain and themed entries.
const EDGES = ['4.0.0', '4.3.5'] as const

const THEME = `import { tx } from '@tailwind-x/core'
export const tokens = tx.defineTokens({ color: { surface: tx.token() }, spacing: { gutter: tx.token() } })
export const appTheme = tx.createTheme(tokens, { color: { surface: '#ffffff' }, spacing: { gutter: '1rem' } }, { defaultMode: 'light' })
`

const PANEL = `import { tx } from '@tailwind-x/core'
import { tokens } from './theme.js'
const panel = tx.style({ backgroundColor: tokens.color.surface, padding: tokens.spacing.gutter, color: 'text-white' })
export const panelClass = tx.className(panel)
`

const CONFIG = `export default {
  entries: {
    plain: { css: './src/plain.css', include: ['./src/plain.ts'], output: './dist/plain.css' },
    themed: { css: './src/themed.css', include: ['./src/themed/*.ts'], output: './dist/themed.css', theme: './src/themed/theme.ts#appTheme' },
  },
}
`

async function open(edge: Edge) {
    const root = edgeProject(edge, {
        'tx.config.ts': CONFIG,
        'src/plain.css': '@import "tailwindcss";\n',
        'src/plain.ts': 'export const classes = "flex p-4 text-gray-900"\n',
        'src/themed.css':
            '@import "tailwindcss";\n@theme {\n  --color-sun: #f5b301;\n}\n',
        'src/themed/theme.ts': THEME,
        'src/themed/panel.ts': PANEL,
    })
    const session = createDevelopmentBuildSession({
        rootDirectory: root,
        config: { kind: 'file', file: 'tx.config.ts' },
    })
    await session.start()
    return session
}

describe.each(EDGES)('the cost of one rules call on Tailwind %s', (edge) => {
    test(
        'one new candidate after a whole-catalogue call costs at most twice one before it, plain and themed',
        { timeout: 300_000 },
        async () => {
            const session = await open(edge)
            try {
                let next = 20
                // One unseen arbitrary value under a variant, as an editor's option query asks.
                const single = async (entry: string): Promise<number> => {
                    const candidate = `md:p-[${next++}px]`
                    const start = performance.now()
                    const answer = await session.candidates(entry, {
                        kinds: ['rules'],
                        candidates: [candidate],
                    })
                    const ms = performance.now() - start
                    assert.match(answer.results.rules[0]?.css ?? '', /padding/u)
                    return ms
                }
                // The fastest of thirty calls: a pause of the machine slows only some of them, a cost kept from an
                // earlier call slows every one.
                const fastest = async (entry: string): Promise<number> => {
                    const times: number[] = []
                    for (let count = 0; count < 30; count++)
                        times.push(await single(entry))
                    return Math.min(...times)
                }
                const failures: string[] = []
                for (const entry of ['plain', 'themed']) {
                    await single(entry)
                    const before = await fastest(entry)
                    const names = (await session.catalogue(entry)).classes
                    assert.ok(names.length > 10_000)
                    await session.candidates(entry, {
                        kinds: ['rules'],
                        candidates: names,
                    })
                    const after = await fastest(entry)
                    process.stdout.write(
                        `rules-call-cost ${JSON.stringify({ edge, entry, classes: names.length, beforeMs: Math.round(before * 10) / 10, afterMs: Math.round(after * 10) / 10 })}\n`
                    )
                    if (after > 2 * before)
                        failures.push(
                            `${entry}: ${after.toFixed(1)} ms after the catalogue call, ${before.toFixed(1)} ms before it`
                        )
                }
                // Both entries are measured before either is judged.
                assert.deepEqual(failures, [])
            } finally {
                await session.dispose()
            }
        }
    )
})
