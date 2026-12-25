import type { AuthoringKey } from '../keys/key_rule.ts'
import { type CertificationEntry, CertificationIndex } from './certification.ts'
import {
    type ClassFact,
    deriveClassFact,
    type FactScope,
    type KeyInputs,
    keyInputs,
    MergeFactMemo,
    valuePropertiesOf,
} from './class_facts.ts'
import { type ClassSketch, SketchCellMemo, sketchOf } from './class_sketch.ts'
import { entryDeclarations } from './declarations.ts'
import {
    type CatalogueClass,
    namespacesByRoot,
    type RootNamespaces,
    type TailwindEvidence,
} from './evidence.ts'
import { segment } from '../text/segment.ts'
import { VariableGraph, type VariableFacts } from './variable_graph.ts'

/**
 * Knowledge of one stylesheet's catalogue (architecture §4.2): every class's facts,
 * the variable graph, value properties per root, certification, and the
 * theme namespaces each root asks for.
 */
export interface Knowledge {
    /** The facts of a catalogue class. */
    fact(candidate: string): ClassFact | undefined
    /** Every catalogue class, in catalogue order. */
    readonly candidates: readonly string[]
    /** The class's position in the stylesheet's order, or null. */
    rank(candidate: string): bigint | null
    /** The narrowing flags of a catalogue class (keys-and-merging §4.3). */
    flags(candidate: string): number
    readonly certification: CertificationIndex
    /** The roots that take values from theme namespace `--N`. */
    namespaceRoots(namespace: string): readonly string[]
    /** The theme namespaces a functional root asks for. */
    namespaces(root: string): RootNamespaces | undefined
    /** The facts of a used class outside the catalogue (an arbitrary value, a modifier). */
    deriveUsed(evidence: CatalogueClass, resolveBase?: ResolveBase): ClassFact
}

/** Builds the variable graph of a list of classes. */
export function graphOf(classes: Iterable<CatalogueClass>): VariableGraph {
    const graph = new VariableGraph()
    for (const evidence of classes)
        graph.addClass(
            evidence.entries.map((entry) => entryDeclarations(entry))
        )
    return graph
}

/** The functional root a class's step 8 uses (§3.1 step 8), or null. */
export function rootOf(
    evidence: CatalogueClass,
    functionalRoots: ReadonlySet<string>
): string | null {
    const parse = evidence.candidate
    if (parse?.kind === 'functional' && parse.hasValue) return parse.root
    // The longest functional root the name extends, equal or followed by `-`; a name's theme prefix (`tw:`) is no part of it.
    const name = segment(evidence.name, ':').at(-1) ?? evidence.name
    for (let end = name.length; end > 0; end = name.lastIndexOf('-', end - 1)) {
        const prefix = name.slice(0, end)
        if (functionalRoots.has(prefix)) return prefix
    }
    return null
}

/** The candidate without its modifier (`text-sm/6` → `text-sm`). */
export function unmodifiedCandidate(evidence: CatalogueClass): string | null {
    const modifier = evidence.candidate?.modifier
    if (modifier === undefined || modifier === null) return null
    const suffix = `/${modifier}`
    return evidence.name.endsWith(suffix)
        ? evidence.name.slice(0, -suffix.length)
        : null
}

/** Resolve an emitting class outside the finite catalogue, in the same state. */
export type ResolveBase = (candidate: string) => ClassFact | undefined

/** How a catalogue decides facts. */
export interface CatalogueOptions {
    readonly keyFacts: VariableFacts
    readonly mergeFacts: VariableFacts
    /** The fact of a class outside the catalogue (its modifier-less form). */
    readonly outside?: (candidate: string) => ClassFact | undefined
    /** Functional roots besides the catalogue's own, for step 8's root of a class. */
    readonly roots?: ReadonlySet<string>
    /** The value properties of a root decided elsewhere (the stable-key rule: Level 1's roots), or undefined. */
    readonly rootValueProperties?: (
        root: string
    ) => readonly string[] | undefined
}

/**
 * The shared mechanics of a catalogue: facts on demand, value properties
 * per root. Level 1 and Level 2 differ only in their options.
 */
export class CatalogueFacts {
    readonly #byCandidate: ReadonlyMap<string, CatalogueClass>
    readonly #functionalRoots: ReadonlySet<string>
    readonly #byRoot = new Map<string, CatalogueClass[]>()
    readonly #valueProperties = new Map<string, readonly string[]>()
    readonly #facts = new Map<string, ClassFact | null>()
    /** Root analysis and the subsequent fact consume the same inputs; release after deriving the fact. */
    readonly #pendingInputs = new Map<CatalogueClass, KeyInputs>()
    readonly #options: CatalogueOptions
    readonly scope: FactScope

    constructor(classes: readonly CatalogueClass[], options: CatalogueOptions) {
        this.#options = options
        this.#byCandidate = new Map(
            classes.map((evidence) => [evidence.name, evidence])
        )
        const roots = new Set<string>(options.roots ?? [])
        for (const evidence of classes)
            if (evidence.candidate?.kind === 'functional')
                roots.add(evidence.candidate.root)
        this.#functionalRoots = roots
        for (const evidence of classes) {
            if (
                evidence.candidate?.kind !== 'functional' ||
                !evidence.candidate.hasValue
            )
                continue
            const list = this.#byRoot.get(evidence.candidate.root)
            if (list) list.push(evidence)
            else this.#byRoot.set(evidence.candidate.root, [evidence])
        }
        this.scope = {
            keyFacts: options.keyFacts,
            mergeFacts: options.mergeFacts,
            mergeMemo: new MergeFactMemo(options.mergeFacts),
            valueProperties: (evidence) => {
                const root = rootOf(evidence, this.#functionalRoots)
                return root === null ? [] : this.valueProperties(root)
            },
            unmodifiedKey: (evidence) => this.#unmodifiedKey(evidence),
        }
    }

    /** Whether a root is functional in this catalogue. */
    hasRoot(root: string): boolean {
        return this.#functionalRoots.has(root)
    }

    evidence(candidate: string): CatalogueClass | undefined {
        return this.#byCandidate.get(candidate)
    }

    /** The value properties of a functional root (§3.1 step 8). */
    valueProperties(root: string): readonly string[] {
        const decided = this.#options.rootValueProperties?.(root)
        if (decided !== undefined) return decided
        let cached = this.#valueProperties.get(root)
        if (cached === undefined) {
            const inputs: KeyInputs[] = (this.#byRoot.get(root) ?? []).map(
                (evidence) => {
                    const known = this.#pendingInputs.get(evidence)
                    if (known !== undefined) return known
                    const derived = keyInputs(evidence, this.#options.keyFacts)
                    if (!this.#facts.has(evidence.name))
                        this.#pendingInputs.set(evidence, derived)
                    return derived
                }
            )
            cached = valuePropertiesOf(inputs)
            this.#valueProperties.set(root, cached)
        }
        return cached
    }

    /** The facts of a catalogue class, derived once. */
    fact(candidate: string): ClassFact | undefined {
        const cached = this.#facts.get(candidate)
        if (cached !== undefined) return cached ?? undefined
        const evidence = this.#byCandidate.get(candidate)
        if (!evidence) return undefined
        this.#facts.set(candidate, null)
        const inputs =
            this.#pendingInputs.get(evidence) ??
            keyInputs(evidence, this.#options.keyFacts)
        this.#pendingInputs.set(evidence, inputs)
        try {
            const fact = deriveClassFact(evidence, this.scope, inputs)
            this.#facts.set(candidate, fact)
            return fact
        } finally {
            this.#pendingInputs.delete(evidence)
        }
    }

    #unmodifiedKey(
        evidence: CatalogueClass,
        resolveBase?: ResolveBase
    ): AuthoringKey | null {
        const base = unmodifiedCandidate(evidence)
        if (base === null) return null
        const fact =
            this.fact(base) ??
            this.#options.outside?.(base) ??
            resolveBase?.(base)
        return fact?.key ?? null
    }

    /** The facts of a class outside the catalogue, under the same scope. */
    derive(evidence: CatalogueClass, resolveBase?: ResolveBase): ClassFact {
        return (
            this.fact(evidence.name) ??
            deriveClassFact(evidence, {
                ...this.scope,
                unmodifiedKey: (entry) =>
                    this.#unmodifiedKey(entry, resolveBase),
            })
        )
    }
}

const parseRank = (order: string | null): bigint | null =>
    order === null ? null : BigInt(order)

/** Level 1: the installed Tailwind's own stylesheet, with no project input (architecture §4.3). */
export class LevelOneKnowledge implements Knowledge {
    readonly evidence: TailwindEvidence
    readonly graph: VariableGraph
    readonly candidates: readonly string[]
    readonly #catalogue: CatalogueFacts
    readonly #ranks: ReadonlyMap<string, bigint>
    readonly #namespaceRoots = new Map<string, string[]>()
    readonly #namespaces: ReadonlyMap<string, RootNamespaces>
    /** Sketches by candidate; `null` for a class without a fact. */
    readonly #sketches = new Map<string, ClassSketch | null>()
    readonly #sketchCells = new SketchCellMemo()
    /** Every class's sketch came with the evidence (a store record): a class without one has no fact. */
    readonly #sketched: boolean
    #certification: CertificationIndex | undefined
    /** Certification entries by candidate; `null` for a class without a sketch or a rank. */
    readonly #entries = new Map<string, CertificationEntry | null>()

    /** `sketches`: what `sketches()` gave for the same evidence, as the store record keeps it. */
    constructor(evidence: TailwindEvidence, sketches?: readonly ClassSketch[]) {
        this.evidence = evidence
        this.#sketched = sketches !== undefined
        for (const sketch of sketches ?? [])
            this.#sketches.set(sketch.candidate, sketch)
        this.graph = graphOf(evidence.catalogue)
        this.candidates = evidence.catalogue.map((item) => item.name)
        this.#catalogue = new CatalogueFacts(evidence.catalogue, {
            keyFacts: this.graph,
            mergeFacts: this.graph,
        })
        const ranks = new Map<string, bigint>()
        for (const item of this.evidence.catalogue) {
            const rank = parseRank(item.order)
            if (rank !== null) ranks.set(item.name, rank)
        }
        this.#ranks = ranks
        this.#namespaces = namespacesByRoot(evidence.namespaces)
        for (const [root, namespaces] of this.#namespaces)
            for (const namespace of namespaces.value) {
                const list = this.#namespaceRoots.get(namespace)
                if (list) list.push(root)
                else this.#namespaceRoots.set(namespace, [root])
            }
    }

    fact(candidate: string): ClassFact | undefined {
        return this.#catalogue.fact(candidate)
    }

    classEvidence(candidate: string): CatalogueClass | undefined {
        return this.#catalogue.evidence(candidate)
    }

    valueProperties(root: string): readonly string[] {
        return this.#catalogue.valueProperties(root)
    }

    hasRoot(root: string): boolean {
        return this.#catalogue.hasRoot(root)
    }

    /** The facts of a used class outside the catalogue (an arbitrary value, a modifier). */
    deriveUsed(evidence: CatalogueClass, resolveBase?: ResolveBase): ClassFact {
        return this.#catalogue.derive(evidence, resolveBase)
    }

    rank(candidate: string): bigint | null {
        return this.#ranks.get(candidate) ?? null
    }

    /** A catalogue class's sketch: from the store record, else from its fact. */
    sketch(candidate: string): ClassSketch | undefined {
        const known = this.#sketches.get(candidate)
        if (known !== undefined || this.#sketched) return known ?? undefined
        const fact = this.fact(candidate)
        const sketch = fact ? sketchOf(fact, this.#sketchCells) : null
        this.#sketches.set(candidate, sketch)
        return sketch ?? undefined
    }

    /** Every catalogue class's sketch, in catalogue order: what the store record keeps. */
    sketches(): ClassSketch[] {
        return this.candidates.flatMap(
            (candidate) => this.sketch(candidate) ?? []
        )
    }

    /**
     * The certification entry of a ranked catalogue class, built once: every index over this Level 1 (its own, and
     * each project's) shares its cells, so a cells' group id is computed once per child.
     */
    certificationEntry(candidate: string): CertificationEntry | undefined {
        const known = this.#entries.get(candidate)
        if (known !== undefined) return known ?? undefined
        const sketch = this.sketch(candidate)
        const rank = this.rank(candidate)
        const entry =
            sketch && rank !== null
                ? {
                      candidate,
                      key: sketch.key,
                      cells: this.#sketchCells.mapOf(sketch),
                      rank,
                  }
                : null
        this.#entries.set(candidate, entry)
        return entry ?? undefined
    }

    get certification(): CertificationIndex {
        this.#certification ??= new CertificationIndex(
            this.candidates.flatMap(
                (candidate) => this.certificationEntry(candidate) ?? []
            )
        )
        return this.#certification
    }

    flags(candidate: string): number {
        const entry = this.certificationEntry(candidate)
        return entry ? this.certification.flagsOf(entry) : 0
    }

    namespaceRoots(namespace: string): readonly string[] {
        return this.#namespaceRoots.get(namespace) ?? []
    }

    namespaces(root: string): RootNamespaces | undefined {
        return this.#namespaces.get(root)
    }
}
