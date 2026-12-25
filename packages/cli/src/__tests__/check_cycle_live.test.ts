import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Session } from '@tailwind-x/session'
import { edgeProject, linkPackage } from '@tailwind-x/testkit'
import { test } from 'vitest'
import { CliProgram } from '../program.ts'

const facade = path.resolve(import.meta.dirname, '../../../core')
const source = (padding: string) =>
    `import { tx } from '@tailwind-x/core'; const style = tx.style({ padding: '${padding}' }); export const card = tx.className(style);\n`

interface Report {
    ok: boolean
    entries: { id: string; status: string }[]
    diagnostics: { code: string; severity: string }[]
}

function project(css: string, config: boolean) {
    const root = edgeProject('4.3.5', {
        'package.json': '{"name":"app","type":"module"}',
        'tsconfig.json': '{"include":["src",".tx/env.d.ts"]}',
        'src/styles.css': css,
        'src/card.ts': source('p-4'),
        ...(config
            ? {
                  'tx.config.ts':
                      "export default { entries: { app: { css:'./src/styles.css', include:['./src/**/*.ts','./missing/**/*.ts'] } } }",
              }
            : {}),
    })
    linkPackage(root, '@tailwind-x/core', facade)
    return root
}

async function command(root: string, args: string[]) {
    const out: string[] = []
    const exit = await new CliProgram({
        version: '0.0.0',
        cwd: root,
        isTTY: false,
        io: { stdout: (text) => out.push(text), stderr: () => undefined },
        startSession: (options) => Session.start(options),
    }).run(args)
    return { exit, out: out.join('') }
}

const codes = (report: Report) =>
    report.diagnostics.map(({ code, severity }) => [code, severity])

test.each(['ENOTDIR', 'EACCES'] as const)(
    'check watch reports %s like fresh check, keeps committed CSS and retries',
    { timeout: 240_000 },
    async (fault) => {
        const root = project('@import "tailwindcss";\n', true)
        const types = path.join(root, '.tx/types')
        const schema = path.join(types, 'app/schema.d.ts')
        const card = path.join(root, 'src/card.ts')
        const out: string[] = []
        let interrupt: (() => void) | undefined
        let live: Session | undefined
        const exit = new CliProgram({
            version: '0.0.0',
            cwd: root,
            isTTY: false,
            io: { stdout: (text) => out.push(text), stderr: () => undefined },
            onInterrupt: (handler) => {
                interrupt = handler
                return () => undefined
            },
            startSession: async (options) => {
                live = await Session.start(options)
                return live
            },
        }).run(['check', '--watch', '--format', 'json'])
        const cycle = async (n: number): Promise<Report> => {
            for (let i = 0; i < 3600; i++) {
                if (out.length >= n) {
                    await sleep(200)
                    return JSON.parse(out[n - 1] ?? '')
                }
                await sleep(25)
            }
            throw new Error(`missing cycle ${n}: ${out.join('')}`)
        }
        try {
            assert.equal((await cycle(1)).ok, true)
            if (fault === 'ENOTDIR') {
                fs.rmSync(types, { recursive: true })
                fs.writeFileSync(types, 'collision')
            } else {
                fs.rmSync(schema)
                fs.chmodSync(path.dirname(schema), 0o555)
            }
            fs.writeFileSync(card, source('p-5'))
            const rejected = await cycle(2)
            const fresh = await command(root, ['check', '--format', 'json'])
            const expected: Report = JSON.parse(fresh.out)
            assert.equal(fresh.exit, 1)
            assert.equal(rejected.ok, false)
            assert.deepEqual(codes(rejected), codes(expected))
            assert.ok(codes(rejected).some(([code]) => code === 'TX0004'))
            assert.ok(codes(rejected).some(([code]) => code === 'TX0010'))
            assert.deepEqual(
                rejected.entries.map(({ id, status }) => [id, status]),
                expected.entries.map(({ id, status }) => [id, status])
            )
            assert.match(live?.css('app') ?? '', /\.p-5\b/u)
            if (fault === 'ENOTDIR') fs.rmSync(types)
            else fs.chmodSync(path.dirname(schema), 0o755)
            fs.writeFileSync(card, source('p-6'))
            assert.equal((await cycle(3)).ok, true)
            assert.ok(fs.existsSync(path.join(types, 'app/schema.d.ts')))
        } finally {
            if (fault === 'EACCES' && fs.existsSync(path.dirname(schema)))
                fs.chmodSync(path.dirname(schema), 0o755)
            interrupt?.()
            assert.equal(await exit, 0)
        }
    }
)

test.each([
    ['active', '@import "tailwindcss";\n/* unclosed', 0],
    ['inert', '/* @import "tailwindcss";', 1],
] as const)(
    'init preserves an unparseable %s stylesheet and reports uncertain import detection',
    { timeout: 180_000 },
    async (_name, css, expectedExit) => {
        const root = project(css, true)
        const before = await command(root, ['check', '--format', 'json'])
        assert.equal(before.exit, expectedExit, before.out)
        fs.rmSync(path.join(root, 'tx.config.ts'))
        const init = await command(root, ['init'])
        assert.equal(init.exit, 0, init.out)
        assert.equal(
            fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8'),
            css
        )
        assert.match(init.out, /could not determine.*Tailwind import/u)
        const after = await command(root, ['check', '--format', 'json'])
        assert.equal(after.exit, expectedExit, after.out)
    }
)

test.each([
    ['comment', '/* @import "tailwindcss"; */\nbody { margin: 0; }\n', false],
    ['string', 'body { content: \'@import "tailwindcss";\'; }\n', false],
    ['other import', '@import "data:text/css,body%7Bmargin:0%7D";\n', false],
    [
        'active',
        "@import 'tailwindcss' source(none);\nbody { margin: 0; }\n",
        true,
    ],
] as const)(
    'init recognizes the %s stylesheet by active import syntax, then real check accepts p-4',
    { timeout: 120_000 },
    async (_name, css, active) => {
        const root = project(css, false)
        // An ordinary local import is not a Tailwind import.
        const initial = css.replace(
            'data:text/css,body%7Bmargin:0%7D',
            './other.css'
        )
        fs.writeFileSync(path.join(root, 'src/styles.css'), initial)
        fs.writeFileSync(
            path.join(root, 'src/other.css'),
            'body { margin: 0; }\n'
        )
        assert.equal((await command(root, ['init'])).exit, 0)
        assert.equal(
            fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8'),
            active ? initial : '@import "tailwindcss";\n' + initial
        )
        const check = await command(root, ['check', '--format', 'json'])
        assert.equal(check.exit, 0, check.out)
        fs.rmSync(path.join(root, 'tx.config.ts'))
        assert.equal((await command(root, ['init'])).exit, 0)
        assert.equal(
            fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8'),
            active ? initial : '@import "tailwindcss";\n' + initial
        )
    }
)
