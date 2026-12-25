import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const CSS =
    '@import "tailwindcss";\n@utility ink-x { color: red; }\n@utility ink-display { display: block; }\n@custom-variant ink (&:hover);\n'
const FILES = {
    'tx.config.ts':
        "export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n",
    'app.css': CSS,
    'app.ts':
        "import { tx } from '@tailwind-x/core'\nexport const pad = tx.style({ padding: 'p-2' })\n",
}

for (const edge of EDGES)
    describe(`catalogue on Tailwind ${edge}`, { timeout: 180_000 }, () => {
        test('answers the complete committed catalogue, not just classes in use', async () => {
            const root = fs.realpathSync(edgeProject(edge, FILES))
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: { kind: 'file', file: 'tx.config.ts' },
            })
            try {
                assert.throws(() => session.catalogue('app'), /TX0001/u)
                await session.start()
                const before = session.current()
                const entry = before.entries.get('app')
                assert.ok(entry)
                const answer = await session.catalogue('app')
                assert.equal(answer.revision, before.revision)
                assert.equal(
                    answer.resolvedStateDigest,
                    entry.resolvedStateDigest
                )
                assert.ok(answer.classes.length > 10_000)
                for (const name of ['p-2', 'p-7', 'rounded', 'ink-x'])
                    assert.ok(answer.classes.includes(name))
                assert.ok(!entry.artifacts.candidates.includes('ink-x'))
                for (const variant of ['hover', 'focus', 'ink'])
                    assert.ok(answer.variants.includes(variant))
                // Include an unused custom utility among built-ins from different
                // CSS property groups: alphabetical/proposal order must fail.
                const candidates = [
                    'pt-4',
                    'bg-red-500',
                    'ink-display',
                    'rounded',
                    'block',
                    'p-4',
                    'flex',
                    'm-2',
                    'text-blue-500',
                ]
                const {
                    results: { order: results },
                } = await session.candidates('app', {
                    kinds: ['order'],
                    candidates,
                })
                const ranked = candidates.map((name, at) => {
                    const position = results[at]
                    const index = answer.classes.indexOf(name)
                    assert.ok(position !== undefined && position !== null)
                    assert.ok(index >= 0)
                    return { name, position, index }
                })
                const expected = ranked
                    .toSorted((a, b) => a.position - b.position)
                    .map(({ name }) => name)
                const actual = ranked
                    .toSorted((a, b) => a.index - b.index)
                    .map(({ name }) => name)
                assert.deepEqual(actual, expected)
                assert.ok(expected.indexOf('ink-display') > 0)
                assert.ok(expected.indexOf('ink-display') < expected.length - 1)
                assert.equal(
                    new Set(answer.classes).size,
                    answer.classes.length
                )
                assert.ok(Object.isFrozen(answer))
                assert.ok(Object.isFrozen(answer.classes))
                assert.ok(Object.isFrozen(answer.variants))
                assert.equal(session.current(), before)
                assert.throws(() => session.catalogue('missing'), /TX0001/u)

                const file = path.join(root, 'app.css')
                const nextCss = CSS + '@utility new-ink { color: blue; }\n'
                fs.writeFileSync(file, nextCss)
                await assert.rejects(
                    session.catalogue('app'),
                    /changed after the committed revision/u
                )
                assert.equal(session.current(), before)
                const applied = session.apply({
                    changes: [{ kind: 'update', file }],
                })
                const queried = session.catalogue('app')
                await applied
                const next = await queried
                assert.equal(next.revision, session.current().revision)
                assert.ok(next.classes.includes('new-ink'))
                assert.ok(!answer.classes.includes('new-ink'))
            } finally {
                await session.dispose()
            }
            assert.throws(() => session.catalogue('app'), /TX0001/u)
        })
    })
