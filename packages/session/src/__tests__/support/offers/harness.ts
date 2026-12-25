/**
 * The offered = accepted harness over one fixture of one installed Tailwind: a real `prepare`, the generated types as
 * TypeScript expands them, every offered pair through the real compiler, and the independent oracle's classes and
 * variants against both. It needs no test runner: the canary script runs the same code.
 */
import path from 'node:path'
import type {
    ClassUniverse,
    OracleSheet,
    UniverseOracle,
    UniverseScope,
    ValueRead,
    VariantsAnswer,
} from '@tailwind-x/testkit'
import { Session } from '../../../session.ts'
import {
    aliasFindings,
    anchorFindings,
    type Finding,
    forwardFindings,
    type OracleName,
    pairId,
    probeFindings,
    readFindings,
    reverseFindings,
    type SegmentFact,
} from './comparison.ts'
import { compileModules, type Pair } from './compiled_modules.ts'
import { DEAD_VARIANTS, type OfferFixture, probesOf } from './fixtures.ts'
import { generatedOffers, type Offers } from './generated_offers.ts'

const ENTRY = 'app'

/** The modifier each class is written with once: an opacity of a color, a line height of a font size. */
const MODIFIER = '50'

export interface FixtureReport {
    readonly tailwind: string
    readonly fixture: string
    readonly findings: readonly Finding[]
    /** How much was checked: an empty check is no pass. */
    readonly counts: Readonly<
        Record<
            | 'offered'
            | 'oracle'
            | 'aliases'
            | 'segments'
            | 'pairs'
            | 'modified',
            number
        >
    >
    readonly ms: Readonly<Record<string, number>>
    /** The classes found: a full one is the baseline of the install's other fixtures. */
    readonly universe: ClassUniverse
}

/** The alias the styling guide gives a segment: camelCase, `@` spelled `at-`; brackets and the like have none. */
export function guideAlias(segment: string): string | null {
    if (segment === '' || /[^\w@.-]/u.test(segment)) return null
    const name = segment.startsWith('@') ? `at-${segment.slice(1)}` : segment
    return `$${name
        .split('-')
        .map((part, at) =>
            at === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)
        )
        .join('')}`
}

/** Wall time per step, in milliseconds. */
class Stopwatch {
    readonly ms: Record<string, number> = {}

    async time<T>(step: string, work: () => T | Promise<T>): Promise<T> {
        const start = performance.now()
        try {
            return await work()
        } finally {
            this.ms[step] = Math.round(performance.now() - start)
        }
    }
}

export interface FixtureRun {
    readonly oracle: UniverseOracle
    readonly fixture: OfferFixture
    /** The project: the fixture's files with the oracle's Tailwind installed. */
    readonly root: string
    readonly scope: UniverseScope
}

/** What the oracle found of the fixture's stylesheet. */
interface Found {
    readonly universe: ClassUniverse
    readonly reads: readonly ValueRead[]
    readonly variants: VariantsAnswer
}

/** Runs one fixture and compares what it offers with what it accepts. */
export async function runFixture(run: FixtureRun): Promise<FixtureReport> {
    const { oracle, fixture, root } = run
    const clock = new Stopwatch()
    const sheet: OracleSheet = {
        base: path.join(root, 'src'),
        css: fixture.css + fixture.projected,
    }
    const found = clock
        .time('oracle classes', () =>
            oracle.classes(sheet, run.scope, fixture.words)
        )
        .then(async (universe) => ({
            universe,
            reads: await clock.time('oracle reads', () => oracle.reads(sheet)),
            variants: await clock.time('oracle variants', () =>
                oracle.variants(
                    sheet,
                    universe.registry,
                    run.scope.kind === 'full'
                )
            ),
        }))
    // The oracle runs beside the session; a failure of either is the run's, and neither is left unobserved.
    const [session, oracled] = await Promise.allSettled([
        clock.time('session start', () =>
            Session.start({ root, css: 'served' })
        ),
        found,
    ])
    if (session.status === 'rejected') throw session.reason
    try {
        if (oracled.status === 'rejected') throw oracled.reason
        return await observe(run, session.value, sheet, oracled.value, clock)
    } finally {
        await session.value.dispose()
    }
}

async function observe(
    { oracle, fixture, root }: FixtureRun,
    session: Session,
    sheet: OracleSheet,
    found: Found,
    clock: Stopwatch
): Promise<FixtureReport> {
    const { prefix } = fixture
    const { universe, reads, variants } = found
    await clock.time('prepare', () => session.prepare())
    const offers = await clock.time('types', () => generatedOffers(root))
    const names = oracleNames(universe, prefix)
    const keys = await clock.time('classify', () => keysOf(session, names))
    const pairs = pairsOf(offers, names, keys, fixture)
    const compiled = await clock.time('compile', () =>
        compileModules(session, ENTRY, prefix, pairs, [...offers.aliases])
    )
    const offered = [
        ...new Set([...offers.byKey.values()].flatMap((set) => [...set])),
    ]
    const dead = DEAD_VARIANTS.map((segment) => `${prefix}${segment}:flex`)
    const printed = await clock.time('oracle css', () =>
        oracle.css(sheet, [...offered, ...dead])
    )
    // A class Tailwind prints with a modifier keeps its key (keys-and-merging §3.1 step 2): each is a right spelling there.
    const modifiable = names.flatMap(({ spelling }) => {
        const key = keys.get(spelling)
        return key === undefined || spelling.includes('/')
            ? []
            : [{ key, spelling: `${spelling}/${MODIFIER}` }]
    })
    const modifiedCss = await clock.time('oracle modifiers', () =>
        oracle.css(
            sheet,
            modifiable.map(({ spelling }) => spelling)
        )
    )
    const modified = modifiable.filter((_, at) => modifiedCss[at] !== null)
    const probes = [
        ...probesOf(fixture),
        ...modified.map(({ key, spelling }) => ({
            key,
            spelling,
            valid: true,
        })),
        ...dead.flatMap((spelling, at) =>
            printed[offered.length + at] === null
                ? [{ key: 'display', spelling, valid: false }]
                : []
        ),
    ]
    const findings = [
        ...readFindings(reads),
        ...forwardFindings({
            byKey: offers.byKey,
            oracle: names,
            keys,
            rejected: compiled.rejected,
            printed: new Set(),
            emitted: compiled.emitted,
            markers: new Set(),
        }),
        ...reverseFindings({
            byKey: offers.byKey,
            oracle: names,
            keys,
            rejected: compiled.rejected,
            printed: new Set(offered.filter((_, at) => printed[at] !== null)),
            emitted: compiled.emitted,
            markers: new Set([`${prefix}group`, `${prefix}peer`]),
        }),
        ...anchorFindings({
            anchors: fixture.anchors,
            byKey: offers.byKey,
            keys,
            oracle: new Set(names.map(({ spelling }) => spelling)),
            accepts: offers.accepts,
        }),
        ...probeFindings({
            // A dead variant's spelling is an open form for the types; only the compiler can refuse it.
            probes,
            rejected: compiled.rejected,
            accepts: (key, spelling) =>
                !dead.includes(spelling) && offers.accepts(key, spelling),
        }),
        ...aliasFindings({
            aliases: offers.aliases,
            compiled: compiled.segments,
            rejected: compiled.rejectedAliases,
            segments: segmentsOf(variants, universe),
            aliasOf: guideAlias,
        }),
        ...fixture.aliases
            .filter((alias) => !offers.aliases.has(alias))
            .map((alias): Finding => ({
                rule: 'missing-alias',
                spelling: alias,
                key: null,
                source: 'written by hand',
            })),
    ]
    return {
        tailwind: oracle.install.version,
        fixture: fixture.name,
        findings,
        counts: {
            offered: offered.length,
            oracle: names.length,
            aliases: offers.aliases.size,
            segments: variants.segments.length,
            pairs: pairs.length,
            modified: modified.length,
        },
        ms: clock.ms,
        universe,
    }
}

const oracleNames = (universe: ClassUniverse, prefix: string): OracleName[] =>
    [...universe.classes.values()].map(({ name, sources, companion }) => ({
        spelling: prefix + name,
        sources,
        companion,
    }))

/** The compiler's key of each name it takes. */
async function keysOf(
    session: Session,
    names: readonly OracleName[]
): Promise<Map<string, string>> {
    await session.commit(await session.build())
    const spellings = names.map(({ spelling }) => spelling)
    const { classify: answers } = await session.candidates(
        ENTRY,
        ['classify'],
        spellings
    )
    const keys = new Map<string, string>()
    for (const { candidate, key, css } of answers)
        if (key !== null) keys.set(candidate, key)
        else if (css !== null) keys.set(candidate, 'utilities')
    return keys
}

/** Every offered pair, every oracle class under the compiler's key, and every probe. */
function pairsOf(
    offers: Offers,
    names: readonly OracleName[],
    keys: ReadonlyMap<string, string>,
    fixture: OfferFixture
): Pair[] {
    const pairs = new Map<string, Pair>()
    const add = (key: string, spelling: string) =>
        pairs.set(pairId(key, spelling), { key, spelling })
    for (const [key, literals] of offers.byKey)
        for (const spelling of literals) add(key, spelling)
    for (const { spelling } of names) {
        const key = keys.get(spelling)
        if (key !== undefined) add(key, spelling)
    }
    for (const { key, spelling } of probesOf(fixture)) add(key, spelling)
    for (const segment of DEAD_VARIANTS)
        add('display', `${fixture.prefix}${segment}:flex`)
    return [...pairs.values()]
}

/** A static variant is always an obligation; a functional one's value is when the theme has it. */
function segmentsOf(
    variants: VariantsAnswer,
    universe: ClassUniverse
): SegmentFact[] {
    const theme = new Set(
        universe.registry.theme.flatMap(({ key }) =>
            key
                .replace(/^--/u, '')
                .split('-')
                .map((_, at, parts) => parts.slice(at).join('-'))
        )
    )
    return variants.segments.map(({ segment, variant, kind, live }) => ({
        segment,
        variant,
        live,
        obliged:
            kind === 'static' ||
            (kind === 'functional' &&
                theme.has(segment.slice(variant.length).replace(/^-/u, ''))),
    }))
}
