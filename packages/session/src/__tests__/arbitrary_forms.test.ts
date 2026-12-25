import { EntryCompiler, type StateFacts } from '@tailwind-x/compiler'
import { analyzeModule } from '@tailwind-x/frontend'
import {
    type CandidateFormAnswer,
    declarationCells,
    EMPTY_THEME_PROJECTION,
    envelopeOf,
    type FactAnswer,
    HostReady,
    HostRequest,
    HostResponse,
} from '@tailwind-x/model'
import { ChildTailwindHost, HostProtocolError } from '@tailwind-x/tailwind'
import { describe, expect, test, vi } from 'vitest'
import { ArbitraryForms } from '../pipeline/arbitrary_forms.ts'

const BRACKETED = 'p-[1rem]'
const CANDIDATES = [
    'p-4',
    BRACKETED,
    'constructor',
    'toString',
    '__proto__',
    'hasOwnProperty',
] as const
const REFUSED: CandidateFormAnswer = {
    valid: false,
    reason: 'not parsed',
    arbitraryKinds: [],
}

function answer(name: string): CandidateFormAnswer {
    if (name !== 'p-4' && name !== BRACKETED) return REFUSED
    const value = name === BRACKETED ? '[1rem]' : '4'
    return {
        valid: true,
        canonical: name,
        syntax: {
            variants: [],
            utility: name,
            root: 'p',
            value,
            modifier: null,
            important: false,
            arbitraryKinds: name === BRACKETED ? ['value'] : [],
        },
    }
}

/** The real host and its record decoding; only the child transport is replaced. */
function hostWithForms(names: readonly string[]) {
    let receive: (message: unknown) => void = () => {}
    const kill = vi.fn<() => void>()
    const requests: HostRequest[] = []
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
                    requests.push(request)
                    const result =
                        request.kind === 'readSet'
                            ? { entries: [], digest: 'sha256:r' }
                            : {
                                  answers: Object.fromEntries(
                                      names.map((name) => [name, answer(name)])
                                  ),
                              }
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
    return { port, kill, requests }
}

const STATE: StateFacts = {
    variantSegment: () => null,
    variantNames: [],
    variantTargets: new Map(),
    prefix: null,
    rootsOf: () => [],
    theme: { prefix: null, namespaces: [], defaults: [], defaultValues: {} },
    tokenRoots: () => [],
}

// The ordinary bracketed candidate has a valid fact: strict admission needs its form as well.
const FACT: FactAnswer = {
    ok: true,
    unlisted: false,
    used: {
        candidate: BRACKETED,
        base: BRACKETED,
        variants: [],
        important: false,
        flags: 0,
        variantTarget: null,
        fact: {
            candidate: BRACKETED,
            important: false,
            key: { kind: 'key', key: 'padding' },
            target: '',
            properties: ['padding'],
            declarations: [],
            omitted: [],
            cells: [
                {
                    target: '',
                    cells: declarationCells({
                        property: 'padding',
                        link: false,
                    }),
                },
            ],
            variables: [],
        },
    },
}

async function strictCompile(forms: ArbitraryForms, names: readonly string[]) {
    const arbitrary = await forms.of('state', names)
    const file = '/project/a.ts'
    const source = `import { tx } from '@tailwind-x/core'
const s = tx.style({ padding: 'p-[1rem]' })
export const c = tx.className(s)
`
    return new EntryCompiler({
        entry: 'app',
        modules: new Map([[file, analyzeModule(source, { fileName: file })]]),
        links: new Map(),
        facts: {
            fact: (candidate) => (candidate === BRACKETED ? FACT : undefined),
            order: () => undefined,
        },
        state: STATE,
        namespace: 'app',
        theme: EMPTY_THEME_PROJECTION,
        scope: 'app',
        root: '/project',
        arbitrary,
    }).compile()
}

const INCOMPLETE = [
    { missing: CANDIDATES[0], names: [] },
    ...CANDIDATES.map((missing) => ({
        missing,
        names: CANDIDATES.filter((name) => name !== missing),
    })),
]

describe('candidate form answer ownership', () => {
    test.each(INCOMPLETE)(
        'the host rejects incomplete answers with keys $names',
        async ({ missing, names }) => {
            const { port, kill, requests } = hostWithForms(names)
            const candidates = [...CANDIDATES, ...CANDIDATES]
            try {
                const reply = port.candidateForms(candidates)
                await expect(reply).rejects.toBeInstanceOf(HostProtocolError)
                await expect(reply).rejects.toThrow(
                    `$.value.result.answers[${JSON.stringify(missing)}]`
                )
                expect(kill).toHaveBeenCalledOnce()
                expect(requests[0]).toMatchObject({
                    kind: 'candidateForms',
                    candidates,
                })
            } finally {
                port.restart()
            }
        }
    )

    test.each(INCOMPLETE)(
        'strict compilation rejects incomplete answers with keys $names',
        async ({ names }) => {
            const { port, kill } = hostWithForms(names)
            try {
                await expect(
                    strictCompile(new ArbitraryForms(port), CANDIDATES)
                ).rejects.toBeInstanceOf(HostProtocolError)
                expect(kill).toHaveBeenCalledOnce()
            } finally {
                port.restart()
            }
        }
    )

    test('complete own answers retain valid and invalid forms, even for repeated requests', async () => {
        const { port, kill } = hostWithForms(CANDIDATES)
        try {
            const { result } = await port.candidateForms([
                ...CANDIDATES,
                ...CANDIDATES,
            ])
            for (const name of CANDIDATES) {
                expect(Object.hasOwn(result.answers, name)).toBe(true)
                expect(result.answers[name]).toEqual(answer(name))
            }
            const forms = new ArbitraryForms(port)
            const literals = await forms.of('state', CANDIDATES)
            expect(literals.kinds(BRACKETED)).toEqual(['value'])
            for (const name of CANDIDATES.filter(
                (candidate) => candidate !== BRACKETED
            ))
                expect(literals.kinds(name)).toEqual([])
            expect(literals.kinds('unasked')).toBeUndefined()
            const program = await strictCompile(forms, CANDIDATES)
            expect(program.diagnostics.map(({ code }) => code)).toEqual([
                'TX1208',
            ])
            expect(program.candidates).not.toContain(BRACKETED)
            expect(kill).not.toHaveBeenCalled()
        } finally {
            port.restart()
        }
    })

    test('strict compilation retains the fallback for a genuinely unasked form', async () => {
        const names = CANDIDATES.filter((name) => name !== BRACKETED)
        const { port, kill } = hostWithForms(names)
        try {
            const program = await strictCompile(new ArbitraryForms(port), names)
            expect(program.diagnostics).toEqual([])
            expect(program.candidates).toContain(BRACKETED)
            expect(kill).not.toHaveBeenCalled()
        } finally {
            port.restart()
        }
    })
})
