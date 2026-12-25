/** Literal locations consumed by editors are syntax facts, not unwrapped semantic values (session reference B3). */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const SOURCE = [
    '// \u{1f680} editor buffer',
    "import { tx } from '@tailwind-x/core'",
    'export const styles = tx.create({',
    "    plain: { padding: /* before literal */ 'p-1' },",
    '    template: { padding: `p-2` },',
    "    paren: { padding: ('p-3') },",
    "    asserted: { padding: 'p-4' as const },",
    "    satisfied: { padding: 'p-5' satisfies string },",
    "    nonNull: { padding: 'p-6'! },",
    "    array: { padding: [/* element */ 'px-1', ('py-2')] },",
    "    arrayAsserted: { padding: ['pt-1' as const, 'pb-2'] },",
    "    wrappedArray: { padding: (['px-3', 'py-4']) },",
    '})',
    '',
].join('\r\n')

for (const edge of ['4.0.0', '4.3.5'] satisfies readonly Edge[])
    describe(
        `editor evidence on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('wrapped values have no literal location and direct literals have whole-node coordinates', async () => {
                const root = fs.realpathSync(
                    edgeProject(edge, {
                        'tx.config.ts': `export default { entries: {
                    app: { css: './app.css', include: ['./source.ts'], output: './dist/app.css' },
                    admin: { css: './app.css', include: ['./source.ts'], output: './dist/admin.css' },
                } }`,
                        'app.css': '@import "tailwindcss";\n',
                        'source.ts': SOURCE,
                    })
                )
                const session = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await session.start()
                    const evidence = session.evidence('source.ts')!
                    assert.deepEqual(evidence.entries, ['admin', 'app'])
                    const digest =
                        'sha256:' +
                        createHash('sha256').update(SOURCE).digest('hex')
                    assert.equal(evidence.sourceDigest, digest)
                    const differences: string[] = []
                    for (const entryId of evidence.entries) {
                        const row = (candidate: string) => {
                            const result = evidence.rows.find(
                                (item) =>
                                    item.entryId === entryId &&
                                    item.candidate === candidate
                            )
                            assert.ok(
                                result,
                                `${entryId}: missing ${candidate}`
                            )
                            assert.equal(result.source.sourceDigest, digest)
                            return result
                        }
                        for (const candidate of [
                            'p-3',
                            'p-4',
                            'p-5',
                            'p-6',
                            'py-2',
                            'pt-1',
                            'px-3',
                            'py-4',
                        ])
                            if (row(candidate).value !== null)
                                differences.push(
                                    `${entryId}:${candidate} publishes a wrapped literal`
                                )
                        for (const literal of [
                            "'p-1'",
                            '`p-2`',
                            "'px-1'",
                            "'pb-2'",
                        ]) {
                            const candidate = literal.slice(1, -1)
                            const value = row(candidate).value
                            const start = SOURCE.indexOf(literal)
                            const end = start + literal.length
                            const preceding = SOURCE.slice(0, start).split(
                                /\r\n|[\n\r\u2028\u2029]/u
                            )
                            const expected = {
                                start,
                                end,
                                startByte: Buffer.byteLength(
                                    SOURCE.slice(0, start)
                                ),
                                endByte: Buffer.byteLength(
                                    SOURCE.slice(0, end)
                                ),
                                line: preceding.length,
                                column: preceding.at(-1)!.length + 1,
                            }
                            if (
                                value === null ||
                                JSON.stringify(value.range) !==
                                    JSON.stringify(expected)
                            )
                                differences.push(
                                    `${entryId}:${candidate} expected ${JSON.stringify(expected)}, got ${JSON.stringify(value?.range)}`
                                )
                            else assert.equal(value.sourceDigest, digest)
                        }
                    }
                    assert.deepEqual(differences, [])
                } finally {
                    await session.dispose()
                }
            })
        }
    )
