// The catalogue layer's store record (architecture §7, I3): keyed by the catalogue id and the typegen options, so a hit plans no
// probe and asks the host nothing; every input of the layer still gives a miss.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type CatalogueSummary, themeSurface } from '@tailwind-x/model'
import { tempProject as project } from '@tailwind-x/testkit'
import { probeAnswers, type ThemeTypesInput } from '@tailwind-x/typegen'
import { describe, test, vi } from 'vitest'
import { FileKnowledgeStore } from '../store/knowledge_store.ts'
import { CatalogueCache, type ProbeAnswers } from '../types/catalogue_cache.ts'

const OPTIONS = {
    output: '.tx',
    splitByDomain: false,
    documentation: true,
    arbitrary: true,
}

const SUMMARY: CatalogueSummary = {
    tailwind: { version: '4.3.3', packageDigest: 'sha256:tailwind' },
    digest: 'sha256:knowledge',
    prefix: null,
    classes: [
        { name: 'p-2', key: 'padding', modifiers: null },
        { name: 'p-4', key: 'padding', modifiers: null },
        { name: 'flex', key: 'display', modifiers: null },
    ],
    modifierLists: [],
    admissionSignatures: [],
    propertyLists: [],
    examples: [],
    variants: [],
    namespaces: [
        {
            root: 'p',
            groups: [{ values: ['--spacing'], modifiers: [] }],
            paired: true,
        },
    ],
    variantTargets: [],
}

const THEME: ThemeTypesInput = {
    projection: { tokens: [] },
    surface: themeSurface({
        prefix: null,
        namespaces: SUMMARY.namespaces,
        variantNamespaces: [],
        keyRoots: new Map([['padding', ['p']]]),
        classKeys: new Map(
            SUMMARY.classes.map((item) => [item.name, item.key])
        ),
        theme: [],
    }),
}

/** A host that answers no probe, recording every request; `settled: false` reads more than the summary covers. */
class Host {
    readonly asked: (readonly string[])[] = []
    readonly #settled: boolean

    constructor(settled = true) {
        this.#settled = settled
    }

    readonly ask = (probes: readonly string[]): Promise<ProbeAnswers> => {
        this.asked.push(probes)
        return Promise.resolve({ answers: {}, settled: this.#settled })
    }
}

/** A cache with an empty memo, as a fresh process starts, over the store of `root`; `plan` is spied on. */
function freshCache(root: string, options = OPTIONS) {
    const cache = new CatalogueCache(
        options,
        new FileKnowledgeStore(root, 'read-write', 'v1')
    )
    return { cache, plan: vi.spyOn(cache.typegen, 'plan') }
}

describe('catalogue cache (architecture §7)', () => {
    test('a store hit plans no probe and asks the host nothing', async () => {
        const root = project({})
        const host = new Host()
        const first = freshCache(root)
        const rendered = await first.cache.catalogue(SUMMARY, THEME, host.ask)
        assert.equal(rendered.source, 'rendered')
        assert.equal(first.plan.mock.calls.length, 1)
        assert.equal(host.asked.length, 1)
        assert.ok(host.asked[0]!.length > 0, 'the layer has probes')

        const second = freshCache(root)
        const stored = await second.cache.catalogue(SUMMARY, THEME, host.ask)
        assert.equal(stored.source, 'store')
        assert.equal(second.plan.mock.calls.length, 0)
        assert.equal(host.asked.length, 1)
        assert.deepEqual(stored.catalogue, rendered.catalogue)
    })

    test('a layer whose probes read more than its summary covers is kept nowhere: each ask renders it again', async () => {
        const root = project({})
        const host = new Host(false)
        const { cache, plan } = freshCache(root)
        for (const _ of [1, 2])
            assert.equal(
                (await cache.catalogue(SUMMARY, THEME, host.ask)).source,
                'rendered'
            )
        assert.equal(plan.mock.calls.length, 2)
        const fresh = freshCache(root)
        assert.equal(
            (await fresh.cache.catalogue(SUMMARY, THEME, new Host().ask))
                .source,
            'rendered',
            'nothing was stored'
        )
    })

    test('a layer kept nowhere is named by its answers as well: two states of one summary write a layer each', () => {
        const { typegen } = freshCache(project({})).cache
        const answers = probeAnswers({})
        const shared = typegen.catalogue(SUMMARY, answers, THEME)
        assert.equal(shared.id, typegen.catalogueId(SUMMARY, THEME))
        const render = (answered: string) =>
            typegen.catalogue(SUMMARY, answers, THEME, answered)
        const one = render('sha256:padding')
        const other = render('sha256:height')
        assert.notEqual(one.id, other.id)
        assert.notEqual(one.id, shared.id)
        assert.ok(
            one.files.every((file) =>
                file.path.split(path.sep).includes(one.id)
            )
        )
    })

    test('the same answers are one layer, whether the probes read more than the summary covers or not', async () => {
        const root = project({})
        const unsettled = await freshCache(root).cache.catalogue(
            SUMMARY,
            THEME,
            new Host(false).ask
        )
        const settled = await freshCache(root).cache.catalogue(
            SUMMARY,
            THEME,
            new Host().ask
        )
        assert.equal(settled.source, 'rendered')
        assert.deepEqual(settled.catalogue, unsettled.catalogue)
    })

    test('another knowledge digest, theme input or typegen option misses and renders', async () => {
        const root = project({})
        const host = new Host()
        await freshCache(root).cache.catalogue(SUMMARY, THEME, host.ask)
        const misses = [
            { summary: { ...SUMMARY, digest: 'sha256:other' }, theme: THEME },
            {
                summary: SUMMARY,
                theme: {
                    ...THEME,
                    surface: { ...THEME.surface, prefix: 'tw' },
                },
            },
        ]
        for (const { summary, theme } of misses) {
            const { cache, plan } = freshCache(root)
            const { source } = await cache.catalogue(summary, theme, host.ask)
            assert.equal(source, 'rendered')
            assert.equal(plan.mock.calls.length, 1)
        }
        const moved = freshCache(root, { ...OPTIONS, output: 'types-out' })
        const { source, catalogue } = await moved.cache.catalogue(
            SUMMARY,
            THEME,
            host.ask
        )
        assert.equal(source, 'rendered')
        assert.ok(
            catalogue.files.every((file) => file.path.startsWith('types-out/'))
        )
    })
})

/** The store records of `root`, by file name, with their bytes. */
function records(root: string): Map<string, string> {
    const directory = path.join(root, 'node_modules/.cache/tailwind-x')
    if (!fs.existsSync(directory)) return new Map()
    return new Map(
        fs
            .readdirSync(directory)
            .sort()
            .map((name) => [
                name,
                fs.readFileSync(path.join(directory, name), 'utf8'),
            ])
    )
}

describe('a layer read or rendered ahead (architecture §8)', () => {
    test('is taken at its own turn: the host is asked once, and the store and memo are written there, as a render writes them', async () => {
        const root = project({})
        const host = new Host()
        const { cache, plan } = freshCache(root)
        assert.equal(await cache.ahead(SUMMARY, THEME, host.ask), 'rendered')
        assert.equal(host.asked.length, 1)
        assert.deepEqual(records(root), new Map(), 'nothing stored ahead')
        assert.equal(await cache.ahead(SUMMARY, THEME, host.ask), 'kept')
        const taken = await cache.catalogue(SUMMARY, THEME, host.ask)
        assert.equal(taken.source, 'ahead')
        assert.equal(host.asked.length, 1, 'its turn asks nothing')
        assert.equal(plan.mock.calls.length, 1)
        assert.equal(
            (await cache.catalogue(SUMMARY, THEME, host.ask)).source,
            'memory'
        )
        const plainRoot = project({})
        const plain = await freshCache(plainRoot).cache.catalogue(
            SUMMARY,
            THEME,
            new Host().ask
        )
        assert.deepEqual(taken.catalogue, plain.catalogue)
        assert.deepEqual(
            records(root),
            records(plainRoot),
            'the same store record'
        )
    })

    test('a layer no turn takes leaves the store as it was, and `forgetAhead` drops it', async () => {
        const root = project({})
        const host = new Host()
        const { cache, plan } = freshCache(root)
        await cache.ahead(SUMMARY, THEME, host.ask)
        cache.forgetAhead()
        assert.deepEqual(records(root), new Map())
        assert.equal(
            (await cache.catalogue(SUMMARY, THEME, host.ask)).source,
            'rendered'
        )
        assert.equal(plan.mock.calls.length, 2)
        assert.equal(host.asked.length, 2)
    })

    test('an unsettled layer is not kept: its turn renders it again', async () => {
        const root = project({})
        const host = new Host(false)
        const { cache } = freshCache(root)
        assert.equal(await cache.ahead(SUMMARY, THEME, host.ask), 'unsettled')
        assert.equal(
            (await cache.catalogue(SUMMARY, THEME, host.ask)).source,
            'rendered'
        )
        assert.equal(host.asked.length, 2)
    })

    test('a failure ahead is kept and raised at its own turn, which asks nothing; no later ahead asks until forgotten', async () => {
        const root = project({})
        const { cache, plan } = freshCache(root)
        const crash = new Error('the host crashed')
        const failing = (_probes: readonly string[]): Promise<ProbeAnswers> =>
            Promise.reject(crash)
        await assert.rejects(cache.ahead(SUMMARY, THEME, failing), crash)
        const other = { ...SUMMARY, digest: 'sha256:other' }
        const host = new Host()
        assert.equal(await cache.ahead(other, THEME, host.ask), 'skipped')
        assert.equal(await cache.ahead(SUMMARY, THEME, host.ask), 'kept')
        await assert.rejects(cache.catalogue(SUMMARY, THEME, host.ask), crash)
        assert.equal(host.asked.length, 0)
        assert.equal(plan.mock.calls.length, 1)
        assert.deepEqual(records(root), new Map(), 'nothing stored')
        // Taken once: the next call reads or renders as a call without `ahead()` does.
        assert.equal(
            (await cache.catalogue(SUMMARY, THEME, host.ask)).source,
            'rendered'
        )
        cache.forgetAhead()
        assert.equal(await cache.ahead(other, THEME, host.ask), 'rendered')
    })

    test('a stored layer read ahead is taken at its turn without another read; a memoized one needs nothing', async () => {
        const root = project({})
        await freshCache(root).cache.catalogue(SUMMARY, THEME, new Host().ask)
        const before = records(root)
        const host = new Host()
        const { cache, plan } = freshCache(root)
        assert.equal(await cache.ahead(SUMMARY, THEME, host.ask), 'store')
        const taken = await cache.catalogue(SUMMARY, THEME, host.ask)
        assert.equal(taken.source, 'ahead')
        assert.equal(plan.mock.calls.length, 0)
        assert.equal(host.asked.length, 0)
        assert.deepEqual(records(root), before)
        assert.equal(await cache.ahead(SUMMARY, THEME, host.ask), 'memory')
    })
})
