// Unit tests of the host client's standby (architecture §6): promotion, its replacement, a reading standby awaited, failures.
import { themeSurface } from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import type { ReadSetCheck } from '../host/read_set_check.ts'
import { flush, READ_SET, ready, setup } from './host_fakes.ts'

describe('ChildTailwindHost standby', () => {
    const STORED = {
        key: 'sha256:k',
        read: '/p/node_modules/.cache/tailwind-x/tx-level-one.k.json',
        write: null,
    }
    const LEVEL_ONE = {
        summary: null,
        surface: themeSurface({
            prefix: null,
            namespaces: [],
            variantNamespaces: [],
            keyRoots: new Map(),
            classKeys: new Map(),
            theme: [],
        }),
        stored: { read: 'hit', written: false },
    }

    /** A live child that has answered a build; then a standby readied from the stored Level 1 record. */
    async function liveAndStandby(check?: ReadSetCheck, answer = true) {
        const context = setup(check)
        const built = context.host.build([])
        ready(context.spawner.last)
        await flush()
        context.spawner.last.answer({ css: '' })
        await built
        context.host.standby('/p', { prefix: null, stored: STORED })
        const standby = context.spawner.last
        if (answer) {
            ready(standby)
            await flush()
            standby.answer(LEVEL_ONE)
            await flush()
        }
        return { ...context, standby }
    }

    test('the next fresh child is the standby, which ran Level 1 alone; the next standby is readied at once', async () => {
        const { spawner, host, standby } = await liveAndStandby()
        expect(spawner.processes).toHaveLength(2)
        expect(standby.sent[0]).toMatchObject({
            kind: 'level1',
            root: '/p',
            stored: STORED,
            summary: false,
        })
        host.restart()
        const reply = host.build(['p-4'])
        await flush()
        expect(spawner.processes).toHaveLength(3)
        expect(standby.sent.map((request) => request.kind)).toEqual([
            'level1',
            'readSet',
            'build',
        ])
        standby.answer({ css: '' })
        await reply
        expect(host.pid).toBe(standby.pid)
        expect(spawner.processes[0]!.killed).toBe(true)
        // The promoted standby's replacement, with the same request, before any other edit.
        const next = spawner.last
        ready(next)
        await flush()
        expect(next.sent[0]).toMatchObject({
            kind: 'level1',
            root: '/p',
            stored: STORED,
            summary: false,
        })
        next.answer(LEVEL_ONE)
        await flush()
        expect(host.standbyReady).toBe(true)
        expect(host.spawns).toBe(3)
    })

    test('a request under the loaded state never reaches a respawned child, the standby included, until a state loads', async () => {
        const { spawner, host, standby } = await liveAndStandby()
        const state = {
            version: '4.3.3',
            packageDir: '/t',
            readSet: READ_SET,
            stateReads: READ_SET,
            sources: [],
            autoSource: null,
            prefix: null,
            themeConflicts: { duplicates: [], darkVariant: null },
        }
        const load = async (child: typeof standby) => {
            const reply = host.loadState('/p', {
                kind: 'inline',
                css: '',
                base: '/p',
            })
            await flush()
            child.answer(state)
            await reply
        }
        await load(spawner.processes[0]!)
        // A read of the state changed, or the child stopped: the next fresh child is the standby, Level 1 alone.
        host.restart()
        await expect(host.facts(['ink-x'])).rejects.toMatchObject({
            failure: { reason: 'not-loaded' },
        })
        // Nor its reads: the standby holds no state to report reads of.
        await expect(host.stateReads()).rejects.toMatchObject({
            failure: { reason: 'not-loaded' },
        })
        expect(host.pid).toBe(standby.pid)
        expect(standby.sent.map((request) => request.kind)).toEqual([
            'level1',
            'readSet',
        ])
        await load(standby)
        const facts = host.facts(['ink-x'])
        await flush()
        // A facts reply answers every asked candidate (the protocol rejects one that misses any).
        standby.answer({
            answers: {
                'ink-x': {
                    ok: false,
                    reason: 'no utility',
                    unavailable: false,
                    nearest: [],
                },
            },
            orders: [],
        })
        await expect(facts).resolves.toMatchObject({
            result: { answers: { 'ink-x': { ok: false } } },
        })
    })

    test('a standby whose reads changed is stopped; a child spawns as before', async () => {
        let changed = false
        const { spawner, host, standby } = await liveAndStandby({
            firstChanged: () =>
                changed
                    ? {
                          kind: 'file',
                          path: 'node_modules/tailwindcss/package.json',
                          digest: null,
                          scope: 'tailwind',
                          selected: 'node_modules/tailwindcss/package.json',
                      }
                    : null,
        })
        changed = true
        host.restart()
        const reply = host.build([])
        expect(standby.killed).toBe(true)
        expect(spawner.processes).toHaveLength(3)
        expect(host.pid).toBe(spawner.last.pid)
        ready(spawner.last)
        await flush()
        spawner.last.answer({ css: '' })
        await reply
    })

    test("a standby spawned before the session's environment changed is stopped; a child spawns in the new one", async () => {
        const name = 'TX_STANDBY_ENVIRONMENT'
        process.env[name] = 'red'
        try {
            const { spawner, host, standby } = await liveAndStandby()
            process.env[name] = 'blue'
            host.restart()
            const reply = host.build([])
            expect(standby.killed).toBe(true)
            expect(spawner.processes).toHaveLength(3)
            expect(host.pid).toBe(spawner.last.pid)
            ready(spawner.last)
            await flush()
            spawner.last.answer({ css: '' })
            await reply
        } finally {
            delete process.env[name]
        }
    })

    test('a standby still reading Level 1 is awaited, then promoted: no child spawns in its place', async () => {
        const { spawner, host, standby } = await liveAndStandby(
            undefined,
            false
        )
        host.restart()
        const reply = host.build(['p-4'])
        await flush()
        expect(standby.killed).toBe(false)
        expect(spawner.processes).toHaveLength(2)
        ready(standby)
        await flush()
        standby.answer(LEVEL_ONE)
        await flush()
        expect(standby.sent.map((request) => request.kind)).toEqual([
            'level1',
            'readSet',
            'build',
        ])
        standby.answer({ css: '' })
        await reply
        expect(host.pid).toBe(standby.pid)
        expect(spawner.processes).toHaveLength(3)
    })

    test('a standby that fails while it is awaited is stopped; a child spawns as before', async () => {
        const { spawner, host, standby } = await liveAndStandby(
            undefined,
            false
        )
        host.restart()
        const reply = host.build([])
        ready(standby)
        await flush()
        standby.respond({
            id: standby.sent[0]!.id,
            ok: false,
            failure: { reason: 'tailwind-missing', message: 'missing' },
            readSetDigest: 'sha256:r',
            computeMs: 0,
        })
        await flush()
        expect(standby.killed).toBe(true)
        expect(spawner.processes).toHaveLength(3)
        expect(host.pid).toBe(spawner.last.pid)
        ready(spawner.last)
        await flush()
        spawner.last.answer({ css: '' })
        await reply
    })

    test('a standby request that changes replaces the standby; the same request keeps it', async () => {
        const { spawner, host, standby } = await liveAndStandby()
        host.standby('/p', { prefix: null, stored: STORED })
        expect(spawner.processes).toHaveLength(2)
        host.standby('/p', { prefix: 'tw', stored: STORED })
        expect(standby.killed).toBe(true)
        expect(spawner.processes).toHaveLength(3)
        ready(spawner.last)
        await flush()
        expect(spawner.last.sent[0]).toMatchObject({
            kind: 'level1',
            prefix: 'tw',
        })
    })

    test('a failing standby is stopped silently; the live child is untouched', async () => {
        const { spawner, host, standby } = await liveAndStandby(
            undefined,
            false
        )
        ready(standby)
        await flush()
        standby.respond({
            id: standby.sent[0]!.id,
            ok: false,
            failure: { reason: 'tailwind-missing', message: 'missing' },
            readSetDigest: 'sha256:r',
            computeMs: 0,
        })
        await flush()
        expect(standby.killed).toBe(true)
        expect(spawner.processes[0]!.killed).toBe(false)
        expect(host.pid).toBe(spawner.processes[0]!.pid)
    })

    test('one standby at a time; dispose stops it and readies no other', async () => {
        const { spawner, host, standby } = await liveAndStandby()
        host.standby('/p', { stored: STORED })
        expect(spawner.processes).toHaveLength(2)
        const disposed = host.dispose()
        await flush()
        spawner.processes[0]!.answer({})
        await disposed
        expect(standby.killed).toBe(true)
        host.standby('/p', { stored: STORED })
        expect(spawner.processes).toHaveLength(2)
    })
})
