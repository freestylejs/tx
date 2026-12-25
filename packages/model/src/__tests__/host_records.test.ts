import assert from 'node:assert/strict'
import { CLASS_NARROWABLE, CLASS_NARROWER } from '../keys/cells.ts'
import {
    CatalogueSummary,
    ClassFactSchema,
    envelopeOf,
    FactsResultSchema,
    HOST_RESULTS,
    HostReady,
    HostRequest,
    HostResponse,
    jsonValue,
    LevelOneKnowledge,
    parseHostResult,
    RecordDecodeError,
    UsedClassSchema,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { CORE, state } from './support/evidence.ts'

const knowledge = new LevelOneKnowledge(state(CORE))
const roundTrip = <T>(value: T, parse: (value: unknown) => T): T =>
    parse(JSON.parse(JSON.stringify(value)))

describe('host records (architecture §10.1)', () => {
    test('a real class fact and its used class round-trip unchanged', () => {
        for (const candidate of ['p-4', 'truncate', 'shadow-sm', 'text-lg']) {
            const fact = knowledge.fact(candidate)
            assert.ok(fact, candidate)
            assert.deepEqual(
                roundTrip(fact, (value) => ClassFactSchema.parse(value, '$')),
                fact
            )
            const used = {
                candidate: `md:hover:${candidate}!`,
                variants: ['md', 'hover'],
                base: candidate,
                important: true,
                fact,
                flags: knowledge.flags(candidate),
                variantTarget: null,
            }
            assert.deepEqual(
                roundTrip(used, (value) => UsedClassSchema.parse(value, '$')),
                used
            )
        }
    })

    test('facts answers are keyed by the candidate as written and tagged by ok', () => {
        const answers = {
            'p-4!': {
                ok: true as const,
                used: {
                    candidate: 'p-4!',
                    variants: [],
                    base: 'p-4',
                    important: true,
                    fact: knowledge.fact('p-4')!,
                    flags: CLASS_NARROWER | CLASS_NARROWABLE,
                    variantTarget: null,
                },
                unlisted: false,
            },
            'nope-1': {
                ok: false as const,
                reason: '"nope-1" is not a Tailwind utility',
                unavailable: false,
                nearest: [],
            },
        }
        const orders = [['0', '1', null]]
        assert.deepEqual(
            roundTrip({ answers, orders }, (value) =>
                FactsResultSchema.parse(value, '$')
            ),
            { answers, orders }
        )
        assert.throws(
            () =>
                FactsResultSchema.parse(
                    { answers: { x: { reason: 'r' } } },
                    '$'
                ),
            RecordDecodeError
        )
    })

    // `rules` is printed output as-is, one answer per requested candidate.
    test('candidate-rules replies carry one own result per requested candidate', () => {
        const body = {
            kind: 'facts' as const,
            candidates: ['p-4', 'p-banana'],
            bundles: [],
            suggest: false,
            rules: true,
        }
        const result = {
            answers: {},
            orders: [],
            rules: {
                'p-4': '.p-4 { padding: 1rem; }',
                'p-banana': null,
            },
        }
        assert.deepEqual(parseHostResult(body, result), result)
        assert.throws(
            () =>
                parseHostResult(body, {
                    answers: {},
                    orders: [],
                    rules: { 'p-4': '.p-4 { padding: 1rem; }' },
                }),
            RecordDecodeError
        )
    })

    test('facts replies validate every requested field and nothing unrequested', () => {
        const answer = {
            ok: false as const,
            reason: 'invalid' as const,
            unavailable: false,
            nearest: [],
        }
        const bothBody = {
            kind: 'facts' as const,
            candidates: ['p-4', 'p-banana'],
            bundles: [],
            suggest: false,
            answers: true,
            rules: true,
        }
        const fullResult = {
            answers: { 'p-4': answer, 'p-banana': answer },
            orders: [],
            rules: { 'p-4': '.p-4 { padding: 1rem; }', 'p-banana': null },
        }
        assert.deepEqual(parseHostResult(bothBody, fullResult), fullResult)

        // answers+rules with a missing answer is refused.
        assert.throws(
            () =>
                parseHostResult(bothBody, {
                    answers: { 'p-4': answer },
                    orders: [],
                    rules: fullResult.rules,
                }),
            RecordDecodeError
        )
        assert.throws(
            () =>
                parseHostResult(bothBody, {
                    answers: {},
                    orders: [],
                    rules: fullResult.rules,
                }),
            RecordDecodeError
        )

        // answers+rules with a missing rules entry is refused.
        assert.throws(
            () =>
                parseHostResult(bothBody, {
                    answers: fullResult.answers,
                    orders: [],
                    rules: { 'p-4': '.p-4 { padding: 1rem; }' },
                }),
            RecordDecodeError
        )

        // rules-only with no answers is accepted.
        const rulesOnlyResult = {
            answers: {},
            orders: [],
            rules: fullResult.rules,
        }
        assert.deepEqual(
            parseHostResult(
                {
                    kind: 'facts',
                    candidates: ['p-4', 'p-banana'],
                    bundles: [],
                    suggest: false,
                    rules: true,
                },
                rulesOnlyResult
            ),
            rulesOnlyResult
        )

        // answers: false + rules: false is accepted without answers.
        const neitherResult = {
            answers: {},
            orders: [],
        }
        assert.deepEqual(
            parseHostResult(
                {
                    kind: 'facts',
                    candidates: ['p-4', 'p-banana'],
                    bundles: [],
                    suggest: false,
                    answers: false,
                    rules: false,
                },
                neitherResult
            ),
            neitherResult
        )
    })

    test('facts decode preserves an own __proto__ key across field.dictionary and parseHostResult', () => {
        const wire = JSON.parse(
            JSON.stringify({
                answers: Object.fromEntries([
                    [
                        '__proto__',
                        {
                            ok: false,
                            reason: 'invalid',
                            unavailable: false,
                            nearest: [],
                        },
                    ],
                ]),
                orders: [],
                rules: Object.fromEntries([
                    ['__proto__', null],
                    ['p-4', '.p-4 { padding: 1rem; }'],
                ]),
            })
        ) as unknown
        const parsed = parseHostResult(
            {
                kind: 'facts',
                candidates: ['__proto__', 'p-4'],
                bundles: [],
                suggest: false,
                rules: true,
            },
            wire
        ) as {
            readonly rules?: Readonly<Record<string, string | null>>
            readonly answers: Readonly<Record<string, unknown>>
        }
        assert.equal(Object.getPrototypeOf(parsed.rules), Object.prototype)
        assert.equal(Object.hasOwn(parsed.rules!, '__proto__'), true)
        assert.equal(parsed.rules!['__proto__'], null)
        assert.equal(parsed.rules!['p-4'], '.p-4 { padding: 1rem; }')
        assert.equal(Object.hasOwn(parsed.answers, '__proto__'), true)
    })

    test('flags carry the narrowing bits only', () => {
        const used = {
            candidate: 'p-4',
            variants: [],
            base: 'p-4',
            important: false,
            fact: knowledge.fact('p-4')!,
            flags: 1,
        }
        assert.throws(() => UsedClassSchema.parse(used, '$'), RecordDecodeError)
        assert.throws(
            () => UsedClassSchema.parse({ ...used, flags: -2 }, '$'),
            RecordDecodeError
        )
    })

    test('requests, responses and the ready message travel as validated envelopes', () => {
        const request = {
            id: 3,
            kind: 'facts' as const,
            candidates: ['p-4'],
            bundles: [['p-4', 'pt-2']],
            suggest: true,
            rules: false,
        }
        assert.deepEqual(
            HostRequest.from(
                roundTrip(envelopeOf(HostRequest, request), (v) => v)
            ),
            request
        )
        assert.throws(
            () =>
                HostRequest.from({
                    format: 1,
                    record: HostRequest.name,
                    value: { id: 1, kind: 'facts' },
                }),
            RecordDecodeError
        )
        assert.throws(
            () =>
                HostRequest.from({
                    format: 1,
                    record: HostRequest.name,
                    value: { id: 1, kind: 'evaluate', code: '1' },
                }),
            RecordDecodeError
        )
        const failure = {
            id: 3,
            ok: false as const,
            failure: { reason: 'oxide-unavailable' as const, message: 'm' },
            readSetDigest: 'sha256:r',
            computeMs: 1.5,
        }
        assert.deepEqual(
            HostResponse.from(envelopeOf(HostResponse, failure)),
            failure
        )
        assert.throws(
            () =>
                HostResponse.from(
                    envelopeOf(HostResponse, {
                        ...failure,
                        failure: { reason: 'gone', message: 'm' },
                    } as never)
                ),
            RecordDecodeError
        )
        assert.deepEqual(
            HostReady.from(envelopeOf(HostReady, { node: 'v24' })),
            {
                node: 'v24',
            }
        )
        assert.throws(
            () => HostReady.from({ kind: 'ready', node: 'v24' }),
            RecordDecodeError
        )
    })

    test('a reply is frozen except its result, which its request kind validates into a copy', () => {
        const objectsOf = (value: unknown, out = new Set<object>()) => {
            if (value !== null && typeof value === 'object') {
                out.add(value)
                for (const item of Object.values(value)) objectsOf(item, out)
            }
            return out
        }
        const result = {
            data: { theme: { colors: ['red'] }, plugins: [{ name: 'p' }] },
            readSet: {
                entries: [
                    {
                        kind: 'module',
                        path: 'tx.config.ts',
                        digest: 'sha256:c',
                        scope: 'user',
                        selected: 'tx.config.ts',
                    },
                ],
                digest: 'sha256:r',
            },
        }
        const reply = HostResponse.from(
            envelopeOf(HostResponse, {
                id: 1,
                ok: true,
                result,
                readSetDigest: 'sha256:r',
                computeMs: 1,
            })
        )
        assert.ok(Object.isFrozen(reply) && reply.ok)
        // The result is handed on as received, never frozen: the session reads only the copy its kind's schema makes.
        assert.equal(reply.result, result)
        assert.ok(!Object.isFrozen(result) && !Object.isFrozen(result.data))
        const parsed = HOST_RESULTS.config.parse(reply.result, '$.value.result')
        assert.deepEqual(parsed, result)
        const received = objectsOf(result)
        for (const item of objectsOf(parsed)) assert.ok(!received.has(item))

        const failed = HostResponse.from(
            envelopeOf(HostResponse, {
                id: 2,
                ok: false,
                failure: { reason: 'oxide-unavailable', message: 'm' },
                readSetDigest: 'sha256:r',
                computeMs: 1,
            })
        )
        assert.ok(!failed.ok)
        const failure: { message: string } = failed.failure
        assert.ok(Object.isFrozen(failed) && Object.isFrozen(failure))
        assert.throws(() => {
            failure.message = 'changed'
        }, TypeError)
    })

    test('each result is validated by its request kind', () => {
        assert.deepEqual(HOST_RESULTS.build.parse({ css: '' }, '$'), {
            css: '',
        })
        assert.throws(
            () => HOST_RESULTS.build.parse({ css: 1 }, '$'),
            RecordDecodeError
        )
        assert.throws(
            () => HOST_RESULTS.scan.parse({ candidates: [1] }, '$'),
            RecordDecodeError
        )
        assert.deepEqual(HOST_RESULTS.reset.parse({}, '$'), {})
    })

    test('config data is JSON only', () => {
        assert.deepEqual(jsonValue.parse({ a: [1, 'b', null, true] }, '$'), {
            a: [1, 'b', null, true],
        })
        assert.throws(
            () => jsonValue.parse({ a: () => 1 }, '$'),
            RecordDecodeError
        )
        assert.throws(
            () => jsonValue.parse({ a: Number.NaN }, '$'),
            RecordDecodeError
        )
        assert.throws(
            () => jsonValue.parse(new Date(0), '$'),
            RecordDecodeError
        )
    })

    test('a catalogue summary round-trips', () => {
        const summary = {
            tailwind: { version: '4.3.3', packageDigest: 'sha256:p' },
            digest: 'sha256:d',
            prefix: null,
            classes: [
                { name: 'p-4', key: 'padding', modifiers: null },
                { name: 'bg-red-500', key: 'backgroundColor', modifiers: 0 },
                {
                    name: 'size-4',
                    key: 'width',
                    modifiers: null,
                    properties: 0,
                },
                { name: 'group', key: 'utilities', modifiers: null },
            ],
            modifierLists: [['50', '75']],
            admissionSignatures: [],
            propertyLists: [['width', 'height']],
            examples: [
                {
                    key: 'width',
                    name: 'size-4',
                    declarations: [
                        'width: calc(var(--spacing) * 4)',
                        'height: calc(var(--spacing) * 4)',
                    ],
                },
            ],
            variants: [],
            namespaces: [],
            variantTargets: [
                { selector: '&::placeholder', variant: 'placeholder' },
            ],
        }
        assert.deepEqual(
            CatalogueSummary.decode(CatalogueSummary.encode(summary)),
            summary
        )
    })
})
