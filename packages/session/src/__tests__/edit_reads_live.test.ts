/**
 * Live tier: a text or class edit reads only what changed (architecture §8, the edit row), and every edit kind still equals
 * one-shot (I1): text, class, add, unlink, rename, an `@source` change and a file `@source` adds, a `@config` change.
 * Events are not trusted alone: a change a host never reported is read again by its stamp, a deletion it never
 * reported lists again, and `session.build()` reads every file. Each step compares the committed revision of the
 * `apply` (CSS, residuals, types, diagnostics) with a fresh session's.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import type { FileChange } from '../pipeline/run_ledger.ts'
import { type Revision, Session } from '../session.ts'
import {
    diagnosticsOf,
    EDGES,
    generatedTypes,
    oneShot,
    type Outputs,
} from './theme_harness.ts'

const BUTTON = `import { tx } from '@tailwind-x/core'

export const s = tx.create({ base: { padding: 'p-4', color: 'text-red-500' } })
export const box = tx.className(s.base)
`

const USE = `import { tx } from '@tailwind-x/core'
import { s } from './button.js'

export const wide = tx.className(s.base)
`

const CONFIG = (brand: string) =>
    `export default { theme: { extend: { colors: { brand: '${brand}' } } } }\n`

const STYLES = '@import "tailwindcss";\n@config "../tailwind.config.mjs";\n'

function projectOn(edge: (typeof EDGES)[number]): string {
    return edgeProject(edge, {
        'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
        'tailwind.config.mjs': CONFIG('#123456'),
        'src/styles.css': STYLES,
        'src/button.ts': BUTTON,
        'src/use.ts': USE,
        'src/raw.ts': "export const raw = 'flex bg-brand'\n",
        'more/page.html': '<div class="italic"></div>\n',
    })
}

/** The project's module files on disk now, absolute and sorted. */
const modulesOf = (root: string): string[] =>
    fs
        .readdirSync(path.join(root, 'src'))
        .filter((name) => name.endsWith('.ts'))
        .map((name) => path.join(root, 'src', name))
        .sort()

/** The notes of the stage whose name ends in `suffix`, or `undefined` when it did not run. */
const notesOf = (revision: Revision, suffix: string) =>
    revision.stages.find((stage) => stage.stage.endsWith(suffix))?.notes

class Edits {
    readonly root: string
    readonly session: Session

    constructor(root: string, session: Session) {
        this.root = root
        this.session = session
    }

    at(file: string): string {
        return path.join(this.root, file)
    }

    /** Writes or deletes (`null`) files without telling the session: a host that missed the events. */
    silently(files: Readonly<Record<string, string | null>>): void {
        for (const [file, text] of Object.entries(files))
            if (text === null) fs.rmSync(this.at(file))
            else {
                fs.mkdirSync(path.dirname(this.at(file)), { recursive: true })
                fs.writeFileSync(this.at(file), text)
            }
    }

    /** Writes or deletes files, then applies `events` (each `[file, kind]`); the revision is committed. */
    apply(
        files: Readonly<Record<string, string | null>>,
        events: readonly (readonly [string, FileChange['kind']])[]
    ) {
        this.silently(files)
        return this.session.apply(
            events.map(([file, kind]) => ({ file: this.at(file), kind }))
        )
    }

    /** The committed revision's outputs equal a fresh session's for the project as it is now. */
    async same(revision: Revision, label: string): Promise<void> {
        const modules = modulesOf(this.root)
        await this.session.renderTypes()
        const incremental: Outputs = {
            diagnostics: diagnosticsOf(revision.diagnostics),
            css: Object.fromEntries(
                [...revision.entries.keys()].map((id) => [
                    id,
                    this.session.css(id),
                ])
            ),
            residuals: modules.map(
                (file) =>
                    this.session.transform(file, fs.readFileSync(file, 'utf8'))
                        ?.code
            ),
            types: generatedTypes(this.root),
        }
        const expected = await oneShot(this.root, modules)
        assert.deepEqual(
            incremental.diagnostics,
            expected.diagnostics,
            `${label}: diagnostics`
        )
        assert.deepEqual(incremental.css, expected.css, `${label}: css`)
        assert.deepEqual(
            incremental.residuals,
            expected.residuals,
            `${label}: residuals`
        )
        assert.deepEqual(incremental.types, expected.types, `${label}: types`)
    }
}

for (const edge of EDGES)
    describe(`edits read what changed on Tailwind ${edge}`, () => {
        test('every edit kind equals one-shot; kept texts are checked, never trusted to events alone', async () => {
            const root = projectOn(edge)
            const session = await Session.start({ root, css: 'served' })
            const edits = new Edits(root, session)
            try {
                await session.commit(await session.build())

                const text = await edits.apply(
                    {
                        'src/button.ts': `${BUTTON}export const label = 'Save'\n`,
                    },
                    [['src/button.ts', 'change']]
                )
                assert.equal(
                    notesOf(text, 'load state'),
                    undefined,
                    'a text edit loads nothing'
                )
                assert.equal(
                    notesOf(text, ': analyze')?.read,
                    1,
                    'a text edit reads the edited file alone'
                )
                await edits.same(text, 'text')

                const swapped = BUTTON.replace('text-red-500', 'text-green-600')
                const klass = await edits.apply({ 'src/button.ts': swapped }, [
                    ['src/button.ts', 'change'],
                ])
                assert.equal(notesOf(klass, ': analyze')?.read, 1)
                assert.match(session.css(), /text-green-600/u)
                await edits.same(klass, 'class')

                const added = await edits.apply(
                    { 'src/extra.ts': "export const extra = 'underline'\n" },
                    [['src/extra.ts', 'add']]
                )
                assert.match(session.css(), /\.underline/u)
                await edits.same(added, 'add')

                const renamed = await edits.apply(
                    {
                        'src/raw.ts': null,
                        'src/moved.ts': "export const raw = 'flex bg-brand'\n",
                    },
                    [
                        ['src/raw.ts', 'unlink'],
                        ['src/moved.ts', 'add'],
                    ]
                )
                await edits.same(renamed, 'rename')

                const unlinked = await edits.apply({ 'src/extra.ts': null }, [
                    ['src/extra.ts', 'unlink'],
                ])
                assert.doesNotMatch(session.css(), /\.underline/u)
                await edits.same(unlinked, 'unlink')

                const sourced = await edits.apply(
                    { 'src/styles.css': `${STYLES}@source "../more";\n` },
                    [['src/styles.css', 'change']]
                )
                assert.match(session.css(), /\.italic/u)
                await edits.same(sourced, '@source added')

                const more = await edits.apply(
                    { 'more/card.html': '<p class="tracking-wide"></p>\n' },
                    [['more/card.html', 'add']]
                )
                assert.match(session.css(), /\.tracking-wide/u)
                await edits.same(more, 'a file @source adds')

                const configured = await edits.apply(
                    { 'tailwind.config.mjs': CONFIG('#654321') },
                    [['tailwind.config.mjs', 'change']]
                )
                assert.ok(
                    notesOf(configured, 'load state'),
                    'a config edit reloads the state'
                )
                assert.match(session.css(), /#654321/u)
                await edits.same(configured, '@config edited')

                // A change no event reported is read again by its stamp (another size: file clocks are coarse).
                edits.silently({
                    'src/use.ts': `${USE}export const also = 1\n`,
                })
                const missed = await edits.apply({ 'src/button.ts': BUTTON }, [
                    ['src/button.ts', 'change'],
                ])
                assert.equal(notesOf(missed, ': analyze')?.read, 2)
                await edits.same(missed, 'a missed change')

                // A deletion no event reported: the kept listing names a file that is gone, so it lists again.
                edits.silently({ 'src/moved.ts': null })
                const gone = await edits.apply({ 'src/button.ts': swapped }, [
                    ['src/button.ts', 'change'],
                ])
                await edits.same(gone, 'a missed unlink')

                // A full run reads every file.
                edits.silently({ 'src/use.ts': USE })
                const full = await session.build()
                assert.equal(
                    notesOf(full, ': analyze')?.read,
                    modulesOf(root).length
                )
                await session.commit(full)
                await edits.same(full, 'session.build()')
            } finally {
                await session.dispose()
            }
        }, 300_000)
    })

describe.each(EDGES)(
    'full runs after ledger skips on %s',
    { timeout: 180_000 },
    (edge) => {
        test('a full build relists an entry skipped by the previous apply', async () => {
            const source = (entry: string, label: number) =>
                `import { tx } from '@tailwind-x/core/entries/${entry}'\nexport const s = tx.style({ padding: 'p-4' })\nexport const label = ${label}\n`
            const root = edgeProject(edge, {
                'tx.config.ts': `export default { defaultEntry: 'a', entries: {
                    a: { css: './a.css', include: ['./src/a/*.ts'], output: './dist/a.css' },
                    b: { css: './b.css', include: ['./src/b/*.ts'], output: './dist/b.css' },
                } }\n`,
                'a.css': '@import "tailwindcss";\n',
                'b.css': '@import "tailwindcss";\n',
                'src/a/main.ts': source('a', 0),
                'src/b/main.ts': source('b', 0),
            })
            const a = path.join(root, 'src/a/main.ts')
            const b = path.join(root, 'src/b/main.ts')
            const added = path.join(root, 'src/a/added.ts')
            const session = await Session.start({
                root,
                store: 'bypass',
                css: 'served',
            })
            try {
                await session.commit(await session.build())
                // Both entries run after events, retaining both listings.
                fs.writeFileSync(a, source('a', 1))
                fs.writeFileSync(b, source('b', 1))
                const both = await session.apply([
                    { file: a, kind: 'change' },
                    { file: b, kind: 'change' },
                ])
                fs.writeFileSync(b, source('b', 2))
                const isolated = await session.apply([
                    { file: b, kind: 'change' },
                ])
                assert.equal(
                    isolated.entries.get('a'),
                    both.entries.get('a'),
                    'the ledger really skipped a'
                )

                // A full API run must discover the file even if its add event was missed.
                fs.writeFileSync(
                    added,
                    `import { tx } from '@tailwind-x/core/entries/a'\nexport const added = tx.style({ padding: 'p-8' })\n`
                )
                const full = await session.build()
                assert.ok(
                    full.entries.get('a')!.modules.has(added),
                    'a full build relists the skipped entry'
                )
                await session.commit(full)
                await session.renderTypes()
                const files = [a, added, b]
                const css = Object.fromEntries(
                    [...full.entries.keys()].map((id) => [id, session.css(id)])
                )
                const residuals = files.map(
                    (file) =>
                        session.transform(file, fs.readFileSync(file, 'utf8'))
                            ?.code
                )
                const types = generatedTypes(root)
                const expected = await oneShot(root, files)
                assert.deepEqual(
                    diagnosticsOf(full.diagnostics),
                    expected.diagnostics
                )
                assert.deepEqual(css, expected.css)
                assert.deepEqual(residuals, expected.residuals)
                assert.deepEqual(types, expected.types)
            } finally {
                await session.dispose()
            }
        })
    }
)

describe.each(EDGES)(
    'full runs after missed renames on %s',
    { timeout: 180_000 },
    (edge) => {
        test('a full build resolves a silently renamed import', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts', './src/**/*.tsx'], output: './dist/app.css' } } }\n`,
                'src/app.css': '@import "tailwindcss";\n',
                'src/button.ts': `import { tx } from '@tailwind-x/core'\nexport const button = tx.style({ padding: 'p-4' })\n`,
                'src/use.ts': `import { tx } from '@tailwind-x/core'\nimport { button } from './button.js'\nexport const use = tx.className(button)\n`,
            })
            const before = path.join(root, 'src/button.ts')
            const after = path.join(root, 'src/button.tsx')
            const use = path.join(root, 'src/use.ts')
            const session = await Session.start({
                root,
                store: 'bypass',
                css: 'served',
            })
            try {
                await session.commit(await session.build())
                fs.renameSync(before, after)
                const full = await session.build()
                await session.commit(full)
                await session.renderTypes()
                const files = [after, use]
                const css = Object.fromEntries(
                    [...full.entries.keys()].map((id) => [id, session.css(id)])
                )
                const residuals = files.map(
                    (file) =>
                        session.transform(file, fs.readFileSync(file, 'utf8'))
                            ?.code
                )
                const types = generatedTypes(root)
                const expected = await oneShot(root, files)
                assert.deepEqual(
                    diagnosticsOf(full.diagnostics),
                    expected.diagnostics
                )
                assert.deepEqual(css, expected.css)
                assert.deepEqual(residuals, expected.residuals)
                assert.deepEqual(types, expected.types)
            } finally {
                await session.dispose()
            }
        })
    }
)
