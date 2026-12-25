/**
 * Live tier: a committed entry as `tx package` reads it on both Tailwind edges. Modules in id order,
 * each with the classes its code applies (handle classes and its own raw classes, attributed by module), its keys, its
 * residual without the facade, its resolved imports; the entry CSS built for exactly a candidate set; no byte that
 * names the producer's machine; and the session builds as before afterwards.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { TxError } from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { Session } from '../session.ts'

const FILES = {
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
    'src/button.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: 'p-4', color: 'text-red-500' } })
export const buttonClass = tx.className(styles.base)
export const layout = 'flex items-center'
`,
    'src/card.ts': `import { buttonClass } from './button'

export const card = \`rounded-lg \${buttonClass}\`
export const lazy = () => import('./lazy')
`,
    'src/lazy.ts': `export const lazyClass = 'underline'
`,
    'src/index.ts': `export { buttonClass } from './button'
export { card } from './card'
`,
}

for (const edge of ['4.0.0', '4.3.5'] as const satisfies readonly Edge[])
    describe(`package source on Tailwind ${edge}`, () => {
        test('a committed entry, module by module, and CSS for exactly a candidate set', async () => {
            const root = edgeProject(edge, FILES)
            const session = await Session.start({ root, css: 'served' })
            try {
                const revision = await session.build()
                assert.deepEqual(revision.diagnostics, [])
                await session.commit(revision)
                const [entryId] = [...revision.entries.keys()]
                await assert.rejects(
                    session.packageSource(entryId!, {
                        name: 'Acme UI',
                        version: '1.0.0',
                    }),
                    (error: unknown) =>
                        error instanceof TxError &&
                        error.diagnostic.code === 'TX1601'
                )
                const source = await session.packageSource(entryId!, {
                    name: '@acme/ui',
                    version: '1.0.0',
                })
                assert.equal(source.tailwindVersion, edge)
                assert.equal(source.prefix, null)
                assert.deepEqual(
                    source.modules.map((module) => module.moduleId),
                    [
                        'src/button.ts',
                        'src/card.ts',
                        'src/index.ts',
                        'src/lazy.ts',
                    ]
                )
                const [button, card, , lazy] = source.modules
                assert.deepEqual(button!.candidates, [
                    'flex',
                    'items-center',
                    'p-4',
                    'text-red-500',
                ])
                assert.deepEqual(button!.assignments, [
                    ['color', 'text-red-500'],
                    ['padding', 'p-4'],
                ])
                assert.doesNotMatch(button!.code, /from '@tailwind-x\/core'/u)
                assert.match(button!.code, /buttonClass = "p-4 text-red-500"/u)
                assert.deepEqual(card!.candidates, ['rounded-lg'])
                assert.deepEqual(card!.assignments, [])
                assert.equal(card!.resolved.get('./button'), 'src/button.ts')
                assert.equal(card!.resolved.get('./lazy'), 'src/lazy.ts')
                assert.deepEqual(
                    card!.imports.map((record) => [
                        record.form,
                        record.specifier,
                    ]),
                    [
                        ['static', './button'],
                        ['dynamic', './lazy'],
                    ]
                )
                assert.deepEqual(lazy!.candidates, ['underline'])
                const { css: _css, modules, ...rest } = source
                const portable = JSON.stringify({
                    ...rest,
                    modules: modules.map(
                        ({ file: _file, resolved, ...module }) => ({
                            ...module,
                            resolved: [...resolved],
                        })
                    ),
                })
                assert.ok(
                    !portable.includes(root),
                    'no package-facing value names the producer root'
                )

                const one = await source.css(['p-4'])
                assert.match(one, /\.p-4 \{/u)
                assert.doesNotMatch(one, /\.text-red-500/u)
                const none = await source.css([])
                assert.doesNotMatch(none, /\.p-4/u)
                // The session builds the whole entry again afterwards.
                const again = await session.build()
                assert.match(
                    again.entries.get(entryId!)!.css,
                    /\.text-red-500/u
                )
                assert.match(again.entries.get(entryId!)!.css, /\.underline/u)
            } finally {
                await session.dispose()
            }
        }, 180_000)
    })

describe('package source CSS on Tailwind 4.3.5', () => {
    test("@source inline() classes are the app build's: left out unless asked for", async () => {
        const root = edgeProject('4.3.5', {
            ...FILES,
            'src/styles.css':
                '@import "tailwindcss";\n@source inline("italic");\n',
        })
        const session = await Session.start({ root, css: 'served' })
        try {
            const revision = await session.build()
            assert.match(
                revision.entries.values().next().value!.css,
                /\.italic \{/u
            )
            await session.commit(revision)
            const [entryId] = [...revision.entries.keys()]
            const source = await session.packageSource(entryId!, {
                name: '@acme/ui',
                version: '1.0.0',
            })
            assert.doesNotMatch(await source.css([]), /\.italic/u)
            assert.doesNotMatch(await source.css(['p-4']), /\.italic/u)
            assert.match(await source.css([], { inline: true }), /\.italic \{/u)
        } finally {
            await session.dispose()
        }
    }, 180_000)
})
