/**
 * The real resolver child (architecture §6, §9, invariant I10): its kinds, its explicit environment (NODE_PATH never
 * resolves Tailwind), the host flags it never receives, and containment of a resolution blocked in a system call.
 */
import { execFile, execFileSync } from 'node:child_process'
import {
    closeSync,
    constants,
    openSync,
    readdirSync,
    readlinkSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, onTestFinished, test } from 'vitest'
import {
    ChildResolverClient,
    ResolverUnavailableError,
    type ResolverLaunch,
} from '../index.ts'
import { json, packageFiles, workspace } from './support/workspace.ts'

const run = promisify(execFile)
const DEADLINE_MS = 10_000

function client(
    options: ConstructorParameters<typeof ChildResolverClient>[0] = {}
): ChildResolverClient {
    const created = new ChildResolverClient({
        deadlineMs: DEADLINE_MS,
        ...options,
    })
    onTestFinished(() => created.close())
    return created
}

const TAILWIND = (directory: string) =>
    packageFiles(
        directory,
        {
            name: 'tailwindcss',
            version: '4.3.3',
            exports: {
                '.': {
                    style: './index.css',
                    types: './dist/lib.d.mts',
                    import: './dist/lib.mjs',
                    require: './dist/lib.js',
                },
                './theme.css': { style: './theme.css' },
                './package.json': './package.json',
            },
        },
        {
            'index.css': '',
            'theme.css': '',
            'dist/lib.mjs': '',
            'dist/lib.js': '',
        }
    )

describe('kinds', () => {
    test('provider, package, stylesheet and source each follow their own rules', async () => {
        const root = workspace({
            ...TAILWIND('node_modules/tailwindcss'),
            ...packageFiles(
                'node_modules/custom',
                {
                    name: 'custom',
                    exports: {
                        '.': {
                            zz: './zz.js',
                            import: './custom.mjs',
                            default: './custom.js',
                        },
                    },
                },
                { 'zz.js': '', 'custom.mjs': '', 'custom.js': '' }
            ),
            'src/app.css': '',
            'src/theme.css': '',
            'src/app.ts': '',
            'src/util.ts': '',
        })
        const css = path.join(root, 'src/app.css')
        const answers = await client().resolve([
            { kind: 'provider', specifier: 'tailwindcss', from: root },
            { kind: 'stylesheet', specifier: 'tailwindcss', from: css },
            {
                kind: 'stylesheet',
                specifier: 'tailwindcss/theme.css',
                from: css,
            },
            { kind: 'stylesheet', specifier: './theme.css', from: css },
            {
                kind: 'package',
                specifier: 'custom',
                from: path.join(root, 'src/app.ts'),
            },
            {
                kind: 'source',
                specifier: './util.js',
                from: path.join(root, 'src/app.ts'),
            },
            {
                kind: 'package',
                specifier: 'missing',
                from: path.join(root, 'src/app.ts'),
            },
        ])
        const files = answers.map((answer) =>
            answer.status === 'resolved'
                ? path.relative(root, answer.path)
                : null
        )
        expect(files).toEqual([
            'node_modules/tailwindcss/dist/lib.mjs',
            'node_modules/tailwindcss/index.css',
            'node_modules/tailwindcss/theme.css',
            'src/theme.css',
            'node_modules/custom/custom.mjs',
            'src/util.ts',
            null,
        ])
        expect(answers[0]).toMatchObject({
            packageJsonPath: path.join(
                root,
                'node_modules/tailwindcss/package.json'
            ),
        })
    })

    test('a batch sees files created after the previous batch', async () => {
        const root = workspace({ 'src/app.ts': '' })
        const from = path.join(root, 'src/app.ts')
        const resolver = client()
        expect(
            (
                await resolver.resolve([
                    { kind: 'source', specifier: './later', from },
                ])
            )[0]!.status
        ).toBe('not-found')
        writeFileSync(path.join(root, 'src/later.ts'), '')
        expect(
            (
                await resolver.resolve([
                    { kind: 'source', specifier: './later', from },
                ])
            )[0]!.status
        ).toBe('resolved')
        expect(resolver.spawnCount).toBe(1)
    })
})

describe('environment', () => {
    // Under a pnpm bin shim NODE_PATH points at the virtual store, which holds a transitive Tailwind
    // that no bundler host can resolve from the project root.
    test('Tailwind only transitive with NODE_PATH at the store: not resolved, and the child never sees NODE_PATH', async () => {
        const store = 'node_modules/.pnpm/node_modules'
        const root = workspace({
            'package.json': json({ name: 'app', private: true }),
            ...TAILWIND(
                'node_modules/.pnpm/tailwindcss@4.3.3/node_modules/tailwindcss'
            ),
            ...TAILWIND(`${store}/tailwindcss`),
        })
        const env = {
            ...process.env,
            NODE_PATH: path.join(root, store),
            NODE_OPTIONS: '--conditions=leak',
        }
        // Node itself would take it from NODE_PATH: the trap is real.
        const { stdout } = await run(
            process.execPath,
            ['-e', 'console.log(require.resolve("tailwindcss"))'],
            { cwd: root, env }
        )
        expect(stdout.trim()).toBe(
            path.join(root, store, 'tailwindcss/dist/lib.js')
        )
        const launches: ResolverLaunch[] = []
        const resolver = client({ env, cwd: root })
        const recording = client({
            env,
            cwd: root,
            startProcess: (launch) => {
                launches.push(launch)
                throw new Error('recorded')
            },
        })
        await expect(
            recording.resolve([
                { kind: 'provider', specifier: 'tailwindcss', from: root },
            ])
        ).rejects.toThrow(ResolverUnavailableError)
        expect(Object.keys(launches[0]!.env).toSorted()).toEqual(
            ['HOME', 'NODE_COMPILE_CACHE', 'PATH', 'TMPDIR'].filter(
                (key) => process.env[key] !== undefined
            )
        )
        const [answer] = await resolver.resolve([
            { kind: 'provider', specifier: 'tailwindcss', from: root },
        ])
        expect(answer!.status).toBe('not-found')
    })
})

describe('host flags', () => {
    const customRoot = () =>
        workspace(
            packageFiles(
                'node_modules/custom',
                {
                    name: 'custom',
                    exports: { '.': { zz: './zz.js', import: './custom.mjs' } },
                },
                { 'zz.js': '', 'custom.mjs': '' }
            )
        )

    // main current_resolution.test.ts: each would make Node wait for a debugger, run host code, or refuse the child's
    // --eval; the -C condition beside them still applies.
    test.each([
        ['inspector that waits', ['--inspect-brk=0', '-C', 'zz']],
        ['inspector port', ['--inspect-port', '0', '--inspect=0', '-C', 'zz']],
        ['test runner', ['--test', '--test-reporter=spec', '-C', 'zz']],
        ['watcher', ['--watch', '--watch-path', '.', '-C', 'zz']],
        ['evaluated script', ['--eval', 'process.exit(7)', '-C', 'zz']],
        ['printed script', ['-p', 'process.exit(7)', '-C', 'zz']],
        ['input format joined', ['--input-type=module', '-C', 'zz']],
        ['input format separate', ['--input-type', 'module', '-C', 'zz']],
        [
            'import hook',
            [
                '--import',
                'data:text/javascript,process.exit(7)',
                '--conditions=zz',
            ],
        ],
        ['preload', ['--require', '/no/such/preload.cjs', '-C', 'zz']],
        ['env file', ['--env-file=/no/such/.env', '-C', 'zz']],
    ])('the child never receives a host %s', async (_, flags) => {
        const root = customRoot()
        const [answer] = await client({ execArgv: () => flags }).resolve([
            {
                kind: 'package',
                specifier: 'custom',
                from: path.join(root, 'index.mjs'),
            },
        ])
        expect(answer).toMatchObject({
            status: 'resolved',
            path: path.join(root, 'node_modules/custom/zz.js'),
        })
    })

    test('a child that exits at start rejects with TX1810, its exit code and its stderr', async () => {
        const root = customRoot()
        const failure = await client({ execArgv: () => ['--no-such-flag'] })
            .resolve([
                {
                    kind: 'package',
                    specifier: 'custom',
                    from: path.join(root, 'index.mjs'),
                },
            ])
            .then(
                () => undefined,
                (error: unknown) => error
            )
        expect(failure).toBeInstanceOf(ResolverUnavailableError)
        expect((failure as ResolverUnavailableError).code).toBe('TX1810')
        expect((failure as Error).message).toMatch(
            /the resolver child exited with code 9: .*bad option: --no-such-flag \(resolving "custom" from /u
        )
    })
})

/** Opens the FIFO for writing without blocking: true when a reader was blocked in open(2), which this releases. */
function releaseReader(fifo: string): boolean {
    try {
        closeSync(openSync(fifo, constants.O_WRONLY | constants.O_NONBLOCK))
        return true
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENXIO') return false
        throw error
    }
}

function stalledRoot(): { root: string; fifo: string } {
    const root = workspace({
        'node_modules/stalled/index.js': '',
        'probe.mjs': '',
    })
    const fifo = path.join(root, 'node_modules/stalled/package.json')
    execFileSync('mkfifo', [fifo])
    onTestFinished(() => {
        releaseReader(fifo)
    })
    return { root, fifo }
}

/**
 * The processes still working in `root` (Linux: `/proc/<pid>/cwd`), awaited until there are none or `ms` pass; `null`
 * where `/proc` cannot tell. A SIGKILLed child dies asynchronously: on a loaded machine it can outlive its parent by a
 * scheduling delay, so the test waits for it rather than opening its FIFO (which would release a reader that was
 * never killed).
 */
async function processesLeftIn(
    root: string,
    ms = 5000
): Promise<number[] | null> {
    if (process.platform !== 'linux') return null
    const real = realpathSync(root)
    const left = () =>
        readdirSync('/proc')
            .filter((pid) => /^\d+$/u.test(pid))
            .filter((pid) => {
                try {
                    return readlinkSync(`/proc/${pid}/cwd`) === real
                } catch {
                    return false
                }
            })
            .map(Number)
    const until = Date.now() + ms
    let found = left()
    while (found.length > 0 && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        found = left()
    }
    return found
}

const STALL_DEADLINE_MS = 1000

describe('containment (I10)', () => {
    // main current_resolution.test.ts:462: Node's resolver and oxc-resolver both read `node_modules/stalled/package.json`,
    // a FIFO with no writer, so open(2) blocks as on a stalled network or FUSE mount.
    test('a resolution blocked in a system call fails with TX1810 within its deadline, and the child is killed', async () => {
        const { root, fifo } = stalledRoot()
        const resolver = client({ deadlineMs: STALL_DEADLINE_MS })
        await resolver.start()
        const started = performance.now()
        const failure = await resolver
            .resolve([
                {
                    kind: 'package',
                    specifier: 'stalled',
                    from: path.join(root, 'probe.mjs'),
                },
            ])
            .then(
                () => undefined,
                (error: unknown) => error
            )
        const elapsed = performance.now() - started
        expect(failure).toBeInstanceOf(ResolverUnavailableError)
        expect((failure as Error).message).toMatch(
            new RegExp(
                `no answer within ${STALL_DEADLINE_MS} ms.*"stalled"`,
                'u'
            )
        )
        expect(elapsed).toBeLessThanOrEqual(STALL_DEADLINE_MS + 1000)
        await new Promise((resolve) => setTimeout(resolve, 200))
        expect(releaseReader(fifo)).toBe(false)
        // The next batch spawns a fresh child, which answers once the file system does.
        rmSync(fifo)
        writeFileSync(fifo, json({ name: 'stalled', main: 'index.js' }))
        const [answer] = await resolver.resolve([
            {
                kind: 'package',
                specifier: 'stalled',
                from: path.join(root, 'probe.mjs'),
            },
        ])
        expect(answer).toMatchObject({
            status: 'resolved',
            path: path.join(root, 'node_modules/stalled/index.js'),
        })
        expect(resolver.spawnCount).toBe(2)
    })

    // The command's own process exits too: nothing it holds waits on the blocked child. The host loads the client's
    // source directly under Node's type stripping.
    test('a host that hits the stall reports TX1810 and exits', async () => {
        const { root, fifo } = stalledRoot()
        const clientUrl = pathToFileURL(
            path.join(
                path.dirname(fileURLToPath(import.meta.url)),
                '..',
                'resolver_client.ts'
            )
        ).href
        const host = [
            'const { ChildResolverClient } = await import(process.env.TX_CLIENT_URL)',
            'const client = new ChildResolverClient({ deadlineMs: Number(process.env.TX_DEADLINE_MS) })',
            'const started = performance.now()',
            'try {',
            "    console.log(JSON.stringify({ answered: await client.resolve([{ kind: 'package', specifier: 'stalled', from: process.cwd() + '/probe.mjs' }]) }))",
            '} catch (error) {',
            '    console.log(JSON.stringify({ code: error.code, message: error.message, ms: Math.round(performance.now() - started) }))',
            '    process.exitCode = 1',
            '} finally {',
            '    client.close()',
            '}',
        ].join('\n')
        const outcome = await run(
            process.execPath,
            ['--input-type=module', '-e', host],
            {
                cwd: root,
                timeout: 15_000,
                killSignal: 'SIGKILL',
                env: {
                    ...process.env,
                    NODE_OPTIONS: '',
                    TX_CLIENT_URL: clientUrl,
                    TX_DEADLINE_MS: String(STALL_DEADLINE_MS),
                },
            }
        ).then(
            ({ stdout }) => ({ stdout, code: 0, killed: false }),
            (error: { stdout?: string; code?: number; killed?: boolean }) => ({
                stdout: error.stdout ?? '',
                code: error.code,
                killed: error.killed === true,
            })
        )
        expect(
            outcome.killed,
            `the host did not exit; it printed ${JSON.stringify(outcome.stdout)}`
        ).toBe(false)
        const report = JSON.parse(
            outcome.stdout.trim().split('\n').at(-1)!
        ) as { code?: string; message?: string; ms?: number }
        expect(report.code).toBe('TX1810')
        expect(report.ms).toBeLessThanOrEqual(STALL_DEADLINE_MS + 1000)
        expect(outcome.code).toBe(1)
        // Nothing of the command outlives it: no process left in the project, and no reader on the FIFO.
        expect((await processesLeftIn(root)) ?? []).toEqual([])
        expect(releaseReader(fifo)).toBe(false)
    }, 30_000)
})
