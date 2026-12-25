/**
 * Compiling catalogue classes into evidence: each class's parse, its flattened AST, its `@property` registrations and
 * the theme reads of its compile (captured on the class's first compile, see `theme_reads.ts`).
 */
import type {
    AstEntry,
    CatalogueClass,
    PropertyRegistration,
} from '@tailwind-x/model'
import type { TwCandidate, TwDesignSystem } from '../child/design_system.ts'
import { type CssNode, classSelector, flattenClassAst } from './class_ast.ts'
import { ModifierLists } from './modifier_lists.ts'
import type { ClassList } from './class_universe.ts'
import { candidateRecord } from './state_records.ts'
import { ThemeReadCapture, type ThemeReads } from './theme_reads.ts'

/** One class's parses and the root nodes each compiles to. */
interface Compiled {
    readonly parsed: readonly TwCandidate[]
    readonly compiled: readonly (readonly CssNode[])[]
}

export interface CompileStats {
    readonly classes: number
    /** Parses that compile to CSS, over all classes. */
    readonly compilingParses: number
    /** Classes with more than one parse that compiles. */
    readonly multiParseClasses: number
    readonly unparsedClasses: number
    /** Entries whose root rule is not the class's own selector. */
    readonly foreignTopSelectors: number
    /** Entries whose root node is an at-rule. */
    readonly atRuleTops: number
    readonly droppedDeclarations: number
}

/** Whether a compiled name is a class of the state: its CSS sets something. Tailwind prints nothing for the others. */
export function emitsCss(evidence: CatalogueClass): boolean {
    return evidence.entries.some((entry) => entry.declarations.length > 0)
}

export interface CatalogueCompilerOptions {
    /** The state's proposals (`ClassUniverse`): the source of each class's modifier list; without them it has none. */
    readonly classList?: ClassList
    /** `false` skips the theme-read capture (measurements only): reads come back empty, `predictable` is `false`. */
    readonly captureThemeReads?: boolean
}

export class CatalogueCompiler {
    readonly #lists = new ModifierLists()
    readonly #ds: TwDesignSystem
    readonly #capture: ThemeReadCapture
    readonly #captureOn: boolean
    readonly #classList: ClassList
    #modifiersByName: Map<string, readonly string[]> | null = null
    #classes = 0
    #parses = 0
    #multi = 0
    #unparsed = 0
    #foreign = 0
    #atRuleTops = 0
    #dropped = 0

    constructor(ds: TwDesignSystem, options: CatalogueCompilerOptions = {}) {
        this.#ds = ds
        this.#capture = new ThemeReadCapture(ds)
        this.#captureOn = options.captureThemeReads !== false
        this.#classList = options.classList ?? []
    }

    /** The modifier lists the compiled classes' `modifiers` index into, in first-use order. */
    get modifierLists(): string[][] {
        return this.#lists.lists
    }

    /** Whether the compiled classes carry their theme reads. */
    get capturesThemeReads(): boolean {
        return this.#captureOn && this.#capture.supported
    }

    /** Compiles `names` in order, `order: null` each (Tailwind's order is `ClassOrder`'s, taken after). */
    compile(names: readonly string[]): CatalogueClass[] {
        if (!this.#captureOn)
            return names.map((name) =>
                this.#record(name, this.#parseAndCompile(name), null)
            )
        return this.#capture.during(() =>
            names.map((name) => {
                const { result, reads } = this.#capture.record(() =>
                    this.#parseAndCompile(name)
                )
                return this.#record(name, result, reads)
            })
        )
    }

    get stats(): CompileStats {
        return {
            classes: this.#classes,
            compilingParses: this.#parses,
            multiParseClasses: this.#multi,
            unparsedClasses: this.#unparsed,
            foreignTopSelectors: this.#foreign,
            atRuleTops: this.#atRuleTops,
            droppedDeclarations: this.#dropped,
        }
    }

    #parseAndCompile(name: string): Compiled {
        const parsed = [...this.#ds.parseCandidate(name)]
        const compiled = parsed.map((candidate) =>
            this.#ds
                .compileAstNodes(candidate)
                .map(({ node }) => node as CssNode)
        )
        return { parsed, compiled }
    }

    #record(
        name: string,
        { parsed, compiled }: Compiled,
        reads: ThemeReads | null
    ): CatalogueClass {
        const own = classSelector(name)
        const entries: AstEntry[] = []
        const properties: PropertyRegistration[] = []
        let compiling = 0
        for (const nodes of compiled) {
            if (nodes.length === 0) continue
            compiling += 1
            const flat = flattenClassAst(nodes, own, name)
            this.#dropped += flat.dropped
            entries.push(...flat.entries)
            for (const property of flat.properties)
                if (!properties.some((known) => known.name === property.name))
                    properties.push(property)
        }
        this.#classes += 1
        if (compiling > 1) this.#multi += 1
        if (parsed.length === 0) this.#unparsed += 1
        this.#parses += compiling
        for (const entry of entries) {
            if (entry.topSelector !== null) this.#foreign += 1
            if (entry.top === 'at-rule') this.#atRuleTops += 1
        }
        return {
            name,
            modifiers: this.#modifiers(name),
            order: null,
            candidate:
                parsed[0] === undefined
                    ? null
                    : candidateRecord(parsed[0], name),
            entries,
            properties,
            themeKeys: reads?.themeKeys ?? [],
            themeNamespaces: reads?.themeNamespaces ?? [],
        }
    }

    #modifiers(name: string): number | null {
        this.#modifiersByName ??= new Map(
            this.#classList.map(([listed, info]) => [
                listed,
                info?.modifiers ?? [],
            ])
        )
        const modifiers = this.#modifiersByName.get(name)
        if (modifiers === undefined || modifiers.length === 0) return null
        return this.#lists.intern(modifiers)
    }
}

/** The evidence of `names`, each compiled with its theme reads, `order: null`, without modifier lists. */
export function compileClasses(
    ds: TwDesignSystem,
    names: readonly string[]
): CatalogueClass[] {
    return new CatalogueCompiler(ds).compile(names)
}
