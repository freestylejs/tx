/**
 * `tx check --watch` through the real session on both Tailwind edges (integrations guide, "Checking on every change"):
 * each cycle prints the whole current state (one schema-valid JSON document per cycle, or the line layout with the
 * cycle in its summary); a source edit, a fix, an added and a removed module are cycles of the same session; a config
 * change restarts it; the interrupt ends the loop with exit 0. An app whose linked library has no index yet (a cleaned
 * `dist`) fails with TX1602 and checks again when the library's first `tx package` writes it.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Session } from '@tailwind-x/session'
import { type Edge, edgeProject, linkPackage } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'
import { schemaErrors } from './support/schema.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const config = (legacy: boolean) => `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: ['./src/**/*.ts'${legacy ? ", './legacy/**/*.ts'" : ''}],
        output: './dist/app.css',
      },
    },
}
`
const card = (padding: string) =>
    `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: '${padding}' })\n`

interface Cycle {
    cycle: number
    ok: boolean
    diagnostics: { code: string; location?: { file: string } }[]
}

/** Runs `tx check --watch` until `stop()`; `out` collects stdout as it comes. */
function watch(root: string, format: 'json' | 'line') {
    const out: string[] = []
    let stop: (() => void) | null = null
    const exit = new CliProgram({
        version: '0.0.0',
        io: { stdout: (text) => out.push(text), stderr: () => undefined },
        cwd: root,
        isTTY: false,
        onInterrupt: (handler) => {
            stop = handler
            return () => undefined
        },
        startSession: (options) => Session.start(options),
    }).run(['check', '--watch', '--format', format])
    const cycles = (): Cycle[] =>
        out
            .join('')
            .split('\n')
            .filter((line) => line.length > 0)
            .map((line) => {
                const document = JSON.parse(line)
                assert.deepEqual(schemaErrors(document), [], line)
                return document as Cycle
            })
    /** Waits until `count` cycles printed; returns the last. */
    const cycle = async (count: number): Promise<Cycle> => {
        for (let waited = 0; waited < 90_000; waited += 25) {
            const all = cycles()
            if (all.length >= count) return all[count - 1]!
            await sleep(25)
        }
        throw new Error(`no cycle ${count}: ${out.join('')}`)
    }
    const text = async (pattern: RegExp) => {
        for (let waited = 0; waited < 90_000; waited += 25) {
            if (pattern.test(out.join(''))) return out.join('')
            await sleep(25)
        }
        throw new Error(`no ${pattern}: ${out.join('')}`)
    }
    return {
        cycle,
        text,
        stop: async () => {
            assert.ok(stop, 'the watch installed its interrupt')
            stop()
            return exit
        },
    }
}

const codes = (cycle: Cycle) =>
    cycle.diagnostics.map((d) => `${d.code}@${d.location?.file}`)

for (const edge of EDGES)
    describe(`tx check --watch on Tailwind ${edge}`, () => {
        test(
            'cycles of one session: an edit, a fix, a module added and removed; a config change restarts; Ctrl-C exits 0',
            { timeout: 300_000 },
            async () => {
                const root = edgeProject(edge, {
                    'tx.config.ts': config(true),
                    'src/styles.css': '@import "tailwindcss";\n',
                    'src/card.ts': card('p-4'),
                })
                const at = (file: string) => path.join(root, file)
                const run = watch(root, 'json')
                const first = await run.cycle(1)
                assert.equal(first.cycle, 1)
                assert.equal(first.ok, true)
                assert.deepEqual(codes(first), ['TX0010@tx.config.ts'])

                fs.writeFileSync(at('src/card.ts'), card('p-nope'))
                const broken = await run.cycle(2)
                assert.equal(broken.ok, false)
                assert.deepEqual(codes(broken), [
                    'TX0010@tx.config.ts',
                    'TX1202@src/card.ts',
                ])

                fs.writeFileSync(at('src/card.ts'), card('p-6'))
                assert.deepEqual(codes(await run.cycle(3)), [
                    'TX0010@tx.config.ts',
                ])

                fs.writeFileSync(at('src/extra.ts'), card('px-nope'))
                const added = await run.cycle(4)
                assert.deepEqual(codes(added), [
                    'TX0010@tx.config.ts',
                    'TX1202@src/extra.ts',
                ])

                fs.rmSync(at('src/extra.ts'))
                assert.equal((await run.cycle(5)).ok, true)

                // The config: the session restarts, and the whole state is reported again.
                fs.writeFileSync(at('tx.config.ts'), config(false))
                const restarted = await run.cycle(6)
                assert.deepEqual(codes(restarted), [])
                assert.equal(restarted.ok, true)

                assert.equal(await run.stop(), 0)
                assert.equal(
                    fs.existsSync(at('dist')),
                    false,
                    'no build output'
                )
            }
        )

        test(
            'the line layout: the cycle in the summary',
            { timeout: 300_000 },
            async () => {
                const root = edgeProject(edge, {
                    'tx.config.ts': config(false),
                    'src/styles.css': '@import "tailwindcss";\n',
                    'src/card.ts': card('p-4'),
                })
                const run = watch(root, 'line')
                await run.text(/^tx: cycle 1: ok\n$/u)
                fs.writeFileSync(path.join(root, 'src/card.ts'), card('p-nope'))
                const text = await run.text(
                    /tx: cycle 2: 1 error, 0 warnings\n$/u
                )
                assert.match(
                    text,
                    /^tx: cycle 1: ok\nsrc\/card\.ts:3:\d+: error TX1202: /u
                )
                assert.equal(await run.stop(), 0)
            }
        )
    })

for (const edge of EDGES)
    describe(`tx check --watch before a linked library's first index, Tailwind ${edge}`, () => {
        test(
            "the library's first tx package is a cycle: TX1602, then ok",
            { timeout: 300_000 },
            async () => {
                const library = edgeProject(edge, {
                    'package.json': JSON.stringify({
                        name: '@acme/kit',
                        version: '1.0.0',
                        txManifest: 'dist/tx/app.txm',
                    }),
                    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'] } }, package: { linked: 'dist/tx' } }\n`,
                    'src/styles.css': '@import "tailwindcss";\n',
                    'src/card.ts': card('p-6'),
                })
                const app = edgeProject(edge, {
                    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'] } }, packages: ['@acme/kit'], trust: { packageAllowlist: ['@acme/kit'] } }\n`,
                    'src/styles.css': '@import "tailwindcss";\n',
                    'src/app.ts': `import { card } from '@acme/kit'\nexport const shown = card\n`,
                })
                linkPackage(app, '@acme/kit', library)
                const run = watch(app, 'json')
                const first = await run.cycle(1)
                assert.equal(first.ok, false)
                assert.deepEqual(
                    first.diagnostics.map((item) => item.code),
                    ['TX1602']
                )
                const out: string[] = []
                const packaged = await new CliProgram({
                    version: '0.0.0',
                    io: {
                        stdout: (text) => out.push(text),
                        stderr: (text) => out.push(text),
                    },
                    cwd: library,
                    isTTY: false,
                    startSession: (options) => Session.start(options),
                }).run(['package'])
                assert.equal(packaged, 0, out.join(''))
                const second = await run.cycle(2)
                assert.equal(second.ok, true, JSON.stringify(second))
                assert.equal(await run.stop(), 0)
            }
        )
    })
