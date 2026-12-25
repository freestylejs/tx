/**
 * Live tier: a one-shot build publishes its CSS and its `.tx/` types in one output transaction (architecture §8, §9 D6), on
 * both Tailwind edges. A types failure, whether the render refuses the generated root (a regular file at `.tx`) or a
 * write fails inside the commit (a regular file at `.tx/types`), leaves the previous CSS and every `.tx` file, bytes
 * and mtimes, and rejects with TX0004; once the cause is removed the retry publishes both.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { buildProjectOnce } from '../api/one_shot.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const card = (color: string) =>
    `import { tx } from '@tailwind-x/core'\n\nconst style = tx.style({ color: '${color}' })\nexport const props = tx.props(style)\n`

const ONE_SHOT_FILES = {
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/card.ts': card('text-red-500'),
}

/** Each file's bytes and mtime: what a failed publication must leave as it was. */
function filesOf(root: string, files: readonly string[]): string[] {
    return files.map((file) => {
        const full = path.join(root, file)
        return `${file} ${fs.statSync(full).mtimeMs} ${fs.readFileSync(full, 'utf8')}`
    })
}

const isTx0004 = (error: unknown) =>
    error instanceof TxError &&
    error.diagnostics.some((diagnostic) => diagnostic.code === 'TX0004')

for (const edge of EDGES)
    describe(`one-shot publication on Tailwind ${edge}`, () => {
        test('a types failure leaves the previous CSS and .tx files; the retry publishes both', async () => {
            const root = fs.realpathSync(edgeProject(edge, ONE_SHOT_FILES))
            const build = () =>
                buildProjectOnce({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
            await build()
            const css = () =>
                fs.readFileSync(path.join(root, 'dist/app.css'), 'utf8')
            assert.match(css(), /\.text-red-500/u)
            fs.writeFileSync(
                path.join(root, 'src/card.ts'),
                card('text-blue-500')
            )

            // The render refuses the generated root: a regular file at `.tx`.
            const generated = path.join(root, '.tx')
            fs.renameSync(generated, path.join(root, 'kept-tx'))
            fs.writeFileSync(generated, 'not a directory\n')
            const blocked = filesOf(root, ['dist/app.css', '.tx'])
            await assert.rejects(build(), isTx0004)
            assert.deepEqual(filesOf(root, ['dist/app.css', '.tx']), blocked)

            // A write inside the commit fails: a regular file at `.tx/types`.
            fs.rmSync(generated)
            fs.renameSync(path.join(root, 'kept-tx'), generated)
            fs.rmSync(path.join(generated, 'types'), { recursive: true })
            fs.writeFileSync(path.join(generated, 'types'), 'not a directory\n')
            const kept = ['dist/app.css', '.tx/env.d.ts', '.tx/types']
            const before = filesOf(root, kept)
            await assert.rejects(build(), isTx0004)
            assert.deepEqual(filesOf(root, kept), before)
            assert.match(css(), /\.text-red-500/u)

            fs.rmSync(path.join(generated, 'types'))
            await build()
            assert.match(css(), /\.text-blue-500/u)
            assert.ok(
                fs.existsSync(path.join(generated, 'types/app/schema.d.ts')),
                'the retry wrote the entry schema'
            )
        }, 180_000)
    })
