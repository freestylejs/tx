/**
 * The fact table (architecture §4.2) seeded from a state's stored facts: stored candidates and bundles are never asked
 * again, a record of another knowledge digest is ignored, and the table reports what the host answered since it was
 * seeded, as a record that seeds an equal table.
 */
import assert from 'node:assert/strict'
import {
    envelopeOf,
    type FactAnswer,
    HOST_RESULTS,
    HostReady,
    HostRequest,
    HostResponse,
    type LevelTwoFacts,
} from '@tailwind-x/model'
import { ChildTailwindHost, HostProtocolError } from '@tailwind-x/tailwind'
import { describe, expect, test, vi } from 'vitest'
import { type FactHost, FactTable } from '../knowledge/fact_table.ts'

const answer = (name: string) =>
    ({ ok: false, reason: 'not-a-utility', name }) as unknown as FactAnswer

/** A host that answers every candidate and orders every bundle by position, recording what it was asked. */
function host() {
    const asked: { candidates: string[]; bundles: string[][] }[] = []
    const port: FactHost = {
        facts: (candidates, { bundles = [], suggest } = {}) => {
            assert.equal(
                suggest,
                true,
                'a diagnostic names the nearest classes'
            )
            asked.push({
                candidates: [...candidates],
                bundles: bundles.map((bundle) => [...bundle]),
            })
            return Promise.resolve({
                result: {
                    answers: Object.fromEntries(
                        candidates.map((name) => [name, answer(name)])
                    ),
                    orders: bundles.map((bundle) =>
                        bundle.map((_, at) => String(at + 1))
                    ),
                },
                computeMs: 1,
                totalMs: 1,
                readSetDigest: 'sha256:00',
            })
        },
    }
    return { port, asked }
}

const CANDIDATES = [
    'ordinary',
    'constructor',
    'toString',
    '__proto__',
    'hasOwnProperty',
]
const REFUSED: FactAnswer = {
    ok: false,
    reason: 'not-a-utility',
    unavailable: false,
    nearest: [],
}

function replyAnswers(names: readonly string[]) {
    return Object.fromEntries(names.map((name) => [name, REFUSED]))
}

/** The real session-facing host, with only its child transport replaced. */
function hostWithAnswers(names: readonly string[]) {
    let receive: (message: unknown) => void = () => {}
    const kill = vi.fn<() => void>()
    const port = new ChildTailwindHost({
        spawner: {
            spawn: () => ({
                pid: 1,
                onMessage(listener) {
                    receive = listener
                    queueMicrotask(() =>
                        receive(envelopeOf(HostReady, { node: 'v24' }))
                    )
                },
                onExit() {},
                kill,
                send(message) {
                    const request = HostRequest.from(message)
                    const result =
                        request.kind === 'readSet'
                            ? { entries: [], digest: 'sha256:r' }
                            : { answers: replyAnswers(names), orders: [] }
                    receive(
                        envelopeOf(HostResponse, {
                            id: request.id,
                            ok: true,
                            result,
                            readSetDigest: 'sha256:r',
                            computeMs: 0,
                        })
                    )
                },
            }),
        },
    })
    return { port, kill }
}

describe('fact answer ownership', () => {
    test.each(
        [
            [],
            ...CANDIDATES.map((missing) =>
                CANDIDATES.filter((name) => name !== missing)
            ),
        ].map((names) => ({ names }))
    )(
        'the session host rejects an incomplete reply with keys $names',
        async ({ names }) => {
            const { port, kill } = hostWithAnswers(names)
            const table = new FactTable(port)
            try {
                await expect(
                    table.ensure('state', CANDIDATES)
                ).rejects.toBeInstanceOf(HostProtocolError)
                expect(kill).toHaveBeenCalledOnce()
                expect(table.learned()).toBeNull()
                for (const name of CANDIDATES)
                    expect(table.fact(name)).toBeUndefined()
            } finally {
                port.restart()
            }
        }
    )

    test('complete replies retain ordinary and special own answers, including repeated requests', async () => {
        const { port } = hostWithAnswers(CANDIDATES)
        try {
            const reply = await port.facts([...CANDIDATES, ...CANDIDATES])
            for (const name of CANDIDATES) {
                expect(Object.hasOwn(reply.result.answers, name)).toBe(true)
            }
            const table = new FactTable(port)
            await table.ensure('state', CANDIDATES)
            for (const name of CANDIDATES)
                expect(table.fact(name)).toEqual(REFUSED)
        } finally {
            port.restart()
        }
    })

    test('the fact table never caches inherited answers from an injected port', async () => {
        const result = HOST_RESULTS.facts.parse(
            { answers: replyAnswers(['ordinary']), orders: [] },
            '$'
        )
        const table = new FactTable({
            facts: async () => ({
                result,
                computeMs: 0,
                totalMs: 0,
                readSetDigest: 'sha256:r',
            }),
        })
        await table.ensure('state', CANDIDATES)
        expect(table.fact('ordinary')).toEqual(REFUSED)
        for (const name of CANDIDATES.slice(1))
            expect(table.fact(name)).toBeUndefined()
        expect(Object.keys(table.learned()?.answers ?? {})).toEqual([
            'ordinary',
        ])
    })
})

const STORED: LevelTwoFacts = {
    digest: 'sha256:aa',
    answers: { 'p-4': answer('p-4') },
    orders: [{ bundle: ['p-4', 'pt-2'], positions: ['7', null] }],
}

describe('FactTable seeded from stored facts', () => {
    test('stored candidates and bundles are answered without the host; nothing is learned', async () => {
        const { port, asked } = host()
        const table = new FactTable(port)
        table.seed('sha256:aa', STORED)
        const result = await table.ensure(
            'sha256:aa',
            ['p-4'],
            [['p-4', 'pt-2']]
        )
        assert.deepEqual(result, { asked: 0, computeMs: 0 })
        assert.deepEqual(asked, [])
        assert.deepEqual(table.fact('p-4'), answer('p-4'))
        assert.deepEqual(
            table.order(['p-4', 'pt-2']),
            new Map([
                ['p-4', 7n],
                ['pt-2', null],
            ])
        )
        assert.equal(table.learned(), null)
    })

    test('a miss asks for the new candidate only, and the record holds stored and new facts', async () => {
        const { port, asked } = host()
        const table = new FactTable(port)
        table.seed('sha256:aa', STORED)
        await table.ensure('sha256:aa', ['p-4', 'm-3'], [['m-3', 'mt-1']])
        assert.deepEqual(asked, [
            { candidates: ['m-3'], bundles: [['m-3', 'mt-1']] },
        ])
        const learned = table.learned()
        assert.ok(learned !== null)
        assert.deepEqual(Object.keys(learned.answers).sort(), ['m-3', 'p-4'])
        assert.deepEqual(learned.orders, [
            ...STORED.orders,
            { bundle: ['m-3', 'mt-1'], positions: ['1', '2'] },
        ])
        table.stored()
        assert.equal(table.learned(), null, 'stored: nothing new')

        const again = new FactTable(host().port)
        again.seed('sha256:aa', learned)
        assert.deepEqual(again.fact('m-3'), answer('m-3'))
        assert.deepEqual(
            again.order(['m-3', 'mt-1']),
            table.order(['m-3', 'mt-1'])
        )
    })

    test('a record of another digest is ignored; a new digest starts empty', async () => {
        const { port, asked } = host()
        const table = new FactTable(port)
        table.seed('sha256:bb', STORED)
        assert.equal(table.fact('p-4'), undefined)
        await table.ensure('sha256:bb', ['p-4'])
        assert.deepEqual(asked[0]?.candidates, ['p-4'])
        await table.ensure('sha256:cc', ['p-4'])
        assert.equal(asked.length, 2)
        assert.deepEqual(Object.keys(table.learned()!.answers), ['p-4'])
        assert.equal(table.learned()!.digest, 'sha256:cc')
    })
})
