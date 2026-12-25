/**
 * `tx build` publishes the CSS and the `.tx/` types in one output transaction (architecture §8, §9 D6; live tier, both
 * Tailwind edges). A types failure, the generated root a regular file or a regular file at `.tx/types`, exits 1 with
 * TX0004 and leaves the previous CSS and every `.tx` file, bytes and mtimes; the retry after the cause is removed
 * publishes both. `tx package` publishes the project's outputs the same way before it packages anything.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Session } from '@tailwind-x/session'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'
import { configuredPackage } from './support/package_config.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const card = (color: string) =>
    `import { tx } from '@tailwind-x/core'\n\nconst style = tx.style({ color: '${color}' })\nexport const props = tx.props(style)\n`

async function build(cwd: string, args = ['build', '--format', 'line']) {
    const out: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => out.push(text),
        },
        cwd,
        env: {},
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(args)
    return { code, out: out.join('') }
}

/** Each file's bytes and mtime: what a failed build must leave as it was. */
function filesOf(root: string, files: readonly string[]): string[] {
    return files.map((file) => {
        const full = path.join(root, file)
        return `${file} ${fs.statSync(full).mtimeMs} ${fs.readFileSync(full, 'utf8')}`
    })
}

for (const edge of EDGES)
    describe(`tx build publication on Tailwind ${edge}`, () => {
        test('a types failure exits 1 and leaves the CSS and .tx files; the retry publishes both', async () => {
            const root = fs.realpathSync(
                edgeProject(edge, {
                    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
                    'src/styles.css': '@import "tailwindcss";\n',
                    'src/card.ts': card('text-red-500'),
                })
            )
            const first = await build(root)
            assert.equal(first.code, 0, first.out)
            const css = () =>
                fs.readFileSync(path.join(root, 'dist/app.css'), 'utf8')
            assert.match(css(), /\.text-red-500/u)
            fs.writeFileSync(
                path.join(root, 'src/card.ts'),
                card('text-blue-500')
            )

            const generated = path.join(root, '.tx')
            fs.renameSync(generated, path.join(root, 'kept-tx'))
            fs.writeFileSync(generated, 'not a directory\n')
            const blocked = filesOf(root, ['dist/app.css', '.tx'])
            const refused = await build(root)
            assert.equal(refused.code, 1, refused.out)
            assert.match(refused.out, /TX0004/u)
            assert.deepEqual(filesOf(root, ['dist/app.css', '.tx']), blocked)

            fs.rmSync(generated)
            fs.renameSync(path.join(root, 'kept-tx'), generated)
            fs.rmSync(path.join(generated, 'types'), { recursive: true })
            fs.writeFileSync(path.join(generated, 'types'), 'not a directory\n')
            const kept = ['dist/app.css', '.tx/env.d.ts', '.tx/types']
            const before = filesOf(root, kept)
            const failed = await build(root)
            assert.equal(failed.code, 1, failed.out)
            assert.match(failed.out, /TX0004/u)
            assert.deepEqual(filesOf(root, kept), before)

            fs.rmSync(path.join(generated, 'types'))
            const retry = await build(root)
            assert.equal(retry.code, 0, retry.out)
            assert.match(css(), /\.text-blue-500/u)
            assert.ok(
                fs.existsSync(path.join(generated, 'types/app/schema.d.ts')),
                'the retry wrote the entry schema'
            )
        }, 180_000)

        test('tx package publishes the same way: a types failure leaves the CSS and .tx files and packages nothing', async () => {
            const root = fs.realpathSync(
                edgeProject(edge, {
                    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
                    'src/styles.css': '@import "tailwindcss";\n',
                    'src/card.ts': card('text-red-500'),
                    'package.json': JSON.stringify({
                        name: '@acme/card',
                        version: '1.0.0',
                    }),
                })
            )
            const first = await build(
                root,
                configuredPackage(
                    root,
                    { precompiled: 'dist/tx' },
                    '--format',
                    'line'
                )
            )
            assert.equal(first.code, 0, first.out)
            fs.rmSync(path.join(root, 'dist/tx'), { recursive: true })
            fs.writeFileSync(
                path.join(root, 'src/card.ts'),
                card('text-blue-500')
            )
            const generated = path.join(root, '.tx')
            fs.rmSync(path.join(generated, 'types'), { recursive: true })
            fs.writeFileSync(path.join(generated, 'types'), 'not a directory\n')
            const kept = ['dist/app.css', '.tx/env.d.ts', '.tx/types']
            const before = filesOf(root, kept)
            const failed = await build(root, ['package', '--format', 'line'])
            assert.equal(failed.code, 1, failed.out)
            assert.match(failed.out, /TX0004/u)
            assert.deepEqual(filesOf(root, kept), before)
            assert.equal(fs.existsSync(path.join(root, 'dist/tx')), false)
        }, 180_000)
    })
