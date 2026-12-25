/**
 * `tx build` through the real session and children (live tier): the committed output and `--verbose` stage lines
 * (I15) on Tailwind 4.0.0 and 4.3.5; the report formats and exit codes of the CLI reference, `--entry` and config
 * errors on 4.3.5.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Session } from '@tailwind-x/session'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'

const CONFIG = `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: ['./src/**/*.ts'],
        output: './dist/app.css',
      },
    },
}
`

function projectWith(card: string, edge: Edge = '4.3.5'): string {
    return edgeProject(edge, {
        'tx.config.ts': CONFIG,
        'src/styles.css': '@import "tailwindcss";\n',
        'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: '${card}' })\n`,
    })
}

async function tx(
    args: readonly string[],
    cwd: string,
    env: Record<string, string> = {}
) {
    const out: string[] = []
    const err: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => err.push(text),
        },
        cwd,
        env,
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(args)
    return { code, out: out.join(''), err: err.join('') }
}

describe('tx build', () => {
    test.each(['4.0.0', '4.3.5'] as const)(
        'on %s: commits the CSS and reports ok; --verbose stage lines sum to at most the total',
        async (edge) => {
            const root = projectWith('p-4', edge)
            const run = await tx(['build', '--verbose'], root)
            assert.equal(run.code, 0, run.out + run.err)
            assert.equal(run.out, 'tx: ok\n')
            assert.match(
                fs.readFileSync(path.join(root, 'dist/app.css'), 'utf8'),
                /\.p-4/u
            )
            const stages = [
                ...run.err.matchAll(/^tx: stage .+? ([\d.]+) ms/gmu),
            ].map((match) => Number(match[1]))
            const total = Number(/^tx: total ([\d.]+) ms$/mu.exec(run.err)![1])
            assert.ok(stages.length >= 6, run.err)
            assert.ok(
                stages.reduce((sum, ms) => sum + ms, 0) <=
                    total + 0.1 * stages.length,
                run.err
            )
        },
        120_000
    )

    test('a class Tailwind does not take fails with its location and writes nothing (line and json)', async () => {
        const root = projectWith('p-nope')
        const line = await tx(['build'], root)
        assert.equal(line.code, 1)
        assert.match(line.out, /^src\/card\.ts:3:\d+: error TX1202: /mu)
        assert.match(line.out, /\ntx: 1 error, 0 warnings\n$/u)
        assert.equal(fs.existsSync(path.join(root, 'dist/app.css')), false)

        const json = await tx(['build', '--format', 'json'], root)
        assert.equal(json.code, 1)
        const document = JSON.parse(json.out) as {
            ok: boolean
            command: string
            diagnostics: {
                code: string
                severity: string
                location: { file: string }
            }[]
        }
        assert.equal(document.ok, false)
        assert.equal(document.command, 'build')
        assert.deepEqual(
            document.diagnostics.map((d) => [
                d.code,
                d.severity,
                d.location.file,
            ]),
            [['TX1202', 'error', 'src/card.ts']]
        )
        const fromEnv = await tx(['build'], root, { TX_FORMAT: 'json' })
        assert.equal(JSON.parse(fromEnv.out).ok, false)
    }, 120_000)

    test('usage errors exit 2; an unknown entry and a missing config are TX0001 at the config file', async () => {
        const root = projectWith('p-4')
        const xml = await tx(['build', '--format', 'xml'], root)
        assert.equal(xml.code, 2)
        assert.match(
            xml.err,
            /--format xml is not a format; use pretty, line or json/u
        )
        assert.equal((await tx(['build', '--bogus'], root)).code, 2)

        const entry = await tx(['build', '--entry', 'nope'], root)
        assert.equal(entry.code, 1)
        assert.match(
            entry.out,
            /^tx\.config\.ts: error TX0001: unknown entry nope$/mu
        )
        assert.match(
            entry.out,
            /^tx\.config\.ts: fix TX0001: Use one of: app\.$/mu
        )

        fs.rmSync(path.join(root, 'tx.config.ts'))
        const missing = await tx(['build'], root)
        assert.equal(missing.code, 1)
        assert.match(
            missing.out,
            /tx\.config\.ts:1:1: error TX0001: tx\.config\.ts is missing/u
        )
    }, 120_000)
})
