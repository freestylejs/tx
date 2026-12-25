/** The client's settlement rules over an injected child: every batch settles exactly once, by answer or by TX1810. */
import { describe, expect, test } from 'vitest'
import {
    ChildResolverClient,
    ResolverUnavailableError,
    type BatchMessage,
    type ChildMessage,
    type ResolveRequest,
    type ResolverLaunch,
    type ResolverProcess,
} from '../index.ts'
import { resolutionFlags, withoutWithheldFlags } from '../node_flags.ts'

class FakeChild implements ResolverProcess {
    readonly sent: BatchMessage[] = []
    stopped = false
    failSends = false
    #message: ((message: ChildMessage) => void) | undefined
    #error: ((error: unknown) => void) | undefined
    #exit: ((detail: string) => void) | undefined

    send(message: BatchMessage, failed: (error: unknown) => void): void {
        if (this.failSends) return failed(new Error('EPIPE'))
        this.sent.push(message)
    }
    onMessage(listener: (message: ChildMessage) => void): void {
        this.#message = listener
    }
    onError(listener: (error: unknown) => void): void {
        this.#error = listener
    }
    onExit(listener: (detail: string) => void): void {
        this.#exit = listener
    }
    stop(): void {
        this.stopped = true
    }
    ready(): void {
        this.#message?.({ format: 1, type: 'ready' })
    }
    answer(id: number, count: number): void {
        const answers = Array.from({ length: count }, (_, index) => ({
            status: 'resolved' as const,
            path: `/r/${index}`,
            packageJsonPath: null,
            metadata: 0,
        }))
        this.#message?.({
            format: 1,
            type: 'answers',
            id,
            reads: [],
            groups: [[]],
            answers,
        })
    }
    reply(id: number, body: Record<string, unknown>): void {
        this.#message?.(
            JSON.parse(
                JSON.stringify({
                    format: 1,
                    type: 'answers',
                    id,
                    reads: [],
                    groups: [[]],
                    answers: [
                        {
                            status: 'not-found',
                            message: 'missing',
                            metadata: 0,
                        },
                    ],
                    ...body,
                })
            ) as ChildMessage
        )
    }
    exit(detail: string): void {
        this.#exit?.(detail)
    }
    fail(error: unknown): void {
        this.#error?.(error)
    }
}

function harness(deadlineMs = 1_000) {
    const children: FakeChild[] = []
    const launches: ResolverLaunch[] = []
    const client = new ChildResolverClient({
        deadlineMs,
        execArgv: () => [
            '--inspect-brk',
            '-C',
            'dev',
            '--max-old-space-size=64',
        ],
        env: {
            PATH: '/bin',
            HOME: '/h',
            NODE_PATH: '/store',
            NODE_OPTIONS: '--import x',
            SECRET: 's',
        },
        execPath: '/node',
        cwd: '/project',
        oxcResolverPath: '/oxc/index.js',
        startProcess: (launch) => {
            launches.push(launch)
            const child = new FakeChild()
            children.push(child)
            return child
        },
    })
    return { client, children, launches }
}

const REQUEST: ResolveRequest = {
    kind: 'source',
    specifier: './a',
    from: '/project/src/b.ts',
}

async function rejection(
    promise: Promise<unknown>
): Promise<ResolverUnavailableError> {
    const error = await promise.then(
        () => undefined,
        (reason: unknown) => reason
    )
    expect(error).toBeInstanceOf(ResolverUnavailableError)
    return error as ResolverUnavailableError
}

describe('ChildResolverClient', () => {
    test('the launch: withheld flags dropped, the program evaluated, four environment variables, the settings', () => {
        const { client, launches } = harness()
        client.resolve([REQUEST]).catch(() => undefined)
        const launch = launches[0]!
        expect(launch.execPath).toBe('/node')
        expect(launch.cwd).toBe('/project')
        expect(launch.env).toEqual({ PATH: '/bin', HOME: '/h' })
        expect(launch.args.slice(0, 4)).toEqual([
            '-C',
            'dev',
            '--max-old-space-size=64',
            '--eval',
        ])
        expect(launch.args.slice(-3, -1)).toEqual(['--', '/oxc/index.js'])
        expect(JSON.parse(launch.args.at(-1)!)).toEqual({
            format: 1,
            conditions: ['dev'],
            preserveSymlinks: false,
        })
        client.close()
    })

    test('batches wait for the child to be ready, then answer in order', async () => {
        const { client, children } = harness()
        const first = client.resolve([REQUEST, REQUEST])
        const second = client.resolve([REQUEST])
        const child = children[0]!
        expect(child.sent).toEqual([])
        child.ready()
        expect(child.sent.map((batch) => batch.requests.length)).toEqual([2, 1])
        child.answer(child.sent[1]!.id, 1)
        child.answer(child.sent[0]!.id, 2)
        expect((await first).map((answer) => answer.status)).toEqual([
            'resolved',
            'resolved',
        ])
        expect(await second).toHaveLength(1)
        expect(children).toHaveLength(1)
        client.close()
    })

    test.each([
        {
            label: 'out-of-range group',
            body: {
                answers: [
                    { status: 'not-found', message: 'missing', metadata: 42 },
                ],
            },
        },
        { label: 'negative read', body: { groups: [[-1]] } },
        { label: 'out-of-range read', body: { groups: [[42]] } },
        {
            label: 'fractional group',
            body: {
                answers: [
                    { status: 'not-found', message: 'missing', metadata: 0.5 },
                ],
            },
        },
        {
            label: 'string group',
            body: {
                answers: [
                    { status: 'not-found', message: 'missing', metadata: '0' },
                ],
            },
        },
        {
            label: 'non-number group that cannot be coerced',
            body: {
                answers: [
                    {
                        status: 'not-found',
                        message: 'missing',
                        metadata: { toString: null },
                    },
                ],
            },
        },
        { label: 'fractional read', body: { groups: [[0.5]] } },
        {
            label: 'non-number read that cannot be coerced',
            body: { groups: [[{ toString: null }]] },
        },
        { label: 'null answer', body: { answers: [null] } },
        {
            label: 'invalid resolved record',
            body: {
                answers: [
                    {
                        status: 'resolved',
                        path: null,
                        packageJsonPath: null,
                        metadata: 0,
                    },
                ],
            },
        },
        {
            label: 'invalid not-found record',
            body: {
                answers: [{ status: 'not-found', message: null, metadata: 0 }],
            },
        },
        {
            label: 'unknown answer status',
            body: { answers: [{ status: 'unknown', metadata: 0 }] },
        },
        { label: 'null answer table', body: { answers: null } },
    ])(
        'invalid grouped reply ($label) stops its child immediately and rejects all owned batches',
        async ({ body }) => {
            const { client, children } = harness()
            const pending = Promise.allSettled([
                client.resolve([REQUEST]),
                client.resolve([REQUEST]),
            ])
            try {
                const child = children[0]
                if (!child) throw new Error('missing child')
                child.ready()
                const batch = child.sent[0]
                if (!batch) throw new Error('missing batch')
                expect(() => child.reply(batch.id, body)).not.toThrow()
                expect(child.stopped).toBe(true)
                for (const outcome of await pending) {
                    if (outcome.status !== 'rejected')
                        throw new Error('batch resolved an invalid reply')
                    expect(outcome.reason).toBeInstanceOf(
                        ResolverUnavailableError
                    )
                    expect(outcome.reason).toMatchObject({
                        code: 'TX1810',
                        reason: expect.stringContaining('invalid'),
                    })
                }
            } finally {
                client.close()
            }
        }
    )

    test('valid grouped replies share metadata arrays and read records in request order', async () => {
        const { client, children } = harness()
        try {
            const pending = client.resolve([REQUEST, REQUEST, REQUEST])
            const child = children[0]
            if (!child) throw new Error('missing child')
            child.ready()
            const batch = child.sent[0]
            if (!batch) throw new Error('missing batch')
            const read = {
                path: '/project/tsconfig.json',
                kind: 'tsconfig',
                digest: null,
                missing: true,
            }
            child.reply(batch.id, {
                reads: [read],
                groups: [[0], [0]],
                answers: [
                    {
                        status: 'resolved',
                        path: '/a',
                        packageJsonPath: null,
                        metadata: 0,
                    },
                    { status: 'not-found', message: 'missing', metadata: 0 },
                    {
                        status: 'resolved',
                        path: '/c',
                        packageJsonPath: '/package.json',
                        metadata: 1,
                    },
                ],
            })
            const answers = await pending
            expect(answers).toEqual([
                {
                    status: 'resolved',
                    path: '/a',
                    packageJsonPath: null,
                    metadata: [read],
                },
                { status: 'not-found', message: 'missing', metadata: [read] },
                {
                    status: 'resolved',
                    path: '/c',
                    packageJsonPath: '/package.json',
                    metadata: [read],
                },
            ])
            expect(answers[0]?.metadata).toBe(answers[1]?.metadata)
            expect(answers[0]?.metadata[0]).toBe(answers[2]?.metadata[0])
            expect(child.stopped).toBe(false)
        } finally {
            client.close()
        }
    })

    test('a missed deadline rejects with TX1810, kills the child, and the next batch spawns a fresh one', async () => {
        const { client, children } = harness(50)
        const pending = client.resolve([REQUEST])
        children[0]!.ready()
        const error = await rejection(pending)
        expect(error.code).toBe('TX1810')
        expect(error.message).toMatch(
            /no answer within 50 ms \(resolving "\.\/a" from \/project\/src\/b\.ts\)/u
        )
        expect(children[0]!.stopped).toBe(true)
        const next = client.resolve([REQUEST])
        expect(children).toHaveLength(2)
        children[1]!.ready()
        children[1]!.answer(children[1]!.sent[0]!.id, 1)
        expect(await next).toHaveLength(1)
        client.close()
    })

    test('an exit rejects only the batches of that child, with how it ended', async () => {
        const { client, children } = harness()
        const pending = client.resolve([REQUEST])
        children[0]!.exit('exited with code 9: node: bad option: --x')
        expect((await rejection(pending)).message).toMatch(
            /the resolver child exited with code 9: node: bad option: --x/u
        )
        client.close()
    })

    test('a process error, a failed send, a wrong answer count and the start each give TX1810', async () => {
        const { client, children } = harness()
        const failed = client.resolve([REQUEST])
        children[0]!.fail(new Error('spawn EACCES'))
        expect((await rejection(failed)).message).toMatch(
            /the resolver child failed/u
        )
        expect(children[0]!.stopped).toBe(true)

        const unsent = client.resolve([REQUEST])
        children[1]!.failSends = true
        children[1]!.ready()
        expect((await rejection(unsent)).message).toMatch(
            /the batch could not be sent/u
        )

        children[1]!.failSends = false
        const counted = client.resolve([REQUEST, REQUEST])
        expect(children[1]!.sent).toHaveLength(1)
        children[1]!.answer(children[1]!.sent[0]!.id, 1)
        expect((await rejection(counted)).message).toMatch(/answered 1 of 2/u)
        client.close()
    })

    test('start() settles when the child is ready', async () => {
        const { client, children } = harness()
        let started = false
        const start = client.start().then(() => {
            started = true
        })
        await Promise.resolve()
        expect(started).toBe(false)
        children[0]!.ready()
        await start
        expect(started).toBe(true)
        client.close()
    })

    test('close() rejects what is pending, stops the child, is idempotent and final', async () => {
        const { client, children } = harness()
        const pending = client.resolve([REQUEST])
        client.close()
        client.close()
        expect((await rejection(pending)).message).toMatch(
            /the resolver closed/u
        )
        expect(children[0]!.stopped).toBe(true)
        expect((await rejection(client.resolve([REQUEST]))).message).toMatch(
            /the resolver is closed/u
        )
        expect(children).toHaveLength(1)
    })
})

describe('host flags', () => {
    test('withheld flags go with the values they take; every other flag stays in place', () => {
        expect(
            withoutWithheldFlags([
                '--inspect-port',
                '0',
                '-r',
                'x.cjs',
                '--import=y.mjs',
                '--watch-path',
                '.',
                '--stack-size=900',
                '--test_reporter=spec',
                '--env-file',
                '.env',
                '-C',
                'zz',
                '--expose-gc',
            ])
        ).toEqual(['--stack-size=900', '-C', 'zz', '--expose-gc'])
    })

    test('conditions and --preserve-symlinks are read from the flags the child keeps', () => {
        expect(
            resolutionFlags([
                '-C',
                'a',
                '--conditions=b',
                '--conditions',
                'c',
                '--preserve-symlinks',
                '--import',
                'x',
            ])
        ).toEqual({
            conditions: ['a', 'b', 'c'],
            preserveSymlinks: true,
        })
    })
})
