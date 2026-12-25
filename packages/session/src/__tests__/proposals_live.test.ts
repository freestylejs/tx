/**
 * Live tier: proposals (session reference C, I12) on both Tailwind edges. C6.1: a `proposed` result equals
 * `apply` of the same batch and a one-shot build of the batch on disk; a `rejected` build carries the diagnostics
 * `apply` throws. C6.2: the session is untouched (`current()` identity, rejected files, every byte, mtime and directory
 * entry under the project and its store). C6.3: an input moving during the run makes the result stale. C6.4: the
 * queue settles overtaken proposals `stale`. C2: admission refusals and synchronous TX0001.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'vitest'
import { TxError } from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import type { TxProposal, TxProposalBatch } from '../api/contracts.ts'
import { createDevelopmentBuildSession } from '../api/development_session.ts'
import { buildProjectOnce } from '../api/one_shot.ts'
import { cssRoutes } from '../api/snapshot.ts'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const BUTTON = `import { tx } from '@tailwind-x/core'

export const s = tx.create({ base: { color: 'text-red-500' } })
export const solid = tx.props(s.base)
`

const FILES = {
    'package.json': '{ "name": "fixture" }\n',
    'tx.config.ts': `export default {
    entries: {
        app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' },
    },
}
`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/button.ts': BUTTON,
    'src/plain.ts': `export const note = 'underline'\n`,
}

const CONFIG = { kind: 'file', file: 'tx.config.ts' } as const

/** Every entry under the project, symlinks unfollowed: bytes and mtime for a file, mtime for a directory. */
function tree(root: string): Map<string, string> {
    const out = new Map<string, string>()
    const walk = (directory: string) => {
        for (const name of fs.readdirSync(directory).sort()) {
            const file = path.join(directory, name)
            const stat = fs.lstatSync(file)
            const relative = path.relative(root, file)
            if (stat.isSymbolicLink())
                out.set(relative, `link:${fs.readlinkSync(file)}`)
            else if (stat.isDirectory()) {
                out.set(relative, `dir:${stat.mtimeMs}`)
                walk(file)
            } else {
                const digest = createHash('sha256')
                    .update(fs.readFileSync(file))
                    .digest('hex')
                out.set(relative, `${stat.size}:${stat.mtimeMs}:${digest}`)
            }
        }
    }
    walk(root)
    return out
}

const isCode = (code: string) => (error: unknown) =>
    error instanceof TxError && error.diagnostic.code === code

function proposed(proposal: TxProposal) {
    assert.equal(proposal.kind, 'proposed', JSON.stringify(proposal))
    return proposal as Extract<TxProposal, { kind: 'proposed' }>
}

for (const edge of EDGES)
    describe(`proposals on Tailwind ${edge}`, { timeout: 300_000 }, () => {
        test('C6.1/C6.2: equal to apply and to a one-shot build; the session untouched', async () => {
            const root = fs.realpathSync(edgeProject(edge, FILES))
            const file = path.join(root, 'src/button.ts')
            const source = BUTTON.replace('text-red-500', 'text-blue-500')
            const batch: TxProposalBatch = {
                changes: [{ kind: 'update', file, source }],
            }
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: CONFIG,
            })
            let revision: string
            let css: string
            try {
                await session.start()
                const before = session.current()
                const disk = tree(root)
                const proposal = proposed(await session.propose(batch))
                revision = proposal.revision
                css = proposal.css('app')
                assert.equal(proposal.baseRevision, before.revision)
                assert.match(css, /\.text-blue-500/u)
                assert.doesNotMatch(css, /\.text-red-500/u)
                assert.match(
                    proposal.transform({ file, source, sourceMap: false })!
                        .code,
                    /text-blue-500/u
                )
                assert.deepEqual(
                    proposal
                        .evidence(file)!
                        .rows.map((row) => [row.key, row.candidate]),
                    [['color', 'text-blue-500']]
                )
                assert.deepEqual(proposal.routes, cssRoutes(before))
                assert.throws(
                    () =>
                        proposal.transform({
                            file,
                            source: BUTTON,
                            sourceMap: false,
                        }),
                    isCode('TX0001'),
                    'a batch file transforms only from the batch bytes'
                )
                assert.equal(
                    session.current(),
                    before,
                    'current() is the same object'
                )
                assert.deepEqual(session.rejectedFiles(), [])
                assert.deepEqual(
                    tree(root),
                    disk,
                    'no byte, mtime or directory entry changed'
                )
                assert.match(session.css('app'), /\.text-red-500/u)

                const applied = await session.apply(batch)
                assert.equal(applied.kind, 'committed')
                assert.equal(session.current().revision, revision)
                assert.equal(session.css('app'), css)
                assert.deepEqual(
                    session.transform({ file, source, sourceMap: true }),
                    proposal.transform({ file, source, sourceMap: true })
                )
                assert.deepEqual(
                    proposal.warnings,
                    [...session.current().entries.values()].flatMap(
                        (entry) => entry.artifacts.diagnostics
                    )
                )
            } finally {
                await session.dispose()
            }
            const once = await buildProjectOnce({
                rootDirectory: root,
                config: CONFIG,
            })
            assert.equal(
                once.revision,
                revision,
                'a one-shot build of the batch on disk'
            )
            assert.equal(
                fs.readFileSync(path.join(root, 'dist/app.css'), 'utf8'),
                css
            )
        })

        test('a CSS entry proposal reads its bytes through the overlay', async () => {
            const root = fs.realpathSync(edgeProject(edge, FILES))
            const file = path.join(root, 'src/styles.css')
            const source =
                '@import "tailwindcss";\n.proposal-marker { color: red; }\n'
            const batch: TxProposalBatch = {
                changes: [{ kind: 'update', file, source }],
            }
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: CONFIG,
            })
            try {
                await session.start()
                const proposal = proposed(await session.propose(batch))
                assert.match(proposal.css('app'), /\.proposal-marker/u)
                assert.doesNotMatch(session.css('app'), /\.proposal-marker/u)
                await session.apply(batch)
                assert.equal(session.current().revision, proposal.revision)
                assert.equal(session.css('app'), proposal.css('app'))
            } finally {
                await session.dispose()
            }
        })

        test('C2: refusals are rejected with TX0004; a malformed call throws TX0001 at once', async () => {
            const root = fs.realpathSync(edgeProject(edge, FILES))
            const unstarted = createDevelopmentBuildSession({
                rootDirectory: root,
                config: CONFIG,
            })
            assert.throws(
                () => unstarted.propose({ changes: [] }),
                isCode('TX0001')
            )
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: CONFIG,
            })
            try {
                await session.start()
                for (const target of [
                    'tx.config.ts',
                    'package.json',
                    'src/missing.ts',
                    '.tx/env.d.ts',
                ]) {
                    const proposal = await session.propose({
                        changes: [
                            {
                                kind: 'update',
                                file: path.join(root, target),
                                source: 'x',
                            },
                        ],
                    })
                    assert.equal(proposal.kind, 'rejected', target)
                    if (proposal.kind === 'rejected')
                        assert.deepEqual(
                            proposal.diagnostics.map(
                                (diagnostic) => diagnostic.code
                            ),
                            ['TX0004'],
                            target
                        )
                }
                const file = path.join(root, 'src/button.ts')
                for (const malformed of [
                    null,
                    { changes: [{ kind: 'create', file, source: '' }] },
                    { changes: [{ kind: 'update', file }] },
                ])
                    assert.throws(
                        () => session.propose(malformed as never),
                        isCode('TX0001')
                    )
            } finally {
                await session.dispose()
            }
            assert.throws(
                () => session.propose({ changes: [] }),
                isCode('TX0001')
            )
        })

        test('C6.1: a failed build carries the diagnostics apply throws, in the batch bytes', async () => {
            const root = fs.realpathSync(edgeProject(edge, FILES))
            const file = path.join(root, 'src/button.ts')
            const broken: TxProposalBatch = {
                changes: [
                    {
                        kind: 'update',
                        file,
                        source: BUTTON.replace('text-red-500', 'text-nope-500'),
                    },
                ],
            }
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: CONFIG,
            })
            try {
                await session.start()
                const proposal = await session.propose(broken)
                assert.equal(proposal.kind, 'rejected')
                if (proposal.kind !== 'rejected') return
                assert.equal(proposal.diagnostics[0]?.location?.file, file)
                await assert.rejects(
                    session.apply(broken),
                    (error: unknown) => {
                        assert.deepEqual(
                            (error as TxError).diagnostics,
                            proposal.diagnostics
                        )
                        return true
                    }
                )
                assert.deepEqual(session.rejectedFiles(), [file])
                const fixed: TxProposalBatch = {
                    changes: [
                        {
                            kind: 'update',
                            file,
                            source: BUTTON.replace(
                                'text-red-500',
                                'text-lime-500'
                            ),
                        },
                    ],
                }
                const repaired = proposed(await session.propose(fixed))
                await session.apply(fixed)
                assert.equal(session.current().revision, repaired.revision)
            } finally {
                await session.dispose()
            }
        })

        test('C5/C6.4: overtaken proposals settle stale', async () => {
            const root = fs.realpathSync(edgeProject(edge, FILES))
            const file = path.join(root, 'src/button.ts')
            const batch = (color: string): TxProposalBatch => ({
                changes: [
                    {
                        kind: 'update',
                        file,
                        source: BUTTON.replace('text-red-500', color),
                    },
                ],
            })
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: CONFIG,
            })
            try {
                await session.start()
                const settled = await Promise.all([
                    session.propose(batch('text-blue-500')),
                    session.propose(batch('text-green-500')),
                    session.propose(batch('text-pink-500')),
                ])
                assert.deepEqual(
                    settled
                        .slice(0, 2)
                        .map((proposal) => [
                            proposal.kind,
                            proposal.kind === 'stale' && proposal.cause,
                        ]),
                    [
                        ['stale', 'overtaken'],
                        ['stale', 'overtaken'],
                    ]
                )
                assert.match(
                    proposed(settled[2]!).css('app'),
                    /\.text-pink-500/u
                )
                const running = session.propose(batch('text-blue-500'))
                const applied = session.apply(batch('text-green-500'))
                const overtaken = await running
                assert.equal(overtaken.kind, 'stale')
                assert.equal(
                    overtaken.kind === 'stale' && overtaken.cause,
                    'overtaken'
                )
                assert.equal((await applied).kind, 'committed')
            } finally {
                await session.dispose()
            }
        })

        test('C6.3: an input that moves during the run makes the result moved', async () => {
            const root = fs.realpathSync(edgeProject(edge, FILES))
            const file = path.join(root, 'src/button.ts')
            const plain = path.join(root, 'src/plain.ts')
            let move: (() => void) | null = null
            const session = await Session.start({
                root,
                css: 'served',
                proposalFaults: {
                    afterBuild: async () => {
                        move?.()
                        move = null
                    },
                },
            })
            try {
                await session.apply([])
                const overlay = new Map([
                    [file, BUTTON.replace('text-red-500', 'text-blue-500')],
                ])
                assert.equal(
                    (await session.propose(overlay)).outcome.kind,
                    'built'
                )
                move = () =>
                    fs.appendFileSync(plain, `export const more = 'italic'\n`)
                assert.equal(
                    (await session.propose(overlay)).outcome.kind,
                    'moved',
                    'a committed input'
                )
                move = () => fs.rmSync(file)
                assert.equal(
                    (await session.propose(overlay)).outcome.kind,
                    'moved',
                    'an overlaid path'
                )
            } finally {
                await session.dispose()
            }
        })
    })
