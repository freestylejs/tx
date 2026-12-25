/**
 * Core tier: the projection hint through a real store (architecture §7). A hit needs the same entry, configuration and
 * stylesheet bytes; a hint is written only when it differs from what the next cold start would load, so an entry
 * without tokens writes none; a read-only store writes none and a bypassed one reads none.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import type { EntrySpec } from '../pipeline/entry_revision.ts'
import { FileKnowledgeStore, type StoreMode } from '../store/knowledge_store.ts'
import { ProjectionHints } from '../store/projection_hint.ts'

const THEME = {
    tailwind: '@theme inline { --color-canvas: var(--tx-app-color-canvas); }',
    values: ':root { --tx-app-color-canvas: #fff; }',
}
const CSS = '@import "tailwindcss";\n'

function setup() {
    const root = tempProject({ 'package.json': '{}\n' })
    const spec: EntrySpec = {
        id: 'app',
        css: path.join(root, 'src/app.css'),
        sources: ['./src/**/*.ts'],
        exclude: [],
        cssCandidates: [],
        tailwindAutoSource: false,
        output: path.join(root, 'dist/app.css'),
    }
    const hints = (mode: StoreMode = 'read-write') =>
        new ProjectionHints(root, new FileKnowledgeStore(root, mode, 'v1'))
    return { spec, hints }
}

describe('projection hints', () => {
    test('a cold start reads the hint the last run wrote for the same entry, configuration and bytes', async () => {
        const { spec, hints } = setup()
        const first = hints()
        assert.equal(
            await first.loaded(spec, CSS, true),
            null,
            'a miss loads none'
        )
        assert.equal(
            first.pending(spec, null),
            false,
            'an entry without tokens writes none'
        )
        assert.equal(first.pending(spec, THEME), true)
        await first.write(spec, THEME)
        assert.equal(first.pending(spec, THEME), false, 'written once')

        const next = hints()
        assert.deepEqual(await next.loaded(spec, CSS, true), THEME)
        assert.equal(next.pending(spec, THEME), false)
        assert.equal(
            await hints().loaded(spec, `${CSS}/* edited */\n`, true),
            null,
            'other bytes miss'
        )
        assert.equal(
            await hints().loaded(
                { ...spec, sources: ['./app/**/*.ts'] },
                CSS,
                true
            ),
            null,
            'another configuration misses'
        )
        assert.equal(
            await hints().loaded({ ...spec, id: 'admin' }, CSS, true),
            null,
            'another entry misses'
        )

        // The entry lost its tokens: the next cold start must load none, so that is written.
        assert.equal(next.pending(spec, null), true)
        await next.write(spec, null)
        assert.equal(await hints().loaded(spec, CSS, true), null)
    })

    test('a dev reload with new bytes writes under the new key; an unreadable stylesheet has no hint', async () => {
        const { spec, hints } = setup()
        const session = hints()
        await session.loaded(spec, CSS, true)
        await session.write(spec, THEME)
        const edited = `${CSS}@utility tab-x { tab-size: 3; }\n`
        await session.loaded(spec, edited, false)
        assert.equal(
            session.pending(spec, THEME),
            true,
            'a key not read is taken for a miss'
        )
        await session.write(spec, THEME)
        assert.deepEqual(await hints().loaded(spec, edited, true), THEME)

        await session.loaded(spec, null, false)
        assert.equal(session.pending(spec, THEME), false)
    })

    test('a read-only store reads and writes none; a bypassed store reads none', async () => {
        const { spec, hints } = setup()
        const writer = hints()
        await writer.loaded(spec, CSS, true)
        await writer.write(spec, THEME)

        const readOnly = hints('read-only')
        assert.deepEqual(await readOnly.loaded(spec, CSS, true), THEME)
        assert.equal(readOnly.pending(spec, { ...THEME, values: '' }), false)
        assert.equal(await hints('bypass').loaded(spec, CSS, true), null)
    })
})
