/**
 * Live tier: `Session.inspection()` on the Tailwind edges. A style is found by its id with the rows its
 * classes were lowered to; a token by `<group>.<path>`; a Theme Family by its const name in each mode. Unknown names
 * give TX0001 / TX1259 with the nearest name, a bad mode TX1261. A read-only session's inspection writes nothing: the
 * project tree and the store are byte-identical before and after.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

function projectOn(edge: Edge): string {
    return edgeProject(edge, {
        'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
        'src/styles.css': '@import "tailwindcss";\n',
        'src/tokens.ts': `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({
    color: { surface: tx.token(), ink: tx.token() },
})
`,
        'src/theme.ts': `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

export const appTheme = tx.createTheme(tokens, {
    color: { surface: ['#ffffff', '#0b0b0b'], ink: '#123456' },
})
`,
        'src/button.ts': `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

const styles = tx.create({
    root: { padding: 'p-4', backgroundColor: tokens.color.surface, color: 'hover:text-red-500' },
})
export const card = tx.style({ margin: 'mt-2' })
export const button = tx.className(styles.root)
export const cardName = tx.className(card)
`,
    })
}

/** A digest of every file under `dir` (path and bytes), `node_modules` left out except the store. */
function treeDigest(dir: string): string {
    const hash = createHash('sha256')
    const walk = (at: string) => {
        for (const entry of fs
            .readdirSync(at, { withFileTypes: true })
            .sort((a, b) => (a.name < b.name ? -1 : 1))) {
            const full = path.join(at, entry.name)
            const rel = path.relative(dir, full)
            if (
                entry.isDirectory() &&
                rel.startsWith('node_modules') &&
                !'node_modules/.cache/tailwind-x'.startsWith(rel) &&
                !rel.startsWith('node_modules/.cache/tailwind-x')
            )
                continue
            if (entry.isDirectory()) walk(full)
            else if (entry.isFile())
                hash.update(rel).update('\0').update(fs.readFileSync(full))
        }
    }
    walk(dir)
    return hash.digest('hex')
}

const codeOf = (work: () => unknown): string => {
    try {
        work()
    } catch (error) {
        if (error instanceof TxError) return error.message
        throw error
    }
    return 'no error'
}

for (const edge of EDGES)
    describe(`inspection on Tailwind ${edge}`, { timeout: 240_000 }, () => {
        test('styles, tokens and themes by name; nothing written', async () => {
            const root = projectOn(edge)
            // A first build fills the store, so the read-only inspection below finds what it needs there.
            const warm = await Session.start({ root })
            await warm.commit(await warm.build())
            await warm.dispose()
            const before = treeDigest(root)

            const session = await Session.start({ root, store: 'read-only' })
            try {
                const inspection = await session.inspection()
                assert.deepEqual(inspection.styleIds(), [
                    'project:src/button.ts#card',
                    'project:src/button.ts#styles.root',
                ])
                const rootStyle = inspection.style(
                    'project:src/button.ts#styles.root'
                )
                assert.equal(rootStyle.entry, 'app')
                assert.deepEqual(
                    rootStyle.rows.map((row) => [
                        row.path.join(':'),
                        row.key,
                        row.candidate,
                    ]),
                    [
                        ['', 'padding', 'p-4'],
                        ['', 'backgroundColor', 'bg-surface'],
                        ['', 'color', 'hover:text-red-500'],
                    ]
                )
                assert.equal(rootStyle.rows[0]!.source.module, 'src/button.ts')
                assert.equal(rootStyle.rows[0]!.source.range.line, 5)

                assert.match(
                    codeOf(() =>
                        inspection.style('project:src/button.ts#styles.rot')
                    ),
                    /^TX0001: .*/u
                )

                assert.deepEqual(inspection.token('app', 'color.surface'), {
                    entry: 'app',
                    contract: 'src/tokens.ts#tokens',
                    token: 'color.surface',
                    namespace: '--color',
                    name: 'surface',
                    variable: '--color-surface',
                    exposure: 'runtime',
                    themes: [
                        {
                            id: 'src/theme.ts#appTheme',
                            name: 'appTheme',
                            light: '#ffffff',
                            dark: '#0b0b0b',
                        },
                    ],
                })
                assert.match(
                    codeOf(() => inspection.token('app', 'color.surfce')),
                    /^TX1259: /u
                )

                const dark = inspection.theme('app', 'appTheme', 'dark')
                assert.equal(dark.root, true)
                assert.deepEqual(dark.assignments, {
                    'color.ink': '#123456',
                    'color.surface': '#0b0b0b',
                })
                assert.deepEqual(
                    inspection.theme('app', 'appTheme', 'light').assignments,
                    { 'color.ink': '#123456', 'color.surface': '#ffffff' }
                )
                assert.notEqual(
                    inspection.theme('app', 'appTheme', 'system')
                        .systemStrategy,
                    null
                )
                assert.match(
                    codeOf(() => inspection.theme('app', 'appTheme', 'dim')),
                    /^TX1261: /u
                )
                assert.match(
                    codeOf(() => inspection.theme('app', 'appThem', 'dark')),
                    /^TX1259: .*/u
                )
            } finally {
                await session.dispose()
            }
            assert.equal(treeDigest(root), before)
        })
    })
