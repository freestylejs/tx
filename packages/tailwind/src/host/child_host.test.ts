// Unit tests of the host client: deadlines, exits, failures, reload and disposal, over a fake process and clock.
import { describe, expect, test } from 'vitest'
import {
    HostDeadlineError,
    HostDisposedError,
    HostExitError,
    HostProtocolError,
    HostRequestError,
} from './errors.ts'
import { flush, READ_SET, ready, setup } from '../__tests__/host_fakes.ts'

describe('ChildTailwindHost', () => {
    test('a request spawns the host, waits for ready, and resolves with timing', async () => {
        const { spawner, clock, host } = setup()
        const reply = host.build(['p-4'])
        expect(spawner.processes).toHaveLength(1)
        expect(spawner.last.sent).toHaveLength(0)
        ready(spawner.last)
        await flush()
        expect(spawner.last.sent[0]).toMatchObject({
            kind: 'build',
            candidates: ['p-4'],
        })
        clock.advance(7)
        spawner.last.answer({ css: '.p-4{}' })
        await expect(reply).resolves.toMatchObject({
            result: { css: '.p-4{}' },
            totalMs: 7,
            computeMs: 1,
        })
    })

    test('a missed deadline kills the host, rejects with TX1406, and the next request respawns', async () => {
        const { spawner, clock, host } = setup()
        const reply = host.build(['p-4'])
        ready(spawner.last)
        await flush()
        clock.advance(100)
        const error = await reply.catch((e: unknown) => e)
        expect(error).toBeInstanceOf(HostDeadlineError)
        expect(error).toMatchObject({
            code: 'TX1406',
            request: 'build',
            deadlineMs: 100,
        })
        expect(spawner.processes[0]!.killed).toBe(true)
        const next = host.build(['m-2'])
        expect(spawner.processes).toHaveLength(2)
        ready(spawner.last)
        await flush()
        spawner.last.answer({ css: '' })
        await expect(next).resolves.toBeDefined()
        expect(host.spawns).toBe(2)
    })

    test('the deadline covers a host that never becomes ready', async () => {
        const { spawner, clock, host } = setup()
        const reply = host.build([])
        clock.advance(100)
        await expect(reply).rejects.toBeInstanceOf(HostDeadlineError)
        expect(spawner.last.killed).toBe(true)
    })

    test('an exit fails every pending request with the output tail', async () => {
        const { spawner, host } = setup()
        const a = host.build(['a'])
        const b = host.build(['b'])
        ready(spawner.last)
        await flush()
        spawner.last.exit({
            exitCode: 3,
            signal: null,
            output: 'plugin crashed',
        })
        for (const reply of [a, b]) {
            const error = await reply.catch((e: unknown) => e)
            expect(error).toBeInstanceOf(HostExitError)
            expect(error).toMatchObject({
                code: 'TX1406',
                exitCode: 3,
                output: 'plugin crashed',
            })
        }
        expect(host.pid).toBeUndefined()
    })

    test('a failure answer is a typed request error with its diagnostic code', async () => {
        const { spawner, host } = setup()
        const cases = [
            ['tailwind-missing', 'TX1402'],
            ['tailwind-unsupported', 'TX1404'],
            ['config-not-serializable', 'TX0001'],
            ['module-failed', 'TX1402'],
            ['oxide-unavailable', 'TX1405'],
            ['invalid-request', 'TX1406'],
        ] as const
        for (const [reason, code] of cases) {
            const reply = host.facts(['p-4'])
            ready(spawner.last)
            await flush()
            const request = spawner.last.sent.at(-1)!
            spawner.last.respond({
                id: request.id,
                ok: false,
                failure: { reason, message: reason },
                readSetDigest: 'sha256:r',
                computeMs: 0,
            })
            const error = await reply.catch((e: unknown) => e)
            expect(error).toBeInstanceOf(HostRequestError)
            expect(error).toMatchObject({ code, failure: { reason } })
        }
        expect(spawner.processes).toHaveLength(1)
    })

    test('loadState respawns the host when a recorded read changed, and only then', async () => {
        let changed = false
        const { spawner, host } = setup({
            firstChanged: () =>
                changed
                    ? {
                          kind: 'file',
                          path: 'a.json',
                          digest: null,
                          scope: 'user',
                          selected: 'a.json',
                      }
                    : null,
        })
        const load = async () => {
            const reply = host.loadState('/p', {
                kind: 'inline',
                css: '',
                base: '/p',
            })
            ready(spawner.last)
            await flush()
            spawner.last.answer({
                version: '4.3.3',
                packageDir: '/t',
                readSet: READ_SET,
                stateReads: READ_SET,
                sources: [],
                autoSource: null,
                prefix: null,
                themeConflicts: { duplicates: [], darkVariant: null },
            })
            return reply
        }
        await load()
        await load()
        expect(spawner.processes).toHaveLength(1)
        changed = true
        await load()
        expect(spawner.processes).toHaveLength(2)
        expect(spawner.processes[0]!.killed).toBe(true)
    })

    test('every request runs the reload check, also a config asked first (C-8 #1)', async () => {
        let changed = false
        const { spawner, host } = setup({
            firstChanged: () =>
                changed
                    ? {
                          kind: 'module',
                          path: 'tx.config.ts',
                          digest: 'sha256:old',
                          scope: 'user',
                          selected: 'tx.config.ts',
                      }
                    : null,
        })
        const config = async () => {
            const reply = host.config('/p', '/p/tx.config.ts')
            ready(spawner.last)
            await flush()
            spawner.last.answer({ data: { brand: 'red' }, readSet: READ_SET })
            return reply
        }
        await config()
        await config()
        expect(spawner.processes).toHaveLength(1)
        changed = true
        await config()
        expect(spawner.processes).toHaveLength(2)
        expect(spawner.processes[0]!.killed).toBe(true)
    })

    test('a reply with a new read-set digest is learned before the next check', async () => {
        const checked: string[] = []
        const { spawner, host } = setup({
            firstChanged: (_root, readSet) => {
                checked.push(readSet.digest)
                return null
            },
        })
        const config = host.config('/p', '/p/tx.config.ts')
        ready(spawner.last)
        await flush()
        spawner.last.answer({
            data: {},
            readSet: { entries: [], digest: 'sha256:first' },
        })
        await config
        for (const candidate of ['p-4', 'm-2']) {
            const build = host.build([candidate])
            await flush()
            spawner.last.answer({ css: '' })
            await build
        }
        expect(spawner.last.sent.map((request) => request.kind)).toEqual([
            'config',
            'build',
            'readSet',
            'build',
        ])
        expect(checked).toEqual(['sha256:first', 'sha256:r'])
    })

    test('a failed config discards its child, so a corrected file is evaluated fresh', async () => {
        const { spawner, host } = setup()
        const failed = host.config('/p', '/p/tx.config.ts')
        ready(spawner.last)
        await flush()
        spawner.last.respond({
            id: spawner.last.sent.at(-1)!.id,
            ok: false,
            failure: { reason: 'config-failed', message: 'SyntaxError' },
            readSetDigest: 'sha256:r',
            computeMs: 0,
        })
        await expect(failed).rejects.toMatchObject({ code: 'TX0001' })
        expect(spawner.last.killed).toBe(true)
        const fixed = host.config('/p', '/p/tx.config.ts')
        ready(spawner.last)
        await flush()
        spawner.last.answer({ data: { brand: 'blue' }, readSet: READ_SET })
        await expect(fixed).resolves.toMatchObject({
            result: { data: { brand: 'blue' } },
        })
        expect(host.spawns).toBe(2)
    })

    test('a message the protocol rejects stops the host with TX1406', async () => {
        const { spawner, host } = setup()
        const reply = host.build(['p-4'])
        ready(spawner.last)
        await flush()
        spawner.last.emit({ id: spawner.last.sent[0]!.id, ok: true })
        const error = await reply.catch((e: unknown) => e)
        expect(error).toBeInstanceOf(HostProtocolError)
        expect(error).toMatchObject({ code: 'TX1406' })
        expect(spawner.processes[0]!.killed).toBe(true)
    })

    test('a result of the wrong shape for its request stops the host with TX1406', async () => {
        const { spawner, host } = setup()
        const reply = host.build(['p-4'])
        ready(spawner.last)
        await flush()
        spawner.last.answer({ css: 4 })
        await expect(reply).rejects.toBeInstanceOf(HostProtocolError)
        expect(spawner.processes[0]!.killed).toBe(true)
    })

    test('a first message that is not the ready record stops the host', async () => {
        const { spawner, host } = setup()
        const reply = host.build([])
        spawner.last.emit({ kind: 'ready', node: 'v24' })
        await expect(reply).rejects.toBeInstanceOf(HostProtocolError)
        expect(spawner.last.killed).toBe(true)
    })

    test('dispose kills a busy host and refuses later requests', async () => {
        const { spawner, host } = setup()
        const reply = host.build([])
        await host.dispose()
        await expect(reply).rejects.toBeInstanceOf(HostExitError)
        expect(spawner.last.killed).toBe(true)
        await expect(host.build([])).rejects.toBeInstanceOf(HostDisposedError)
    })

    test('a disposed host spawns nothing, a read-set request included', async () => {
        const { host } = setup()
        await host.dispose()
        await expect(host.readSet()).rejects.toBeInstanceOf(HostDisposedError)
        await expect(host.stateReads()).rejects.toBeInstanceOf(
            HostDisposedError
        )
        host.standby('/project')
        expect(host.spawns).toBe(0)
    })

    test('dispose asks an idle host to exit, then stops it', async () => {
        const { spawner, host } = setup()
        const reply = host.build([])
        ready(spawner.last)
        await flush()
        spawner.last.answer({ css: '' })
        await reply
        const disposed = host.dispose()
        await flush()
        expect(spawner.last.sent.at(-1)).toMatchObject({ kind: 'dispose' })
        spawner.last.answer({})
        await disposed
        expect(spawner.last.killed).toBe(true)
        expect(host.spawns).toBe(1)
    })

    test('facts({ forms: true }) parses valid forms and rejects malformed forms with HostProtocolError', async () => {
        const { spawner, host } = setup()
        const formAnswer = {
            valid: true as const,
            canonical: 'p-4',
            syntax: {
                variants: [],
                utility: 'p-4',
                root: 'p',
                value: '4',
                modifier: null,
                important: false,
                arbitraryKinds: [],
            },
        }
        const okReply = host.facts(['p-4'], { forms: true })
        ready(spawner.last)
        await flush()
        expect(spawner.last.sent.at(-1)).toMatchObject({
            kind: 'facts',
            candidates: ['p-4'],
            forms: true,
        })
        const answerEntry = {
            ok: false,
            reason: 'invalid',
            unavailable: false,
            nearest: [],
        }
        spawner.last.answer({
            answers: { 'p-4': answerEntry },
            orders: [],
            forms: { 'p-4': formAnswer },
        })
        await expect(okReply).resolves.toMatchObject({
            result: { forms: { 'p-4': formAnswer } },
        })

        const badReply = host.facts(['p-4'], { forms: true })
        await flush()
        spawner.last.answer({
            answers: { 'p-4': answerEntry },
            orders: [],
            forms: { 'p-4': 'not-a-form-answer' },
        })
        await expect(badReply).rejects.toBeInstanceOf(HostProtocolError)
        expect(spawner.processes[0]!.killed).toBe(true)
    })
    test('facts supports combined answers, forms, rules and bundles in one request', async () => {
        const { spawner, host } = setup()
        const sheet = { css: '.p-4{padding:1rem}', candidates: ['p-4'] }
        const answerEntry = {
            ok: false,
            reason: 'invalid',
            unavailable: false,
            nearest: [],
        }
        const formAnswer = {
            valid: true,
            canonical: 'p-4',
            syntax: {
                variants: [],
                utility: 'p-4',
                root: 'p',
                value: '4',
                modifier: null,
                important: false,
                arbitraryKinds: [],
            },
        }

        const reply = host.facts(['p-4'], {
            answers: true,
            forms: true,
            rules: true,
            bundles: [['p-4']],
            committedRules: sheet,
        })
        ready(spawner.last)
        await flush()
        expect(spawner.last.sent.at(-1)).toMatchObject({
            kind: 'facts',
            candidates: ['p-4'],
            answers: true,
            forms: true,
            rules: true,
            bundles: [['p-4']],
            committedRules: sheet,
        })
        spawner.last.answer({
            answers: { 'p-4': answerEntry },
            orders: [['1']],
            rules: { 'p-4': '.p-4{padding:1rem}' },
            forms: { 'p-4': formAnswer },
        })
        const res = await reply
        expect(res.result.answers).toEqual({ 'p-4': answerEntry })
        expect(res.result.orders).toEqual([['1']])
        expect(res.result.rules).toEqual({ 'p-4': '.p-4{padding:1rem}' })
        expect(res.result.forms?.['p-4']?.valid).toBe(true)

        const missingAnswer = host.facts(['p-4'], {
            answers: true,
            forms: true,
            rules: true,
            bundles: [['p-4']],
            committedRules: sheet,
        })
        await flush()
        spawner.last.answer({
            answers: {},
            orders: [['1']],
            rules: { 'p-4': '.p-4{padding:1rem}' },
            forms: { 'p-4': formAnswer },
        })
        await expect(missingAnswer).rejects.toBeInstanceOf(HostProtocolError)
        expect(spawner.processes[0]!.killed).toBe(true)
    })
})
