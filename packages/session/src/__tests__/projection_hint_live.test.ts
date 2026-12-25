/**
 * Live tier: the projection hint (architecture §7, §3.2). A fresh process loads a token-using entry's state with the
 * projection the entry had last, read from the store, so a stored build loads the state once. The theme pass still
 * decides: a hint whose values moved sends the new values, one whose Tailwind half moved reloads, and each equals
 * one-shot (I1). The hint is written only when it changed; a read-only store writes none, a bypassed one reads none.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { type Revision, Session, type SessionOptions } from '../session.ts'
import { STORE_DIRECTORY } from '../store/knowledge_store.ts'
import {
    diagnosticsOf,
    EDGES,
    generatedTypes,
    oneShot,
    type Outputs,
} from './theme_harness.ts'

const TOKENS = (
    names: readonly string[]
) => `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({ color: { ${names.map((name) => `${name}: tx.token()`).join(', ')} } })
`
const THEME = (
    canvas: string,
    extra = ''
) => `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

export const appTheme = tx.createTheme(tokens, { color: { canvas: ['${canvas}', '#101010'], ink: '#123456'${extra} } })
`
const CARD = `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

const card = tx.style({ backgroundColor: tokens.color.canvas, color: tokens.color.ink, padding: 'p-4' })
export const tokenCard = tx.className(card)
`
const MODULES = ['src/tokens.ts', 'src/theme.ts', 'src/card.ts']

const loads = (revision: Revision): number =>
    revision.stages.filter((stage) => stage.stage.endsWith(': load state'))
        .length

const ran = (revision: Revision, suffix: string): boolean =>
    revision.stages.some((stage) => stage.stage.endsWith(suffix))

/** The project's hint records in the store, by file name and text. */
function hints(root: string): Map<string, string> {
    const directory = path.join(root, STORE_DIRECTORY)
    if (!fs.existsSync(directory)) return new Map()
    return new Map(
        fs
            .readdirSync(directory)
            .filter((name) => name.startsWith('tx-projection-hint.'))
            .sort()
            .map((name) => [
                name,
                fs.readFileSync(path.join(directory, name), 'utf8'),
            ])
    )
}

/** A fresh session's build of the project as it is now, committed: its revision and outputs. */
async function build(
    root: string,
    store: SessionOptions['store'] = 'read-write'
): Promise<{ revision: Revision; outputs: Outputs }> {
    const session = await Session.start({ root, store })
    try {
        const revision = await session.build()
        await session.commit(revision)
        await session.renderTypes()
        const outputs: Outputs = {
            diagnostics: diagnosticsOf(revision.diagnostics),
            css: Object.fromEntries(
                [...revision.entries.keys()].map((id) => [id, session.css(id)])
            ),
            residuals: MODULES.map((file) => {
                const absolute = path.join(root, file)
                return session.transform(
                    absolute,
                    fs.readFileSync(absolute, 'utf8')
                )?.code
            }),
            types: generatedTypes(root),
        }
        return { revision, outputs }
    } finally {
        await session.dispose()
    }
}

async function assertOneShot(
    root: string,
    outputs: Outputs,
    label: string
): Promise<void> {
    const expected = await oneShot(
        root,
        MODULES.map((file) => path.join(root, file))
    )
    assert.deepEqual(outputs, expected, label)
}

for (const edge of EDGES)
    describe(`the projection hint on Tailwind ${edge}`, () => {
        test('a stored build loads once; a stale hint sends values or reloads, and equals one-shot', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
                'src/app.css': '@import "tailwindcss";\n',
                'src/tokens.ts': TOKENS(['canvas', 'ink']),
                'src/theme.ts': THEME('#fafafa'),
                'src/card.ts': CARD,
            })
            const write = (file: string, text: string) =>
                fs.writeFileSync(path.join(root, file), text)

            const cold = await build(root)
            assert.equal(
                loads(cold.revision),
                2,
                'a cold start loads, then reloads with the projection'
            )
            const written = hints(root)
            assert.equal(written.size, 1, 'the hint is stored')

            const stored = await build(root)
            assert.equal(
                loads(stored.revision),
                1,
                'a stored build loads the state once'
            )
            assert.ok(!ran(stored.revision, ': theme values'))
            assert.deepEqual(
                hints(root),
                written,
                'an unchanged hint is not written again'
            )
            assert.deepEqual(stored.outputs, cold.outputs)
            await assertOneShot(root, stored.outputs, 'stored')

            // Values moved: the hint's Tailwind half holds, so the new values are sent and the state loads once.
            write('src/theme.ts', THEME('#eeeeee'))
            const values = await build(root)
            assert.equal(loads(values.revision), 1)
            assert.ok(ran(values.revision, ': theme values'))
            await assertOneShot(root, values.outputs, 'values moved')
            assert.notDeepEqual(
                hints(root),
                written,
                'the new values are the hint'
            )
            const settled = await build(root)
            assert.ok(
                !ran(settled.revision, ': theme values'),
                'the next start uses them'
            )

            // A token added: the Tailwind half moved, so the state reloads with the projection the theme pass made.
            write('src/tokens.ts', TOKENS(['canvas', 'ink', 'line']))
            write('src/theme.ts', THEME('#eeeeee', ", line: '#abcdef'"))
            const reloaded = await build(root)
            assert.equal(loads(reloaded.revision), 2)
            await assertOneShot(root, reloaded.outputs, 'Tailwind half moved')

            // A read-only store reads the hint and writes none; a bypassed one reads none.
            write('src/theme.ts', THEME('#dddddd', ", line: '#abcdef'"))
            const before = hints(root)
            const readOnly = await build(root, 'read-only')
            assert.equal(loads(readOnly.revision), 1)
            assert.deepEqual(hints(root), before)
            await assertOneShot(root, readOnly.outputs, 'read-only')
            const bypass = await build(root, 'bypass')
            assert.equal(loads(bypass.revision), 2)
            assert.deepEqual(bypass.outputs, readOnly.outputs)
        }, 300_000)
    })
