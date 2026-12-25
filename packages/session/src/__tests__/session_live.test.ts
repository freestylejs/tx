/**
 * Live tier: the session end to end through both real children on the Tailwind edges (architecture §3.2, §8, I1 subset,
 * I13 subset, I15). One project per edge: a cross-module `tx.create` with static and dynamic use sites, raw classes,
 * a text edit that removes a class, and a structural `@theme` edit. Incremental results equal a fresh session's.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { describe, test } from 'vitest'
import path from 'node:path'
import { type Revision, Session } from '../session.ts'
import { type Edge, edgeProject } from '@tailwind-x/testkit'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const BUTTON = `import { tx } from '@tailwind-x/core'

export const s = tx.create({
    base: { padding: 'p-4', color: 'text-red-500' },
    active: { color: 'text-blue-500' },
})

export const solid = tx.props(s.base, s.active)

export function pick(on: boolean) {
    return tx.className(s.base, on && s.active)
}

export function mix(xstyle: unknown) {
    return tx.className(s.base, xstyle)
}

export const raw = 'flex underline bg-brand'
`

const USE = `import { tx } from '@tailwind-x/core'
import { s } from './button.js'

export const wide = tx.className(s.base)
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
        'src/use.ts': USE,
    })
}

const hasRule = (css: string, className: string) =>
    css.includes(`.${className.replaceAll(/[:/!]/gu, (c) => `\\${c}`)}`)

function assertHonestStages(revision: Revision): void {
    const sum = revision.stages.reduce((total, stage) => total + stage.ms, 0)
    assert.ok(sum <= revision.wallMs + 0.001, `${sum} > ${revision.wallMs}`)
}

for (const edge of EDGES)
    describe(`session end to end on Tailwind ${edge}`, () => {
        test('build, residual, commit, a text edit, a structural edit; incremental equals a fresh session', async () => {
            const root = projectOn(edge)
            const at = (file: string) => path.join(root, file)
            const button = at('src/button.ts')
            const use = at('src/use.ts')
            const session = await Session.start({ root })
            try {
                const first = await session.build()
                assert.deepEqual(first.diagnostics, [])
                await session.commit(first)
                const css = session.css()
                for (const name of [
                    'p-4',
                    'text-red-500',
                    'text-blue-500',
                    'flex',
                    'underline',
                ])
                    assert.ok(
                        hasRule(css, name),
                        `${edge}: .${name} in the CSS`
                    )
                assert.ok(!hasRule(css, 'bg-brand'), 'no brand color yet')
                assert.equal(fs.readFileSync(at('dist/app.css'), 'utf8'), css)
                assertHonestStages(first)

                const residual = session.transform(button, BUTTON)!.code
                assert.doesNotMatch(
                    residual,
                    /\btx\.|from '@tailwind-x\/core'/u
                )
                assert.match(
                    residual,
                    /solid = \(\{"className":"p-4 text-blue-500"\}\)/u
                )
                // A conditional over static styles folds to a table (architecture §4.6); a dynamic operand merges at
                // run time.
                assert.match(
                    residual,
                    /return \(\["p-4 text-red-500","p-4 text-blue-500"\]\[\(\(on\) \? 1 : 0\)\]\)/u
                )
                assert.match(
                    residual,
                    /return __txRuntime\.className\(\{"__txStyle":1.*, xstyle\)/u
                )
                assert.match(
                    residual,
                    /import \* as __txRuntime from "@tailwind-x\/runtime\/merge";\n$/u
                )
                const used = session.transform(use, USE)!.code
                assert.match(used, /wide = "p-4 text-red-500"/u)
                assert.doesNotMatch(used, /__txRuntime/u)

                // A text edit: the state stays loaded; the removed class leaves the CSS.
                fs.writeFileSync(
                    button,
                    BUTTON.replace('text-red-500', 'text-green-600')
                )
                const edited = await session.apply([
                    { file: button, kind: 'change' },
                ])
                assert.ok(
                    !edited.stages.some((stage) =>
                        stage.stage.endsWith('load state')
                    ),
                    'a text edit reloads nothing'
                )
                assert.ok(hasRule(session.css(), 'text-green-600'))
                assert.ok(!hasRule(session.css(), 'text-red-500'))
                assert.match(
                    session.transform(use, USE)!.code,
                    /wide = "p-4 text-green-600"/u
                )
                assertHonestStages(edited)

                // A structural edit: the entry CSS gains a theme color; the raw class now has CSS.
                fs.writeFileSync(
                    at('src/styles.css'),
                    '@import "tailwindcss";\n@theme { --color-brand: #123456; }\n'
                )
                const themed = await session.apply([
                    { file: at('src/styles.css'), kind: 'change' },
                ])
                assert.ok(
                    themed.stages.some((stage) =>
                        stage.stage.endsWith('load state')
                    )
                )
                assert.ok(hasRule(session.css(), 'bg-brand'))

                // I1 subset: a fresh session over the edited project gives the same bytes.
                const fresh = await Session.start({
                    root,
                    store: 'bypass',
                })
                try {
                    const again = await fresh.build()
                    await fresh.commit(again)
                    assert.equal(fresh.css(), session.css())
                    for (const file of [button, use])
                        assert.deepEqual(
                            fresh.transform(
                                file,
                                fs.readFileSync(file, 'utf8')
                            ),
                            session.transform(
                                file,
                                fs.readFileSync(file, 'utf8')
                            )
                        )
                } finally {
                    await fresh.dispose()
                }
            } finally {
                await session.dispose()
            }
        }, 180_000)
    })
