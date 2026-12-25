import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Session } from '@tailwind-x/session'
import { edgeProject } from '@tailwind-x/testkit'
import { expect, test } from 'vitest'
import { CliProgram } from '../program.ts'

const ENTRY = '@import "tailwindcss" source(none);\n'
const source = (padding: string) =>
    `import { tx } from '@tailwind-x/core'; export const card = tx.style({ padding: '${padding}' })\n`
const program = (
    root: string,
    out: string[],
    onInterrupt?: (stop: () => void) => () => void
) =>
    new CliProgram({
        version: '0.0.0',
        cwd: root,
        env: {},
        isTTY: false,
        io: { stdout: (text) => out.push(text), stderr: () => undefined },
        startSession: (options) => Session.start(options),
        ...(onInterrupt ? { onInterrupt } : {}),
    })

interface Cycle {
    readonly ok: boolean
    readonly diagnostics: readonly { readonly code: string }[]
}
function cycles(out: readonly string[]): Cycle[] {
    return out
        .join('')
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line) as Cycle)
}
function watch(root: string, command: 'check' | 'package') {
    const out: string[] = []
    let interrupt: (() => void) | undefined
    const run = program(root, out, (stop) => {
        interrupt = stop
        return () => undefined
    }).run([
        command,
        '--watch',
        '--format',
        'json',
        ...(command === 'check' ? ['--no-cache'] : []),
    ])
    return {
        count: () => cycles(out).length,
        async cycle(n: number) {
            await expect
                .poll(() => cycles(out).length, {
                    timeout: 90_000,
                    interval: 100,
                })
                .toBeGreaterThanOrEqual(n)
            await sleep(300)
            const result = cycles(out)[n - 1]
            if (!result) throw new Error('Missing cycle')
            return result
        },
        async stop() {
            interrupt?.()
            expect(await run).toBe(0)
        },
    }
}
async function check(root: string) {
    const out: string[] = []
    await program(root, out).run(['check', '--format', 'json', '--no-cache'])
    const result = cycles(out)[0]
    if (!result) throw new Error('Missing check result')
    return { ok: result.ok, diagnostics: result.diagnostics }
}

test(
    'an absolute include admits new files and excludes unrelated files in check watch',
    { timeout: 300_000 },
    async () => {
        const root = edgeProject('4.3.5', {
            'tx.config.ts': `import path from 'node:path'; export default { entries: { app: { css: './src/app.css', include: [path.join(import.meta.dirname,'src/**/*.ts')], exclude: ['./src/excluded/**'] } } }`,
            'src/app.css': ENTRY,
            'src/main.ts': source('p-4'),
            'src/excluded/keep.ts': source('p-nope'),
        })
        const run = watch(root, 'check')
        try {
            expect((await run.cycle(1)).ok).toBe(true)
            fs.writeFileSync(
                path.join(root, 'src/excluded/keep.ts'),
                source('p-unknown')
            )
            await sleep(1000)
            expect(run.count()).toBe(1)
            const file = path.join(root, 'src/new.ts')
            fs.writeFileSync(file, source('p-nope'))
            const rejected = await run.cycle(2)
            expect({
                ok: rejected.ok,
                diagnostics: rejected.diagnostics,
            }).toEqual(await check(root))
            expect(rejected.ok).toBe(false)
            fs.writeFileSync(file, source('p-8'))
            const fixed = await run.cycle(3)
            expect({ ok: fixed.ok, diagnostics: fixed.diagnostics }).toEqual(
                await check(root)
            )
            expect(fixed.ok).toBe(true)
            fs.unlinkSync(file)
            const removed = await run.cycle(4)
            expect({
                ok: removed.ok,
                diagnostics: removed.diagnostics,
            }).toEqual(await check(root))
        } finally {
            await run.stop()
        }
    }
)

test(
    'check watch recovers an initially missing nested import on creation alone',
    { timeout: 180_000 },
    async () => {
        const root = edgeProject('4.3.5', {
            'tx.config.ts':
                'export default { entries: { app: { css: "./src/app.css", include: ["./src/**/*.ts"] } } }',
            'src/app.css': ENTRY + '@import "./nested/theme.css";\n',
            'src/main.ts': source('p-4'),
        })
        const run = watch(root, 'check')
        try {
            expect((await run.cycle(1)).ok).toBe(false)
            fs.mkdirSync(path.join(root, 'src/nested'))
            fs.writeFileSync(
                path.join(root, 'src/nested/theme.css'),
                ':root { --proof: 42; }\n'
            )
            const repaired = await run.cycle(2)
            expect(repaired.ok).toBe(true)
            expect({
                ok: repaired.ok,
                diagnostics: repaired.diagnostics,
            }).toEqual(await check(root))
        } finally {
            await run.stop()
        }
    }
)

test(
    'package watch holds its published CSS until a missing import is created',
    { timeout: 240_000 },
    async () => {
        const root = edgeProject('4.3.5', {
            'package.json':
                '{"name":"@acme/kit","version":"1.0.0","dependencies":{"@tailwind-x/runtime":"^1.0.0"}}',
            'tx.config.ts':
                'export default { entries: { app: { css: "./src/app.css", include: ["./src/**/*.ts"] } }, package: { linked: "dist/tx", precompiled: "dist/precompiled" } }',
            'src/app.css': ENTRY,
            'src/main.ts': source('p-4'),
        })
        const run = watch(root, 'package')
        const foundation = path.join(
            root,
            'dist/precompiled/.tx-source/app/foundation.css'
        )
        let settled = ''
        try {
            expect((await run.cycle(1)).ok).toBe(true)
            const before = fs.readFileSync(foundation, 'utf8')
            fs.writeFileSync(
                path.join(root, 'src/app.css'),
                ENTRY + '@import "./theme.css";\n'
            )
            expect((await run.cycle(2)).ok).toBe(false)
            expect(fs.readFileSync(foundation, 'utf8')).toBe(before)
            fs.writeFileSync(
                path.join(root, 'src/theme.css'),
                ':root { --proof: 42; }\n'
            )
            expect((await run.cycle(3)).ok).toBe(true)
            settled = fs.readFileSync(foundation, 'utf8')
            expect(settled).not.toBe(before)
            expect(settled).toContain('--proof')
        } finally {
            await run.stop()
        }
        expect(await program(root, []).run(['package'])).toBe(0)
        expect(fs.readFileSync(foundation, 'utf8')).toBe(settled)
    }
)
