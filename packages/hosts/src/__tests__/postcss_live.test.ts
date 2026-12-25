/**
 * Live tier: the PostCSS host with a real PostCSS and the real session, on the Tailwind edges (integrations guide,
 * "PostCSS"). The root is replaced by the committed CSS the one-shot build of `tx build` writes; the watch plan is the
 * result's `dependency` and `dir-dependency` messages; a failed compile throws its diagnostics and keeps the prior root
 * and the prior `.tx/` files.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Session } from '@tailwind-x/session'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import postcss, { parse } from 'postcss'
import { describe, test } from 'vitest'
import { tailwindXPostcss, type TxPostcssBuild } from '../postcss/index.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const STYLES = `import { tx } from '@tailwind-x/core'

export const s = tx.create({
    card: { padding: 'p-6', backgroundColor: 'bg-sky-100' },
})
`

const projectOn = (edge: Edge) =>
    edgeProject(edge, {
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
        'src/app.css': '@import "tailwindcss";\n',
        'src/styles.ts': STYLES,
        'src/panel.ts': `import { tx } from '@tailwind-x/core'\nimport { s } from './styles.js'\n\nexport const card = tx.className(s.card)\n`,
    })

/** What `tx build` writes for the entry: the committed CSS of a one-shot session over the files on disk. */
async function builtCss(root: string): Promise<string> {
    const session = await Session.start({ root, css: 'served' })
    try {
        await session.apply([])
        return session.css('app')
    } finally {
        await session.dispose()
    }
}

/** Every file under `.tx/` with its bytes and mtime. */
function generatedSet(root: string): Map<string, string> {
    const set = new Map<string, string>()
    const walk = (directory: string) => {
        for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
            const file = path.join(directory, item.name)
            if (item.isDirectory()) walk(file)
            else
                set.set(
                    path.relative(root, file),
                    `${fs.statSync(file).mtimeMs}:${fs.readFileSync(file, 'base64')}`
                )
        }
    }
    walk(path.join(root, '.tx'))
    return set
}

for (const edge of EDGES)
    describe(`PostCSS host on Tailwind ${edge}`, () => {
        test('the root becomes the CSS tx build writes, with the watch plan as messages', async () => {
            const root = projectOn(edge)
            const from = path.join(root, 'src/app.css')
            const builds: TxPostcssBuild[] = []
            const result = await postcss([
                tailwindXPostcss({
                    config: 'tx.config.ts',
                    entryId: 'app',
                    root,
                    onBuild: (build) => builds.push(build),
                }),
            ]).process(fs.readFileSync(from, 'utf8'), { from })
            const expected = await builtCss(root)
            assert.equal(result.css, expected)
            assert.ok(result.css.includes('.bg-sky-100'))
            assert.ok(result.css.includes('.p-6'))
            assert.equal(builds.length, 1)
            assert.equal(builds[0]!.css, expected)
            assert.ok(builds[0]!.candidates.includes('bg-sky-100'))
            const files = result.messages
                .filter((message) => message.type === 'dependency')
                .map((message) => message.file as string)
            for (const file of ['tx.config.ts', 'src/app.css'])
                assert.ok(
                    files.includes(path.join(root, file)),
                    `${file} is a dependency message`
                )
            const directories = result.messages.filter(
                (message) => message.type === 'dir-dependency'
            )
            assert.ok(
                directories.some(
                    (message) =>
                        message.dir === path.join(root, 'src') &&
                        message.glob === '**/*.ts' &&
                        message.plugin === 'tailwind-x'
                ),
                `src is a dir-dependency message: ${JSON.stringify(directories)}`
            )
            assert.ok(
                fs.existsSync(path.join(root, '.tx/env.d.ts')),
                'the one-shot build rendered its types'
            )
            assert.equal(
                fs.existsSync(path.join(root, 'dist/app.css')),
                false,
                'the host writes no CSS output; PostCSS does'
            )
        }, 180_000)

        test('the root given is the entry: its own rules are built, its imports resolve from its file', async () => {
            const root = projectOn(edge)
            const from = path.join(root, 'src/app.css')
            const result = await postcss([
                tailwindXPostcss({
                    config: 'tx.config.ts',
                    entryId: 'app',
                    root,
                }),
            ]).process(
                '@import "tailwindcss";\n.from-root { @apply mt-7; }\n',
                {
                    from,
                }
            )
            assert.match(result.css, /\.from-root\s*\{[^}]*margin-top/u)
        }, 180_000)

        test('a failed compile throws its diagnostics and keeps the prior root and .tx/ files', async () => {
            const root = projectOn(edge)
            const from = path.join(root, 'src/app.css')
            const plugin = () =>
                tailwindXPostcss({
                    config: 'tx.config.ts',
                    entryId: 'app',
                    root,
                })
            await postcss([plugin()]).process(fs.readFileSync(from, 'utf8'), {
                from,
            })
            const before = generatedSet(root)
            assert.ok(before.size > 0)
            fs.writeFileSync(
                path.join(root, 'src/styles.ts'),
                STYLES.replace("padding: 'p-6'", "paddng: 'p-6'")
            )
            const parsed = parse('@import "tailwindcss";\n', { from })
            const prior = parsed.toString()
            await assert.rejects(
                postcss([plugin()]).process(parsed, { from }),
                (error: Error) => {
                    assert.match(
                        error.message,
                        /TX\d{4}: [^\n]*\n  at src\/styles\.ts:\d+:\d+/u
                    )
                    assert.match(error.message, /paddng/u)
                    return true
                }
            )
            assert.equal(parsed.toString(), prior, 'the prior root is kept')
            assert.deepEqual(
                generatedSet(root),
                before,
                'the .tx/ files are kept'
            )
        }, 180_000)
    })
