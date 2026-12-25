/**
 * Live tier: TX reads a candidate's variants as Tailwind's `segment()` does, through the real session and children on
 * the Tailwind edges. A quoted bracket inside an arbitrary variant (`data-[label='[']:test-pad`) is text, so the
 * candidate is accepted, keyed by its utility (`padding`) and emitted; the controls without one build as before, and a
 * candidate Tailwind reads with another variant count is still TX1201.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const QUOTED = [
    "data-[label='[']:test-pad",
    "[&[aria-label='Open_[_menu']]:test-pad",
]
const CONTROLS = [
    "data-[label=']']:test-pad",
    'data-[label=":"]:test-pad',
    "[&[aria-label='Open_menu']]:test-pad",
]

const source = (candidates: readonly string[]) =>
    [
        `import { tx } from '@tailwind-x/core'`,
        ...candidates.map(
            (candidate, index) =>
                `const s${index} = tx.style({ padding: ${JSON.stringify(candidate)} })`
        ),
        `export const all = [${candidates.map((_, index) => `s${index}`).join(', ')}].map((s) => tx.className(s))`,
        '',
    ].join('\n')

for (const edge of EDGES)
    describe(`candidate segmentation on Tailwind ${edge}`, () => {
        test('a quoted bracket or colon in an arbitrary variant is text: accepted under its key and emitted', async () => {
            const candidates = [...QUOTED, ...CONTROLS]
            const root = edgeProject(edge, {
                'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
                'src/app.css':
                    '@import "tailwindcss";\n@utility test-pad { padding: 1rem; }\n',
                'src/a.ts': source(candidates),
            })
            const session = await Session.start({ root })
            try {
                const revision = await session.build()
                assert.deepEqual(revision.diagnostics, [])
                const entry = revision.entries.get('app')!
                const file = entry.program.files.get(
                    path.join(root, 'src/a.ts')
                )!
                for (const candidate of candidates) {
                    assert.ok(
                        file.assignments.some(
                            ([key, name]) =>
                                key === 'padding' && name === candidate
                        ),
                        `${candidate}: ${JSON.stringify(file.assignments)}`
                    )
                    assert.ok(entry.candidates.includes(candidate), candidate)
                }
                const rules = entry.css.match(/padding: 1rem;/gu) ?? []
                assert.ok(
                    rules.length >= candidates.length,
                    `${rules.length} rules for ${candidates.length} candidates`
                )
                assert.match(entry.css, /data-label='\['/u)
            } finally {
                await session.dispose()
            }
        }, 180_000)

        test('a candidate whose written variants Tailwind does not read as one is still TX1201', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
                'src/app.css':
                    '@import "tailwindcss";\n@utility test-pad { padding: 1rem; }\n',
                'src/a.ts': source(["data-[label='[':test-pad"]),
            })
            const session = await Session.start({ root })
            try {
                const revision = await session.build()
                assert.deepEqual(
                    revision.diagnostics.map((diagnostic) => diagnostic.code),
                    ['TX1201']
                )
            } finally {
                await session.dispose()
            }
        }, 120_000)
    })
