/**
 * The `tx` facade of one module: the names `import { tx } from "@tailwind-x/core"` (or `"@tailwind-x/core/entries/<id>"`) binds,
 * and every place the program uses them. A use is a direct call `tx.<method>(...)`; anything else is a diagnostic.
 * Names are matched by lexical symbol, so a parameter or local that shadows `tx` is not the facade.
 */
import { nearestName } from '@tailwind-x/model'
import {
    child,
    children,
    field,
    flag,
    isIdentifier,
    text,
    type AstNode,
} from '../ast.ts'
import type { LexicalSymbol } from '../scope/scope.ts'
import type { ScopeTracker } from '../scope/scope_tracker.ts'
import type { AnalysisDiagnostics } from './diagnostics.ts'
import type { FacadeReference, Range, TxMethod } from './module_analysis.ts'
import { rangeOf, unite, type ParentIndex } from './syntax.ts'

const FACADE_SPECIFIER = /^@tailwind-x\/core(?:\/entries\/[^/]+)?$/u

/** Whether an import specifier names the facade module. */
export const isFacadeSpecifier = (specifier: string): boolean =>
    FACADE_SPECIFIER.test(specifier)

const METHODS: ReadonlySet<string> = new Set<TxMethod>([
    'create',
    'style',
    'condition',
    'props',
    'className',
    'compose',
    'member',
    'recipe',
    'slotRecipe',
    'defineStyleContract',
    'defineTokens',
    'createTheme',
    'createThemeOverride',
    'packageTokens',
    'token',
])

/** The members of `tx.css` the analysis reads, and the method each one is. */
const CSS_METHODS: ReadonlyMap<string, TxMethod> = new Map([
    ['variable', 'variable'],
    ['raw', 'raw'],
    ['cssValue', 'cssValue'],
    ['shadow', 'shadow'],
    ['cubicBezier', 'cubicBezier'],
    ['animation', 'animation'],
])

/** Every name of the facade: its methods and the `css` namespace of helpers. */
const ALL_METHODS: readonly string[] = [...METHODS, 'css']

/** A call `tx.<method>(...)` of a method the analysis reads, or the tagged template `` tx.css.cssValue`…` ``. */
export interface FacadeSite {
    readonly call: AstNode
    readonly method: TxMethod
}

interface ScannedReference {
    readonly range: Range
    /** Null when the scanner has already rejected this use. */
    readonly site: FacadeSite | null
}

/** What the facade scan found: the binding, the call sites and the calls TX owns. */
export class FacadeScan {
    readonly specifier: string | null
    readonly locals: readonly string[]
    /** What the residual deletes: each facade import, or its `tx` specifiers when it also imports values. */
    readonly imports: readonly Range[]
    readonly #references: readonly ScannedReference[]
    readonly #rejected = new Set<AstNode>()
    /** Calls of the methods the analysis reads, in source order. */
    readonly sites: readonly FacadeSite[]
    /** Every `tx.*(...)` call, read or rejected, in source order. */
    readonly ownedCalls: readonly Range[]
    readonly #symbols: ReadonlySet<LexicalSymbol>
    readonly #calls: ReadonlySet<AstNode>
    readonly #methods: ReadonlyMap<AstNode, TxMethod>

    constructor(
        specifier: string | null,
        locals: readonly string[],
        imports: readonly Range[],
        references: readonly ScannedReference[],
        sites: readonly FacadeSite[],
        calls: readonly AstNode[],
        symbols: ReadonlySet<LexicalSymbol>
    ) {
        this.specifier = specifier
        this.locals = locals
        this.imports = imports
        this.#references = references.toSorted((a, b) =>
            byStart(a.range, b.range)
        )
        this.sites = sites
        this.ownedCalls = calls.map(rangeOf).toSorted(byStart)
        this.#symbols = symbols
        this.#calls = new Set(calls)
        this.#methods = new Map(sites.map((site) => [site.call, site.method]))
    }

    /** Whether this lexical binding is a facade import. */
    hasBinding(symbol: LexicalSymbol | undefined): boolean {
        return symbol !== undefined && this.#symbols.has(symbol)
    }

    /** A call reader has issued a located diagnostic rejecting this site. */
    rejectCall(call: AstNode): void {
        this.#rejected.add(call)
    }

    /** The final classification of runtime references, in source order. */
    get references(): readonly FacadeReference[] {
        return this.#references.map(({ range, site }) => ({
            range,
            kind:
                site !== null && !this.#rejected.has(site.call)
                    ? 'owned'
                    : 'rejected',
        }))
    }

    /** Whether `node` is a call of the facade, read or rejected (its diagnostic, if any, is the facade's). */
    isTxCall(node: AstNode): boolean {
        return this.#calls.has(node)
    }

    /** The method when `node` is a call `tx.<method>(...)` the analysis reads. */
    methodOf(node: AstNode): TxMethod | undefined {
        return this.#methods.get(node)
    }
}

/** Finds the facade binding and classifies every use of it. */
export class FacadeScanner {
    readonly #tracker: ScopeTracker
    readonly #parents: ParentIndex
    readonly #diagnostics: AnalysisDiagnostics

    constructor(
        tracker: ScopeTracker,
        parents: ParentIndex,
        diagnostics: AnalysisDiagnostics
    ) {
        this.#tracker = tracker
        this.#parents = parents
        this.#diagnostics = diagnostics
    }

    scan(program: AstNode): FacadeScan {
        const symbols = new Set<LexicalSymbol>()
        const locals: string[] = []
        const imports: Range[] = []
        let specifier: string | null = null
        for (const statement of children(program, 'body')) {
            if (
                statement.type !== 'ImportDeclaration' ||
                field(statement, 'importKind') === 'type'
            )
                continue
            const source = text(
                child(statement, 'source') ?? statement,
                'value'
            )
            if (source === undefined || !isFacadeSpecifier(source)) continue
            if (specifier !== null && specifier !== source) {
                this.#diagnostics.report(
                    'TX1006',
                    rangeOf(statement),
                    `This module already imports tx from "${specifier}"; one module uses one facade`,
                    {
                        suggestedResolution: `Import tx from "${specifier}" only.`,
                    }
                )
                continue
            }
            const items = children(statement, 'specifiers')
            const facade = items.filter((item) =>
                this.#importSpecifier(item, symbols, locals)
            )
            if (facade.length === 0) continue
            specifier = source
            imports.push(...importRanges(statement, items, facade))
        }
        const sites: FacadeSite[] = []
        const owned: AstNode[] = []
        const references: ScannedReference[] = []
        for (const occurrence of this.#tracker.occurrences()) {
            if (
                occurrence.role !== 'reference' ||
                !occurrence.symbol ||
                !symbols.has(occurrence.symbol)
            )
                continue
            const site = this.#use(occurrence.node, owned)
            if (site === undefined) continue
            references.push({ range: rangeOf(occurrence.node), site })
            if (site !== null) sites.push(site)
        }
        return new FacadeScan(
            specifier,
            locals,
            imports,
            references,
            sites.toSorted(bySource),
            owned,
            symbols
        )
    }

    /** Records a `tx` specifier of a facade import; whether `item` is one. */
    #importSpecifier(
        item: AstNode,
        symbols: Set<LexicalSymbol>,
        locals: string[]
    ): boolean {
        const local = child(item, 'local')
        if (!isIdentifier(local)) return false
        if (
            item.type === 'ImportDefaultSpecifier' ||
            item.type === 'ImportNamespaceSpecifier'
        ) {
            this.#diagnostics.report(
                'TX1006',
                rangeOf(item),
                'tx is imported by name, not as a default or namespace import',
                {
                    suggestedResolution:
                        'Write import { tx } from "@tailwind-x/core".',
                }
            )
            return false
        }
        const imported = child(item, 'imported')
        const name = isIdentifier(imported)
            ? imported.name
            : text(imported ?? item, 'value')
        if (name !== 'tx' || field(item, 'importKind') === 'type') return false
        const symbol = this.#tracker.symbolOf(local)
        if (!symbol) return false
        symbols.add(symbol)
        locals.push(local.name)
        return true
    }

    #use(identifier: AstNode, owned: AstNode[]): FacadeSite | null | undefined {
        const placement = this.#parents.placement(identifier)
        const parent = placement?.parent
        if (
            !parent ||
            parent.type === 'TSTypeQuery' ||
            parent.type === 'TSQualifiedName'
        )
            return
        if (parent.type !== 'MemberExpression' || placement.key !== 'object') {
            this.#misuse(identifier, parent)
            return null
        }
        const property = child(parent, 'property')
        const namespace =
            isIdentifier(property) && property.name === 'css'
                ? this.#parents.placement(parent)
                : undefined
        const call =
            namespace?.key === 'object' &&
            namespace.parent.type === 'MemberExpression'
                ? this.#calleeOf(namespace.parent)
                : this.#calleeOf(parent)
        if (call) owned.push(call)
        if (flag(parent, 'computed') || !isIdentifier(property)) {
            this.#diagnostics.report(
                'TX1004',
                rangeOf(parent),
                'A tx method is named statically, not with a computed key',
                {
                    suggestedResolution:
                        'Write tx.<method>(...), for example tx.style({ ... }).',
                }
            )
            return null
        }
        const name = property.name
        if (name === 'css') {
            return this.#css(
                namespace?.key === 'object' &&
                    namespace.parent.type === 'MemberExpression'
                    ? namespace.parent
                    : undefined,
                parent,
                call,
                owned
            )
        }
        if (!METHODS.has(name)) {
            const nearest = nearestName(name, ALL_METHODS)
            this.#diagnostics.report(
                'TX1006',
                rangeOf(parent),
                `tx has no method ${name}`,
                {
                    suggestedResolution: nearest
                        ? `Did you mean tx.${nearest}?`
                        : `The tx methods are ${ALL_METHODS.join(', ')}.`,
                }
            )
            return null
        }
        if (!call) {
            this.#diagnostics.report(
                'TX1006',
                rangeOf(parent),
                `tx.${name} is called directly, never read as a value`,
                {
                    suggestedResolution: `Write tx.${name}(...) where it is used.`,
                }
            )
            return null
        }
        return { call, method: name as TxMethod }
    }

    /** `tx.css.<name>(...)`: `member` is `tx.css.<name>`, `namespace` is `tx.css`. */
    #css(
        member: AstNode | undefined,
        namespace: AstNode,
        call: AstNode | undefined,
        owned: AstNode[]
    ): FacadeSite | null {
        const property = member ? child(member, 'property') : undefined
        if (!member || flag(member, 'computed') || !isIdentifier(property)) {
            this.#diagnostics.report(
                'TX1004',
                rangeOf(member ?? namespace),
                'A tx.css helper is named statically: tx.css.variable(…), tx.css.raw(…)'
            )
            return null
        }
        const name = property.name
        const method = CSS_METHODS.get(name)
        if (method === undefined) {
            const names = [...CSS_METHODS.keys()]
            const nearest = nearestName(name, names)
            this.#diagnostics.report(
                'TX1006',
                rangeOf(member),
                `tx.css has no member ${name}`,
                {
                    suggestedResolution: nearest
                        ? `Did you mean tx.css.${nearest}?`
                        : `The tx.css members are ${names.join(', ')}.`,
                }
            )
            return null
        }
        // tx.css.cssValue`…` is a tagged template: the template is the call TX owns.
        const tagged = this.#parents.placement(member)
        if (
            !call &&
            method === 'cssValue' &&
            tagged?.key === 'tag' &&
            tagged.parent.type === 'TaggedTemplateExpression'
        ) {
            owned.push(tagged.parent)
            return { call: tagged.parent, method }
        }
        if (!call) {
            this.#diagnostics.report(
                'TX1006',
                rangeOf(member),
                `tx.css.${name} is called directly, never read as a value`,
                {
                    suggestedResolution: `Write tx.css.${name}(...) where it is used.`,
                }
            )
            return null
        }
        return { call, method }
    }

    /** The call whose callee is `member`, unless either is optional (`tx?.style()`, `tx.style?.()`). */
    #calleeOf(member: AstNode): AstNode | undefined {
        const placement = this.#parents.placement(member)
        return placement?.key === 'callee' &&
            placement.parent.type === 'CallExpression' &&
            !flag(member, 'optional') &&
            !flag(placement.parent, 'optional')
            ? placement.parent
            : undefined
    }

    #misuse(identifier: AstNode, parent: AstNode): void {
        const message =
            parent.type === 'ExportSpecifier'
                ? 'tx is not re-exported; each module imports it from "@tailwind-x/core"'
                : parent.type === 'CallExpression' &&
                    child(parent, 'callee') === identifier
                  ? 'tx is not a function; call one of its methods, such as tx.style(...)'
                  : 'tx is used only as tx.<method>(...); it is not passed, stored or destructured'
        this.#diagnostics.report('TX1006', rangeOf(identifier), message, {
            suggestedResolution:
                'Import { tx } from "@tailwind-x/core" in each module and call tx.<method>(...) directly.',
        })
    }
}

/**
 * The ranges that delete the `tx` specifiers of a facade import: the whole declaration when it imports no other value
 * (type-only names go with it, so no side-effect import of the facade is left behind); otherwise each `tx` specifier
 * with the comma that separates it from the next (or the previous) specifier.
 */
function importRanges(
    statement: AstNode,
    items: readonly AstNode[],
    facade: readonly AstNode[]
): readonly Range[] {
    const others = items.filter(
        (item) => !facade.includes(item) && field(item, 'importKind') !== 'type'
    )
    if (others.length === 0) return [rangeOf(statement)]
    const ranges: Range[] = []
    for (const item of facade) {
        const index = items.indexOf(item)
        const next = items[index + 1]
        const previous = items[index - 1]
        ranges.push(
            next
                ? [item.start, next.start]
                : [previous ? previous.end : item.start, item.end]
        )
    }
    return unite(ranges)
}

const byStart = (left: Range, right: Range): number => left[0] - right[0]
const bySource = (left: FacadeSite, right: FacadeSite): number =>
    left.call.start - right.call.start
