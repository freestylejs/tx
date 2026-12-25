/**
 * The universe oracle: every finite class and variant segment one installed Tailwind has for a stylesheet, derived
 * without its completion lists. Names are proposed from the registry, from the words of the installed bundle, of the
 * loaded Tailwind's memory and of the theme crossed with the functional roots, and from the words a fixture knows about
 * its own utilities; a name is a class when Tailwind prints CSS for it.
 */
import { InstalledTailwind, type OracleSheet } from './installed.ts'
import type {
    CrossRequest,
    OracleTask,
    RegistryAnswer,
    ValueRead,
    VariantsAnswer,
} from './protocol.ts'
import {
    askShard,
    inParallel,
    SHARD_LIMITS,
    type ShardLimits,
} from './shards.ts'
import { bundleWords, isFiniteWord, themeSuffixes } from './words.ts'

export type NameSource =
    | 'static'
    | 'bare'
    | 'bundle'
    | 'held'
    | 'theme'
    | 'fixture'
    /** A name the baseline's whole cross found, still a class here. */
    | 'baseline'

export interface UniverseClass {
    /** The name without the installation prefix. */
    readonly name: string
    readonly sources: readonly NameSource[]
    /** An auxiliary theme companion no other source names: outside the finite obligation. */
    readonly companion: boolean
}

export interface ClassUniverse {
    readonly registry: RegistryAnswer
    readonly classes: ReadonlyMap<string, UniverseClass>
    readonly pairs: number
}

/**
 * How much of the cross product is asked. `full` crosses every word with every root. `changed` starts from the classes a
 * full cross found on the baseline stylesheet of the same install and crosses what the stylesheet changed: every word
 * with each root registered anew or again, and every suffix of each new or changed theme entry with every root. `roots`
 * crosses every word with the named roots alone.
 */
export type UniverseScope =
    | { readonly kind: 'full' }
    | { readonly kind: 'roots'; readonly roots: readonly string[] }
    | { readonly kind: 'changed'; readonly baseline: ClassUniverse }

export interface UniverseOptions {
    /** Child processes at a time. */
    readonly workers: number
    readonly limits: ShardLimits
    /** Root slices a whole cross is split into. */
    readonly chunks: number
}

export const UNIVERSE_OPTIONS: UniverseOptions = {
    workers: 2,
    limits: SHARD_LIMITS,
    chunks: 2,
}

export class UniverseOracle {
    readonly install: InstalledTailwind
    readonly #options: UniverseOptions
    #bundle: Promise<ReadonlySet<string>> | null = null

    constructor(
        install: InstalledTailwind,
        options: UniverseOptions = UNIVERSE_OPTIONS
    ) {
        this.install = install
        this.#options = options
    }

    /** The words of the installed bundle, read once. */
    bundle(): Promise<ReadonlySet<string>> {
        return (this.#bundle ??= bundleWords(this.install.bundle))
    }

    /** The words Tailwind holds in memory with `sheet` loaded. */
    held(sheet: OracleSheet): Promise<readonly string[]> {
        return this.#ask(sheet, { kind: 'held' })
    }

    /** The roots of `sheet` whose universe is not known to be whole, with how each reads a value. */
    reads(sheet: OracleSheet): Promise<readonly ValueRead[]> {
        return this.#ask(sheet, { kind: 'reads' })
    }

    registry(sheet: OracleSheet): Promise<RegistryAnswer> {
        return this.#ask(sheet, { kind: 'registry' })
    }

    /** Every finite class of `sheet`; `fixture` words are ones its own plugins or utilities accept. */
    async classes(
        sheet: OracleSheet,
        scope: UniverseScope,
        fixture: readonly string[] = []
    ): Promise<ClassUniverse> {
        const [registry, bundle, held] = await Promise.all([
            this.registry(sheet),
            this.bundle(),
            this.held(sheet).then((words) => new Set(words)),
        ])
        const plan = planOf(registry, { bundle, held, fixture }, scope)
        const answers = await inParallel(
            this.#sliced(plan.crosses).map(
                (crosses, at) => () =>
                    this.#ask(sheet, {
                        kind: 'classes',
                        names: at === 0 ? plan.names : [],
                        crosses,
                    })
            ),
            this.#options.workers
        )
        const companions = new Set(registry.companions)
        const sources = new NameSources(
            registry,
            { bundle, held, fixture },
            scope
        )
        const classes = new Map<string, UniverseClass>()
        for (const name of new Set(answers.flatMap(({ names }) => names))) {
            const found = sources.of(name)
            classes.set(name, {
                name,
                sources: found,
                companion:
                    found.every((source) => source === 'theme') &&
                    sources
                        .valuesOf(name)
                        .some((value) => companions.has(value)),
            })
        }
        return {
            registry,
            classes,
            pairs: answers.reduce((sum, { pairs }) => sum + pairs, 0),
        }
    }

    /** The variant segments of `sheet`; `wide` also proposes the bundle's words as values. */
    async variants(
        sheet: OracleSheet,
        registry: RegistryAnswer,
        wide: boolean
    ): Promise<VariantsAnswer> {
        const words = new Set(
            registry.theme.flatMap(({ key }) => [...themeSuffixes(key)])
        )
        if (wide)
            for (const word of [
                ...(await this.bundle()),
                ...(await this.held(sheet)),
            ])
                words.add(word)
        return this.#ask(sheet, { kind: 'variants', words: [...words] })
    }

    /** The CSS Tailwind prints for each candidate, spelled in full; `null` when it prints none. */
    css(
        sheet: OracleSheet,
        candidates: readonly string[]
    ): Promise<readonly (string | null)[]> {
        return this.#ask(sheet, { kind: 'css', candidates })
    }

    #ask<K extends OracleTask['kind']>(
        sheet: OracleSheet,
        task: Parameters<typeof askShard<K>>[0]['task']
    ) {
        return askShard<K>(
            { tailwind: this.install.directory, sheet, task },
            this.#options.limits
        )
    }

    /** The crosses in deterministic chunks of roots, each for one child; small plans stay in one. */
    #sliced(crosses: readonly CrossRequest[]): CrossRequest[][] {
        const pairs = crosses.reduce(
            (sum, { roots, words }) => sum + roots.length * words.length,
            0
        )
        const chunks = pairs < 100_000 ? 1 : this.#options.chunks
        return Array.from({ length: chunks }, (_, chunk) =>
            crosses.map((cross) => ({
                ...cross,
                roots: cross.roots.filter((_root, at) => at % chunks === chunk),
            }))
        )
    }
}

/** The vocabulary crossed with the roots, besides the theme's suffixes. */
interface Vocabulary {
    readonly bundle: ReadonlySet<string>
    readonly held: ReadonlySet<string>
    readonly fixture: readonly string[]
}

interface ClassPlan {
    readonly names: readonly string[]
    readonly crosses: readonly CrossRequest[]
}

/** What a scope asks: the whole names, and the crosses of roots with words. */
function planOf(
    registry: RegistryAnswer,
    { bundle, held, fixture }: Vocabulary,
    scope: UniverseScope
): ClassPlan {
    const own = fixture.filter(isFiniteWord)
    const roots = registry.functional.map(([root]) => root)
    const words = [
        ...new Set([
            ...bundle,
            ...held,
            ...registry.theme.flatMap(({ key }) => [...themeSuffixes(key)]),
            ...own,
        ]),
    ]
    const names = [...registry.statics, ...roots]
    if (scope.kind === 'full')
        return { names, crosses: [{ roots, words, prefilter: true }] }
    if (scope.kind === 'roots')
        return {
            names: [],
            crosses: [{ roots: scope.roots, words, prefilter: true }],
        }
    const { baseline } = scope
    const known = new Map(baseline.registry.functional)
    const theme = new Map(
        baseline.registry.theme.map((fact) => [fact.key, fact])
    )
    const changed = registry.theme.filter((fact) => {
        const before = theme.get(fact.key)
        return before?.value !== fact.value || before.options !== fact.options
    })
    return {
        names: [...names, ...baseline.classes.keys()],
        crosses: [
            {
                roots: registry.functional
                    .filter(([root, count]) => known.get(root) !== count)
                    .map(([root]) => root),
                words,
                prefilter: true,
            },
            {
                roots,
                words: [
                    ...new Set([
                        ...changed.flatMap(({ key }) => [
                            ...themeSuffixes(key),
                        ]),
                        ...own,
                    ]),
                ],
                prefilter: true,
            },
        ],
    }
}

/** Where a name comes from: every source that proposes it, read off the name alone. */
class NameSources {
    readonly #statics: ReadonlySet<string>
    readonly #roots: ReadonlySet<string>
    readonly #bundle: ReadonlySet<string>
    readonly #held: ReadonlySet<string>
    readonly #theme: ReadonlySet<string>
    readonly #fixture: ReadonlySet<string>
    readonly #baseline: ReadonlyMap<string, UniverseClass>

    constructor(
        registry: RegistryAnswer,
        { bundle, held, fixture }: Vocabulary,
        scope: UniverseScope
    ) {
        this.#statics = new Set(registry.statics)
        this.#roots = new Set(registry.functional.map(([root]) => root))
        this.#bundle = bundle
        this.#held = held
        this.#theme = new Set(
            registry.theme.flatMap(({ key }) => [...themeSuffixes(key)])
        )
        this.#fixture = new Set(fixture)
        this.#baseline =
            scope.kind === 'changed' ? scope.baseline.classes : new Map()
    }

    /** The values `name` has under the registered roots it extends. */
    valuesOf(name: string): string[] {
        const values: string[] = []
        for (
            let at = name.indexOf('-', 1);
            at > 0;
            at = name.indexOf('-', at + 1)
        )
            if (this.#roots.has(name.slice(0, at)))
                values.push(name.slice(at + 1))
        return values
    }

    of(name: string): NameSource[] {
        const values = this.valuesOf(name)
        const sources: NameSource[] = []
        if (this.#statics.has(name)) sources.push('static')
        if (this.#roots.has(name)) sources.push('bare')
        if (values.some((value) => this.#bundle.has(value)))
            sources.push('bundle')
        // Memory holds the words of the bundle and the theme too: it is a source where they are none.
        if (
            values.some(
                (value) =>
                    this.#held.has(value) &&
                    !this.#bundle.has(value) &&
                    !this.#theme.has(value)
            )
        )
            sources.push('held')
        if (values.some((value) => this.#theme.has(value)))
            sources.push('theme')
        if (values.some((value) => this.#fixture.has(value)))
            sources.push('fixture')
        if (sources.length === 0 && this.#baseline.has(name))
            sources.push('baseline')
        return sources
    }
}
