import { describe, expect, test, vi } from 'vitest'
import type {
    CandidateFormAnswer,
    CatalogueSummary,
    FactAnswer,
    FactOptions,
    ReadEntry,
    ReadSet,
    ThemeProjection,
    ThemeSurface,
} from '@tailwind-x/model'
import type { ReadSetCheck } from '@tailwind-x/tailwind'
import { StateView } from '../knowledge/state_view.ts'
import type { EntryPipeline, EntrySpec } from '../pipeline/entry_pipeline.ts'
import type { StageClock } from '../pipeline/stage_clock.ts'
import {
    CandidateQuery,
    type CommittedState,
    type VerifiedHostReads,
} from './candidate_query.ts'

const SUMMARY: CatalogueSummary = {
    tailwind: { version: '4.3.5', packageDigest: 'sha256:pkg' },
    digest: 'sha256:sum',
    prefix: null,
    classes: [{ name: 'p-4', key: 'padding', modifiers: null }],
    modifierLists: [],
    admissionSignatures: [],
    propertyLists: [],
    examples: [],
    variants: [],
    namespaces: [],
    variantTargets: [],
}

const PROJECTION: ThemeProjection = {
    tailwind: 'sha256:tw',
    values: 'sha256:vals',
    tokens: [],
    defaultMode: null,
}

const SURFACE: ThemeSurface = {
    prefix: null,
    namespaces: [],
    defaults: [],
    defaultValues: {},
}

const SPEC: EntrySpec = {
    id: 'app',
    css: '/project/src/app.css',
    sources: [],
    exclude: [],
    cssCandidates: [],
    tailwindAutoSource: false,
    output: '/project/dist/app.css',
}

const P4_FACT: FactAnswer = {
    ok: false,
    reason: 'unavailable',
    unavailable: true,
    nearest: [],
}

const P4_FORMS: CandidateFormAnswer = {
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

const TW_READ: ReadEntry = {
    kind: 'stylesheet',
    scope: 'tailwind',
    path: 'node_modules/tailwindcss/index.css',
    digest: 'sha256:tw-file',
    selected: '',
}

const MODULE_READ: ReadEntry = {
    kind: 'module',
    scope: 'user',
    path: 'src/brand.mjs',
    digest: 'sha256:brand-mjs',
    selected: '',
}

const MANIFEST_READ: ReadEntry = {
    kind: 'manifest',
    scope: 'tailwind',
    path: 'node_modules/tailwindcss/package.json',
    digest: 'sha256:tw-pkg',
    selected: '',
}

const ENV_READ: ReadEntry = {
    kind: 'env',
    scope: 'user',
    path: 'NODE_ENV',
    digest: 'sha256:env',
    selected: '',
}

const PLUGIN_FILE_READ: ReadEntry = {
    kind: 'file',
    scope: 'user',
    path: 'src/tokens.json',
    digest: 'sha256:tokens',
    selected: '',
}

const PLUGIN_DIR_READ: ReadEntry = {
    kind: 'directory',
    scope: 'user',
    path: 'src/icons',
    digest: 'sha256:icons-dir',
    selected: '',
}

const PLUGIN_EXISTS_READ: ReadEntry = {
    kind: 'exists',
    scope: 'user',
    path: 'src/extra.json',
    digest: 'sha256:exists',
    selected: '',
}

const PLUGIN_LINK_READ: ReadEntry = {
    kind: 'link',
    scope: 'user',
    path: 'src/theme-link.json',
    digest: 'sha256:link',
    selected: '',
}

const USER_CSS_READ: ReadEntry = {
    kind: 'stylesheet',
    scope: 'user',
    path: 'src/app.css',
    digest: 'sha256:app-css',
    selected: '',
}

function makeCommitted(reads: readonly ReadEntry[]): CommittedState {
    return {
        root: '/project',
        summary: SUMMARY,
        reads,
        projection: PROJECTION,
        ruleSheet: { css: '.p-4{padding:1rem}', candidates: ['p-4'] },
    }
}

function makePipeline(opts: { includeForms?: boolean } = {}) {
    const includeForms = opts.includeForms ?? true
    const hostFacts = vi.fn<EntryPipeline['hostFacts']>(
        async (
            _candidates: readonly string[],
            _clock: StageClock,
            _options?: FactOptions
        ) => ({
            result: {
                answers: { 'p-4': P4_FACT },
                orders: _options?.bundles ? [['1']] : [],
                ...(includeForms ? { forms: { 'p-4': P4_FORMS } } : {}),
                ...(_options?.rules
                    ? { rules: { 'p-4': '.p-4{padding:1rem}' } }
                    : {}),
            },
            readSetDigest: 'sha256:rs',
            computeMs: 1,
            totalMs: 1,
        })
    )
    const stateReads = vi.fn<EntryPipeline['stateReads']>(async () => ({
        result: { entries: [TW_READ, USER_CSS_READ], digest: 'sha256:rs' },
        readSetDigest: 'sha256:rs',
        computeMs: 1,
        totalMs: 1,
    }))
    const view = new StateView(SUMMARY, SURFACE)
    const knowledge = vi.fn<EntryPipeline['knowledge']>(async () => ({
        summary: SUMMARY,
        view,
        surface: SURFACE,
        projection: PROJECTION,
        packageTokens: [],
    }))
    const reset = vi.fn<EntryPipeline['reset']>()
    return {
        pipeline: { knowledge, reset, hostFacts, stateReads },
        hostFacts,
    }
}

describe('CandidateQuery single-trip validate and verified-read deduplication', () => {
    test('validate answers in one hostFacts({ forms: true }) round trip', async () => {
        const { pipeline, hostFacts } = makePipeline({
            includeForms: true,
        })
        const reads: ReadSetCheck = {
            firstChanged: vi.fn<ReadSetCheck['firstChanged']>(() => null),
        }
        const query = new CandidateQuery(pipeline, reads)
        const results = await query.answer(
            SPEC,
            makeCommitted([TW_READ]),
            ['validate'],
            ['p-4']
        )
        expect(results.validate).toHaveLength(1)
        expect(results.validate[0]?.valid).toBe(true)
        expect(hostFacts).toHaveBeenCalledTimes(1)
        expect(hostFacts.mock.calls[0]?.[2]).toMatchObject({ forms: true })
    })

    test('skips preflight-verified child-held reads while re-hashing plugin fs reads and user stylesheets', async () => {
        const { pipeline } = makePipeline()
        const firstChanged = vi.fn<
            (root: string, readSet: ReadSet) => ReadEntry | null
        >(() => null)
        const allReads = [
            TW_READ,
            MODULE_READ,
            MANIFEST_READ,
            ENV_READ,
            PLUGIN_FILE_READ,
            PLUGIN_DIR_READ,
            PLUGIN_EXISTS_READ,
            PLUGIN_LINK_READ,
            USER_CSS_READ,
        ]
        const verified: VerifiedHostReads = {
            root: '/project',
            pid: 42,
            readSet: {
                entries: allReads,
                digest: 'sha256:rs',
            },
        }
        const query = new CandidateQuery(
            pipeline,
            { firstChanged },
            () => 42,
            () => verified
        )
        await query.answer(SPEC, makeCommitted(allReads), ['validate'], ['p-4'])
        expect(firstChanged).toHaveBeenCalledTimes(1)
        expect(firstChanged.mock.calls[0]?.[1].entries).toEqual([
            PLUGIN_FILE_READ,
            PLUGIN_DIR_READ,
            PLUGIN_EXISTS_READ,
            PLUGIN_LINK_READ,
            USER_CSS_READ,
        ])
    })

    test('skips ReadSetCheck completely when all committed reads are child-held and preflight-verified', async () => {
        const { pipeline } = makePipeline()
        const firstChanged = vi.fn<ReadSetCheck['firstChanged']>(() => null)
        const held = [TW_READ, MODULE_READ, MANIFEST_READ, ENV_READ]
        const verified: VerifiedHostReads = {
            root: '/project',
            pid: 42,
            readSet: { entries: held, digest: 'sha256:rs' },
        }
        const query = new CandidateQuery(
            pipeline,
            { firstChanged },
            () => 42,
            () => verified
        )
        await query.answer(SPEC, makeCommitted(held), ['validate'], ['p-4'])
        expect(firstChanged).not.toHaveBeenCalled()
    })

    test('re-hashes all committed reads when pid, root, or digest mismatches', async () => {
        const cases: {
            label: string
            verified: VerifiedHostReads
            pid: number
        }[] = [
            {
                label: 'pid mismatch',
                verified: {
                    root: '/project',
                    pid: 99,
                    readSet: { entries: [TW_READ], digest: 'sha256:rs' },
                },
                pid: 42,
            },
            {
                label: 'root mismatch',
                verified: {
                    root: '/other',
                    pid: 42,
                    readSet: { entries: [TW_READ], digest: 'sha256:rs' },
                },
                pid: 42,
            },
            {
                label: 'digest mismatch',
                verified: {
                    root: '/project',
                    pid: 42,
                    readSet: {
                        entries: [{ ...TW_READ, digest: 'sha256:different' }],
                        digest: 'sha256:rs',
                    },
                },
                pid: 42,
            },
        ]
        for (const c of cases) {
            const { pipeline } = makePipeline()
            const firstChanged = vi.fn<
                (root: string, readSet: ReadSet) => ReadEntry | null
            >(() => null)
            const query = new CandidateQuery(
                pipeline,
                { firstChanged },
                () => c.pid,
                () => c.verified
            )
            await query.answer(
                SPEC,
                makeCommitted([TW_READ]),
                ['validate'],
                ['p-4']
            )
            expect(firstChanged).toHaveBeenCalledTimes(1)
            expect(firstChanged.mock.calls[0]?.[1].entries).toEqual([TW_READ])
        }
    })

    test('answer serves validate, facts, rules, classify and order in one hostFacts call', async () => {
        const { pipeline, hostFacts } = makePipeline()
        const query = new CandidateQuery(pipeline, { firstChanged: () => null })
        const committed = makeCommitted([TW_READ])

        const all = await query.answer(
            SPEC,
            committed,
            ['validate', 'facts', 'rules', 'classify', 'order'],
            ['p-4']
        )
        expect(hostFacts).toHaveBeenCalledTimes(1)
        expect(hostFacts.mock.calls[0]?.[2]).toEqual({
            answers: true,
            forms: true,
            rules: true,
            committedRules: committed.ruleSheet,
            bundles: [['p-4']],
        })
        expect(all.validate).toHaveLength(1)
        expect(all.facts).toEqual([null])
        expect(all.rules).toEqual([
            { candidate: 'p-4', css: '.p-4{padding:1rem}' },
        ])
        expect(all.order).toEqual([1])

        hostFacts.mockClear()
        const rulesOrder = await query.answer(
            SPEC,
            committed,
            ['rules', 'order'],
            ['p-4']
        )
        expect(hostFacts).toHaveBeenCalledTimes(1)
        expect(hostFacts.mock.calls[0]?.[2]).toEqual({
            answers: false,
            rules: true,
            committedRules: committed.ruleSheet,
            bundles: [['p-4']],
        })
        expect(rulesOrder.rules).toEqual([
            { candidate: 'p-4', css: '.p-4{padding:1rem}' },
        ])
        expect(rulesOrder.order).toEqual([1])
    })
})
