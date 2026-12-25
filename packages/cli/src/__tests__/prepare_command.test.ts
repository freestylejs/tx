/**
 * `tx prepare` and the types of `tx build` through the real session and children on Tailwind 4.3.5 (live tier):
 * prepare writes only the generated root, a second run rewrites nothing, the report formats and exit codes of
 * the CLI reference; a one-shot build writes its types before it exits (architecture §8).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Session } from '@tailwind-x/session'
import { edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'

function project(typegen = ''): string {
    return edgeProject('4.3.5', {
        'tx.config.ts': `export default {
    entries: {
        app: {
            css: './src/styles.css',
            include: ['./src/**/*.ts'],
            output: './dist/app.css',
        },
    },${typegen}
}
`,
        'src/styles.css': '@import "tailwindcss";\n',
        'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: 'p-4' })\n`,
    })
}

async function tx(args: readonly string[], cwd: string) {
    const out: string[] = []
    const err: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => err.push(text),
        },
        cwd,
        env: {},
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(args)
    return { code, out: out.join(''), err: err.join('') }
}

/** The project's files outside node_modules, relative, with their mtimes. */
function tree(root: string): Record<string, number> {
    const out: Record<string, number> = {}
    for (const file of fs.readdirSync(root, { recursive: true })) {
        const name = String(file).split(path.sep).join('/')
        if (name.startsWith('node_modules')) continue
        const stat = fs.statSync(path.join(root, name))
        if (stat.isFile()) out[name] = stat.mtimeMs
    }
    return out
}

describe('tx prepare', () => {
    test('writes only .tx/; a second run rewrites nothing; json names the entries', async () => {
        const root = project()
        const before = tree(root)
        const run = await tx(['prepare', '--verbose'], root)
        assert.equal(run.code, 0, run.out + run.err)
        assert.equal(run.out, 'tx: ok\n')
        assert.match(
            run.err,
            /^tx: stage app: types [\d.]+ ms \(catalogue rendered\)$/mu
        )
        const added = Object.keys(tree(root)).filter(
            (file) => !(file in before)
        )
        assert.ok(added.includes('.tx/env.d.ts'), added.join('\n'))
        assert.deepEqual(
            added.filter((file) => !file.startsWith('.tx/')),
            [],
            'prepare writes only the generated root'
        )
        const written = tree(root)
        const json = await tx(['prepare', '--format', 'json'], root)
        assert.equal(json.code, 0, json.out)
        const document = JSON.parse(json.out) as {
            ok: boolean
            command: string
            entries: { id: string; status: string }[]
        }
        assert.equal(document.command, 'prepare')
        assert.deepEqual(
            document.entries.map((entry) => [entry.id, entry.status]),
            [['app', 'ok']]
        )
        assert.deepEqual(tree(root), written)
    }, 120_000)

    test('a generated root outside the project is TX0004 at the config; usage errors exit 2', async () => {
        const root = project(`\n    typegen: { output: '../outside' },`)
        const run = await tx(['prepare'], root)
        assert.equal(run.code, 1, run.out)
        assert.match(
            run.out,
            /error TX0004: typegen\.output \.\.\/outside is not inside the project root/u
        )
        assert.equal(fs.existsSync(path.join(root, '../outside')), false)
        assert.equal((await tx(['prepare', '--bogus'], root)).code, 2)
    }, 120_000)
})

describe('TX0009', () => {
    test('prepare and build warn with the line to add when the tsconfig misses env.d.ts, and still exit 0', async () => {
        const root = project()
        const tsconfig = path.join(root, 'tsconfig.json')
        fs.writeFileSync(tsconfig, '{\n    "include": ["src"]\n}\n')
        for (const command of ['prepare', 'build']) {
            const run = await tx([command], root)
            assert.equal(run.code, 0, run.out + run.err)
            assert.equal(
                run.out,
                [
                    "tsconfig.json:2:5: warning TX0009: tsconfig.json does not include .tx/env.d.ts, so TypeScript reads tailwind-x without this project's generated types",
                    'tsconfig.json:2:5: fix TX0009: Add ".tx/env.d.ts" to the "include" of tsconfig.json.',
                    'tx: 0 errors, 1 warning',
                    '',
                ].join('\n'),
                command
            )
        }
        fs.writeFileSync(
            tsconfig,
            '{\n    "include": ["src", ".tx/env.d.ts"]\n}\n'
        )
        for (const command of ['prepare', 'build'])
            assert.equal((await tx([command], root)).out, 'tx: ok\n', command)
    }, 120_000)
})

describe('tx build', () => {
    test('writes the CSS and the types of the committed revision', async () => {
        const root = project(`\n    typegen: { output: 'types-out' },`)
        const run = await tx(['build'], root)
        assert.equal(run.code, 0, run.out + run.err)
        assert.ok(fs.existsSync(path.join(root, 'dist/app.css')))
        assert.match(
            fs.readFileSync(path.join(root, 'types-out/env.d.ts'), 'utf8'),
            /readonly entryId: "app";/u
        )
        assert.equal(fs.existsSync(path.join(root, '.tx')), false)
    }, 120_000)
})
