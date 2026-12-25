/**
 * Live tier: the session API's snapshot, transitions, evidence and candidate queries (session reference A, B, F)
 * over a real session on both Tailwind edges.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'vitest'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { fileEvidence, registerSnapshot } from '../api/evidence.ts'
import { fileId, SnapshotBuilder } from '../api/snapshot.ts'
import { type Committed, transition } from '../api/transition.ts'
import { type Revision, Session } from '../session.ts'
import { STORE_DIRECTORY } from '../store/knowledge_store.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const PARTS = `import { tx } from '@tailwind-x/core'

export const pad = tx.style({ padding: 'p-2' })
`

const buttonOf = (color: string) => `import { tx } from '@tailwind-x/core'
import { pad } from './parts'

export const s = tx.create({
    base: { ...pad, color: '${color}', margin: ['m-1', 'mt-2'], $hover: { opacity: 'opacity-50' } },
    raw: { utilities: 'group' },
})

export const solid = tx.props(s.base, s.raw)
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
        'src/parts.ts': PARTS,
        'src/button.ts': buttonOf('text-red-500'),
        'src/plain.ts': 'export const nothing = 1\n',
    })
}

async function committed(
    session: Session,
    builder: SnapshotBuilder,
    revision: Revision
): Promise<Committed> {
    await session.commit(revision)
    const entries = new Map(revision.entries)
    const snapshot = builder.snapshot([...entries.values()], new Map())
    registerSnapshot(snapshot, entries)
    return { snapshot, entries }
}

for (const edge of EDGES)
    describe(
        `session API ports on Tailwind ${edge}`,
        { timeout: 240_000 },
        () => {
            test('snapshot, transitions, evidence and candidate queries', async () => {
                const root = fs.realpathSync(projectOn(edge))
                const session = await Session.start({ root, css: 'served' })
                try {
                    const builder = new SnapshotBuilder({
                        root,
                        configFile: session.config.file,
                        configFromFile: session.config.fromFile,
                        configDigest: 'sha256:config',
                        generatedRoot: session.generatedRoot,
                        storeDirectory: path.join(root, STORE_DIRECTORY),
                    })
                    const first = await committed(
                        session,
                        builder,
                        await session.build()
                    )
                    const entry = first.snapshot.entries.get('app')!
                    const button = path.join(root, 'src/button.ts')
                    const css = path.join(root, 'src/styles.css')

                    // Snapshot: roles, digests, watch plan, owned store directory.
                    const roles = new Map(
                        entry.inputGraph.files.map((record) => [
                            record.id,
                            record.role,
                        ])
                    )
                    assert.equal(roles.get(fileId(css)), 'css-entry')
                    assert.equal(roles.get(fileId(button)), 'source')
                    assert.equal(
                        roles.get(fileId(session.config.file)),
                        'config'
                    )
                    assert.ok(
                        [...roles.values()].includes('tailwind-dependency'),
                        'Tailwind stylesheets are dependencies'
                    )
                    assert.equal(entry.inputGraph.cssEntry, fileId(css))
                    assert.deepEqual(entry.linkedPackages, [])
                    for (const file of [css, button, session.config.file])
                        assert.ok(
                            first.snapshot.watchPlan.files.includes(
                                fileId(file)
                            )
                        )
                    assert.deepEqual(first.snapshot.watchPlan.contexts[0], {
                        directory: fileId(path.join(root, 'src')),
                        root: fileId(root),
                        include: ['src/**/*.ts'],
                        exclude: ['**/node_modules/**', '**/.git/**'],
                    })
                    assert.deepEqual(first.snapshot.ownedDirectories, [
                        fileId(path.join(root, STORE_DIRECTORY)),
                    ])
                    const start = transition(null, first)
                    assert.equal(start.kind, 'committed')

                    // An unchanged build is the same revision.
                    const same = await committed(
                        session,
                        builder,
                        await session.build()
                    )
                    assert.equal(transition(first, same).kind, 'unchanged')

                    // A text edit: that module's residual and the entry's CSS change; no reload.
                    fs.writeFileSync(button, buttonOf('text-blue-500'))
                    const edited = await session.apply([
                        { file: button, kind: 'change' },
                    ])
                    const next = await committed(session, builder, edited)
                    const step = transition(same, next)
                    assert.equal(step.kind, 'committed')
                    if (step.kind !== 'committed') return
                    const delta = step.delta.entries.get('app')!
                    assert.deepEqual(delta.transformedModules, [fileId(button)])
                    assert.equal(delta.cssChanged, true)
                    assert.deepEqual(delta.candidates.additions, [
                        'text-blue-500',
                    ])
                    assert.deepEqual(delta.candidates.removals, [
                        'text-red-500',
                    ])
                    assert.equal(delta.candidates.kind, 'reset-required')
                    assert.deepEqual(step.effects.replaceCssEntries, ['app'])
                    assert.deepEqual(step.effects.invalidateModules, [
                        fileId(button),
                    ])
                    assert.equal(step.effects.reloadRequired, false)

                    // Evidence: rows per lowered class, digest-bound, literals in place, a spread style in its own module.
                    const evidence = fileEvidence(
                        next.snapshot,
                        root,
                        'src/button.ts'
                    )!
                    assert.deepEqual(evidence.entries, ['app'])
                    assert.deepEqual(evidence.dependencies, [
                        fileId(path.join(root, 'src/parts.ts')),
                    ])
                    const text = fs.readFileSync(button, 'utf8')
                    const row = (candidate: string) =>
                        evidence.rows.find(
                            (item) => item.candidate === candidate
                        )!
                    const color = row('text-blue-500')
                    assert.equal(color.declarationName, 's')
                    assert.equal(color.styleName, 'base')
                    assert.equal(color.key, 'color')
                    assert.equal(color.mode, 'replace')
                    assert.deepEqual(color.path, [])
                    assert.equal(
                        text.slice(
                            color.value!.range.start,
                            color.value!.range.end
                        ),
                        "'text-blue-500'"
                    )
                    assert.equal(
                        color.source.sourceDigest,
                        evidence.sourceDigest
                    )
                    assert.equal(row('hover:opacity-50').path.length, 1)
                    assert.equal(row('group').mode, 'verbatim')
                    assert.equal(row('group').key, null)
                    const spread = row('p-2')
                    assert.equal(
                        spread.source.file,
                        fileId(path.join(root, 'src/parts.ts'))
                    )
                    assert.notEqual(
                        spread.source.sourceDigest,
                        evidence.sourceDigest
                    )
                    assert.ok(evidence.ownedSpans.length > 0)
                    assert.deepEqual(
                        fileEvidence(next.snapshot, root, 'src/plain.ts')?.rows,
                        [],
                        'a compiled module without styles has no rows'
                    )
                    assert.equal(
                        fileEvidence(next.snapshot, root, 'tx.config.ts'),
                        null
                    )
                    assert.equal(
                        fileEvidence(next.snapshot, root, 'src/nope.vue'),
                        null
                    )
                    assert.throws(
                        () => fileEvidence({ ...next.snapshot }, root, 'x.ts'),
                        /TX0001/u
                    )

                    // Candidate queries answer for the committed state.
                    const {
                        validate: [
                            p4,
                            nope,
                            unavailable,
                            nested,
                            property,
                            bracket,
                        ],
                    } = await session.candidates(
                        'app',
                        ['validate'],
                        [
                            'p-4',
                            'nope-x',
                            'bg-nope-500',
                            'md:hover:bg-red-500/50',
                            '[color:red]',
                            'w-[3px]!',
                        ]
                    )
                    const form = {
                        variants: [],
                        root: null,
                        value: null,
                        modifier: null,
                        important: false,
                        arbitraryKinds: [],
                    }
                    assert.deepEqual(p4, {
                        valid: true,
                        canonical: 'p-4',
                        emits: true,
                        syntax: {
                            ...form,
                            utility: 'p-4',
                            root: 'p',
                            value: '4',
                        },
                    })
                    assert.equal(nope?.valid, false)
                    assert.equal(unavailable?.valid, true)
                    assert.equal(unavailable?.valid && unavailable.emits, false)
                    assert.deepEqual(nested?.valid && nested.syntax, {
                        ...form,
                        variants: ['md', 'hover'],
                        utility: 'bg-red-500/50',
                        root: 'bg',
                        value: 'red-500',
                        modifier: '50',
                    })
                    assert.deepEqual(property?.valid && property.syntax, {
                        ...form,
                        utility: '[color:red]',
                        arbitraryKinds: ['property'],
                    })
                    assert.deepEqual(bracket?.valid && bracket.syntax, {
                        ...form,
                        utility: 'w-[3px]',
                        root: 'w',
                        value: '[3px]',
                        important: true,
                        arbitraryKinds: ['value'],
                    })
                    const {
                        classify: [classified],
                    } = await session.candidates(
                        'app',
                        ['classify'],
                        ['bg-red-500']
                    )
                    assert.equal(classified?.key, 'backgroundColor')
                    assert.deepEqual(classified?.properties, [
                        'backgroundColor',
                    ])
                    assert.ok(classified?.modifiers.includes('50'))
                    const {
                        order: [later, earlier],
                    } = await session.candidates(
                        'app',
                        ['order'],
                        ['pt-2', 'p-4']
                    )
                    assert.ok(
                        typeof earlier === 'number' &&
                            typeof later === 'number' &&
                            earlier < later
                    )
                    assert.throws(
                        () => session.candidates('nope', ['order'], []),
                        /TX0001/u
                    )

                    // CSS-only edits do not invalidate residuals. A new @source root joins the committed watch plan.
                    fs.appendFileSync(
                        css,
                        '\n.editor-proof { color: rebeccapurple }\n'
                    )
                    const cssOnly = await committed(
                        session,
                        builder,
                        await session.apply([{ file: css, kind: 'change' }])
                    )
                    const cssStep = transition(next, cssOnly)
                    assert.equal(cssStep.kind, 'committed')
                    if (cssStep.kind !== 'committed') return
                    assert.equal(
                        cssStep.delta.entries.get('app')!.cssChanged,
                        true
                    )
                    assert.deepEqual(
                        cssStep.delta.entries.get('app')!.transformedModules,
                        []
                    )
                    assert.deepEqual(cssStep.effects.invalidateModules, [])
                    const extra = path.join(root, 'extra')
                    fs.mkdirSync(extra)
                    fs.writeFileSync(
                        path.join(extra, 'page.html'),
                        '<div class="uppercase"></div>'
                    )
                    fs.appendFileSync(css, '@source "../extra/**/*.html";\n')
                    const sourced = await committed(
                        session,
                        builder,
                        await session.apply([{ file: css, kind: 'change' }])
                    )
                    assert.ok(
                        sourced.snapshot.watchPlan.contexts.some(
                            (context) => context.directory === fileId(extra)
                        )
                    )
                    assert.ok(
                        !cssOnly.snapshot.watchPlan.contexts.some(
                            (context) => context.directory === fileId(extra)
                        )
                    )
                    for (const record of sourced.snapshot.entries.get('app')!
                        .inputGraph.files)
                        assert.ok(
                            sourced.snapshot.watchPlan.files.includes(record.id)
                        )
                    assert.ok(session.css('app').includes('.uppercase'))
                } finally {
                    await session.dispose()
                }
            })
        }
    )
