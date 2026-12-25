import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { InputMatcher, Session } from '@tailwind-x/session'
import { edgeProject, linkPackage } from '@tailwind-x/testkit'
import { expect, test } from 'vitest'
import type { TxDiagnostic } from '@tailwind-x/model'

const BIN = fileURLToPath(new URL('../../../core/dist/bin.js', import.meta.url))
const config = (dir: string) =>
    'export default { entries: { app: { css: "./app.css", include: ["./' +
    dir +
    '/**/*.ts"] } } }\n'
const paths = (target: string) =>
    JSON.stringify({
        compilerOptions: {
            module: 'ESNext',
            moduleResolution: 'Bundler',
            paths: { '@design': ['./src/' + target + '.ts'] },
        },
    })
interface Report {
    readonly ok: boolean
    readonly cycle?: number
    readonly diagnostics: readonly TxDiagnostic[]
    readonly explain?: unknown
}

function cli(root: string, watch = false) {
    const child = spawn(
        process.execPath,
        [
            BIN,
            'check',
            '--no-cache',
            '--format',
            'json',
            '--explain',
            'p-8',
            ...(watch ? ['--watch'] : []),
        ],
        { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (bytes: Buffer) => {
        stdout += bytes.toString()
    })
    child.stderr.on('data', (bytes: Buffer) => {
        stderr += bytes.toString()
    })
    const done = new Promise<number | null>((resolve, reject) => {
        child.once('error', reject)
        child.once('close', resolve)
    })
    const reports = (): Report[] =>
        stdout
            .split('\n')
            .filter((line) => line.startsWith('{') && line.endsWith('}'))
            .map((line) => JSON.parse(line) as Report)
    return {
        done,
        reports,
        async cycle(n: number, timeout = 90_000) {
            await expect
                .poll(
                    () => {
                        if (child.exitCode !== null)
                            throw new Error(stderr || stdout)
                        return reports().find((report) => report.cycle === n)
                            ?.cycle
                    },
                    { timeout, interval: 100 }
                )
                .toBe(n)
            await sleep(1000)
            return reports().find((report) => report.cycle === n)
        },
        async stop() {
            child.kill('SIGINT')
            expect(await done).toBe(0)
        },
    }
}

async function oneShot(root: string, code: number) {
    const run = cli(root)
    expect(await run.done).toBe(code)
    return run.reports()[0]
}

test('the public check watcher repairs a rejected config successor on its resolver metadata event alone', async () => {
    const root = edgeProject('4.3.5', {
        'package.json':
            '{"name":"rejected-alias","type":"module","version":"1.0.0"}',
        'tx.config.ts': config('legacy'),
        'app.css': '@import "tailwindcss" source(none);\n',
        'legacy/main.ts': 'export const classes = "p-4"\n',
        'tsconfig.json': paths('old'),
        'src/old.ts': 'export const retired = 1\n',
        'src/new.ts':
            'import { tx } from "@tailwind-x/core"; export const card = tx.style({ padding: "p-8" });\n',
        'src/consumer.ts':
            'import { tx } from "@tailwind-x/core"; import { card } from "@design"; export const shown = tx.className(card);\n',
    })
    const alias = path.join(root, 'tsconfig.json')
    const watch = cli(root, true)
    try {
        expect((await watch.cycle(1))?.ok).toBe(true)
        const active = await Session.start({
            root,
            css: 'checked',
            store: 'bypass',
        })
        try {
            await active.apply([])
            expect(new InputMatcher(active.watchPlan()).admits(alias)).toBe(
                false
            )
            const before = active.css('app')
            fs.writeFileSync(path.join(root, 'tx.config.ts'), config('src'))
            const rejected = await watch.cycle(2)
            expect(rejected?.ok).toBe(false)
            expect(rejected?.diagnostics.map(({ code }) => code)).toContain(
                'TX1006'
            )
            expect(rejected?.diagnostics).toEqual(
                (await oneShot(root, 1))?.diagnostics
            )
            const candidate = await Session.start({
                root,
                css: 'checked',
                store: 'bypass',
            })
            let planned: boolean
            try {
                const revision = await candidate.build()
                expect(
                    revision.entries
                        .get('app')
                        ?.resolutionReads.map((read) => read.path)
                ).toContain(alias)
                planned = new InputMatcher(candidate.watchPlan()).admits(alias)
                expect(candidate.current).toBeNull()
            } finally {
                await candidate.dispose()
            }
            expect(active.css('app')).toBe(before)
            fs.writeFileSync(path.join(root, 'unrelated.txt'), 'not an input')
            await sleep(1000)
            expect(watch.reports()).toHaveLength(2)
            fs.writeFileSync(alias, paths('new'))
            const fresh = await oneShot(root, 0)
            // Check membership after the repair attempt, so the original defect also exercises the native watcher.
            const accepted = await watch.cycle(3, 20_000)
            expect(planned).toBe(true)
            expect(accepted?.ok).toBe(true)
            expect(accepted?.diagnostics).toEqual(fresh?.diagnostics)
            expect(accepted?.explain).toEqual(fresh?.explain)
        } finally {
            await active.dispose()
        }
    } finally {
        await watch.stop()
    }
}, 240_000)

test('the public check watcher repairs workspace exports through the package link and drops obsolete attempts', async () => {
    const manifest = (name: string, target: string) =>
        JSON.stringify({
            name,
            type: 'module',
            exports: { '.': './' + target + '.ts' },
        })
    const consumer = (name: string) =>
        'import { tx } from "@tailwind-x/core"; import { card } from "' +
        name +
        '"; export const shown = tx.className(card);\n'
    const root = edgeProject('4.3.5', {
        'package.json': '{"name":"workspace-exports","type":"module"}',
        'tx.config.ts': config('legacy'),
        'app.css': '@import "tailwindcss" source(none);\n',
        'legacy/main.ts': 'export const raw = "p-4"\n',
        'workspace/a/package.json': manifest('@proof/a', 'old'),
        'workspace/b/package.json': manifest('@proof/b', 'old'),
        'workspace/a/old.ts': 'export const retired = 1\n',
        'workspace/b/old.ts': 'export const retired = 2\n',
        'workspace/b/new.ts':
            'import { tx } from "@tailwind-x/core"; export const card = tx.style({ padding: "p-8" });\n',
        'src/consumer.ts': consumer('@proof/a'),
    })
    const at = (file: string) => path.join(root, file)
    linkPackage(root, '@proof/a', at('workspace/a'))
    linkPackage(root, '@proof/b', at('workspace/b'))
    const watch = cli(root, true)
    try {
        expect((await watch.cycle(1))?.ok).toBe(true)
        fs.writeFileSync(
            at('tx.config.ts'),
            'export default { entries: { app: { css: "./app.css", include: ["./src/**/*.ts", "./workspace/**/*.ts"] } } }'
        )
        const first = await watch.cycle(2)
        expect(first?.ok).toBe(false)
        expect(first?.diagnostics).toEqual(
            (await oneShot(root, 1))?.diagnostics
        )
        fs.writeFileSync(at('unrelated.txt'), 'not an input')
        await sleep(1500)
        expect(watch.reports()).toHaveLength(2)
        fs.writeFileSync(at('src/consumer.ts'), consumer('@proof/b'))
        const second = await watch.cycle(3)
        expect(second?.ok).toBe(false)
        expect(second?.diagnostics).toEqual(
            (await oneShot(root, 1))?.diagnostics
        )
        fs.appendFileSync(at('workspace/a/package.json'), '\n')
        await sleep(1500)
        expect(watch.reports()).toHaveLength(3)
        fs.writeFileSync(
            at('node_modules/@proof/b/package.json'),
            manifest('@proof/b', 'new')
        )
        const accepted = await watch.cycle(4)
        const fresh = await oneShot(root, 0)
        expect(accepted?.ok).toBe(true)
        expect(accepted?.diagnostics).toEqual(fresh?.diagnostics)
        expect(accepted?.explain).toEqual(fresh?.explain)
        expect(watch.reports()).toHaveLength(4)
    } finally {
        await watch.stop()
    }
}, 300_000)
