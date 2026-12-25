/**
 * Live tier: Level 1 through the knowledge store, end to end through `Session` on the Tailwind edges (architecture §7, I2,
 * I3). A stored build reads Level 1's head (its surface) and keeps the Level 1 record in use without reading it;
 * it builds the same CSS and residuals as `--no-cache`. When the host needs Level 1, a corrupt record is deleted,
 * re-derived and rewritten; `read-only` writes nothing; `bypass` touches nothing; one changed byte of the Tailwind
 * package misses.
 */
import assert from 'node:assert/strict'
import fs, { cpSync, rmSync } from 'node:fs'
import path from 'node:path'
import { describe, test } from 'vitest'
import { type Edge, edgePackage, edgeProject } from '@tailwind-x/testkit'
import { type Revision, Session } from '../session.ts'
import { STORE_DIRECTORY, type StoreMode } from '../store/knowledge_store.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const BUTTON = `import { tx } from '@tailwind-x/core'

export const s = tx.create({
    base: { padding: 'p-4', color: 'text-red-500' },
    gap: { gap: 'gap-[13px]' },
})

export const solid = tx.props(s.base, s.gap)
`

function projectOn(edge: Edge): string {
    return edgeProject(edge, {
        'tx.config.ts': `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: ['./src/**/*.ts'],
        output: './dist/app.css',
      },
    },
}
`,
        'src/styles.css': '@import "tailwindcss";\n',
        'src/button.ts': BUTTON,
    })
}

interface Run {
    readonly levelOne: string | number | undefined
    readonly css: string
    readonly residual: string | null
    readonly summary: string
}

async function run(root: string, store: StoreMode): Promise<Run> {
    const session = await Session.start({ root, store, css: 'served' })
    try {
        const revision: Revision = await session.build()
        assert.deepEqual(revision.diagnostics, [])
        await session.commit(revision)
        // A load runs Level 1 alongside the analysis, as one stage.
        const levelOne = revision.stages.find((stage) =>
            /: level 1(?:, analyze)?$/u.test(stage.stage)
        )
        const button = path.join(root, 'src/button.ts')
        return {
            levelOne: levelOne?.notes['level 1'],
            css: session.css(),
            residual: session.transform(button, BUTTON)?.code ?? null,
            summary: JSON.stringify(
                revision.entries.get(session.config.defaultEntry)?.summary
            ),
        }
    } finally {
        await session.dispose()
    }
}

const storeOf = (root: string) => path.join(root, STORE_DIRECTORY)
const recordsOf = (root: string): string[] =>
    fs.existsSync(storeOf(root))
        ? fs
              .readdirSync(storeOf(root))
              .filter((name) => name.startsWith('tx-level-one.'))
        : []
/** The head of the Level 1 record: removed, the next build asks the host for Level 1 through the record. */
const removeHead = (root: string) => {
    for (const name of fs.readdirSync(storeOf(root)))
        if (name.startsWith('tx-level-one-head.'))
            fs.rmSync(path.join(storeOf(root), name))
}
const same = (left: Run, right: Run) => {
    assert.equal(left.css, right.css)
    assert.equal(left.residual, right.residual)
    assert.equal(left.summary, right.summary)
}

for (const edge of EDGES)
    describe(`Level 1 through the knowledge store on Tailwind ${edge}`, () => {
        test('bypass touches nothing; a cold run writes; a stored hit equals --no-cache', async () => {
            const root = projectOn(edge)
            const bypass = await run(root, 'bypass')
            assert.equal(bypass.levelOne, 'none')
            assert.equal(fs.existsSync(storeOf(root)), false)

            const cold = await run(root, 'read-write')
            assert.equal(cold.levelOne, 'none, stored')
            assert.equal(recordsOf(root).length, 1)
            same(cold, bypass)

            const hit = await run(root, 'read-write')
            assert.equal(hit.levelOne, 'head')
            same(hit, bypass)

            const record = path.join(storeOf(root), recordsOf(root)[0]!)
            const used = fs.statSync(record).mtimeMs
            fs.utimesSync(
                record,
                new Date(used - 60_000),
                new Date(used - 60_000)
            )
            const before = fs.statSync(record).mtimeMs
            same(await run(root, 'bypass'), bypass)
            assert.equal(
                fs.statSync(record).mtimeMs,
                before,
                'bypass touches nothing'
            )
            const readOnly = await run(root, 'read-only')
            assert.equal(readOnly.levelOne, 'head')
            same(readOnly, bypass)
            assert.equal(
                fs.statSync(record).mtimeMs,
                before,
                'read-only touches nothing'
            )
            await run(root, 'read-write')
            assert.ok(
                fs.statSync(record).mtimeMs > before,
                'a head hit keeps the Level 1 record in use'
            )
            removeHead(root)
            const throughRecord = await run(root, 'read-write')
            assert.equal(throughRecord.levelOne, 'hit')
            same(throughRecord, bypass)
        }, 240_000)

        test('read-only on an empty store writes nothing', async () => {
            const root = projectOn(edge)
            const readOnly = await run(root, 'read-only')
            assert.equal(readOnly.levelOne, 'none')
            assert.equal(fs.existsSync(storeOf(root)), false)
        }, 120_000)

        test('a truncated or flipped record is deleted, re-derived and rewritten', async () => {
            const root = projectOn(edge)
            const cold = await run(root, 'read-write')
            const record = path.join(storeOf(root), recordsOf(root)[0]!)
            const good = fs.readFileSync(record, 'utf8')
            for (const text of [
                good.slice(0, good.length / 3),
                `${good.slice(0, -10)}${good.at(-10) === '1' ? '2' : '1'}${good.slice(-9)}`,
            ]) {
                fs.writeFileSync(record, text)
                removeHead(root)
                const again = await run(root, 'read-write')
                assert.equal(again.levelOne, 'invalid, stored')
                same(again, cold)
                assert.equal(fs.readFileSync(record, 'utf8'), good)
                assert.equal(recordsOf(root).length, 1)
            }
            fs.writeFileSync(record, good.slice(0, 100))
            removeHead(root)
            const readOnly = await run(root, 'read-only')
            assert.equal(readOnly.levelOne, 'invalid')
            same(readOnly, cold)
            assert.equal(
                fs.readFileSync(record, 'utf8'),
                good.slice(0, 100),
                'read-only deletes nothing'
            )
        }, 300_000)

        test('one changed byte of the Tailwind package misses (I3)', async () => {
            const root = projectOn(edge)
            const tailwind = path.join(root, 'node_modules/tailwindcss')
            rmSync(tailwind, { force: true })
            cpSync(edgePackage(edge, 'tailwindcss'), tailwind, {
                recursive: true,
            })
            await run(root, 'read-write')
            assert.equal((await run(root, 'read-write')).levelOne, 'head')
            fs.appendFileSync(
                path.join(tailwind, 'index.css'),
                '\n/* edited */\n'
            )
            const edited = await run(root, 'read-write')
            assert.equal(edited.levelOne, 'none, stored')
            assert.equal(recordsOf(root).length, 2)
        }, 240_000)
    })
