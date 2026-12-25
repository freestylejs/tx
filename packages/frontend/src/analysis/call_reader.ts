/**
 * The `tx.*` calls of a module (`TxCall`). Declarations (`tx.create`, `tx.style`, `tx.condition`, …) are the initializer of
 * a top-level named `const`; output calls (`tx.props`, `tx.className`, `tx.compose`) may stand anywhere and take
 * values. Ids follow source order over the calls whose placement is valid, so a nested call is referenced before it is
 * read.
 */
import { child, children, isIdentifier, text, type AstNode } from '../ast.ts'
import type { TxErrorCode } from '@tailwind-x/model'
import type { ScopeTracker } from '../scope/scope_tracker.ts'
import type { AnalysisDiagnostics } from './diagnostics.ts'
import type { FacadeScan, FacadeSite } from './facade.ts'
import type {
    AnalysisProblem,
    ContractUse,
    StyleNode,
    TxCall,
    TxMethod,
    ValueNode,
} from './module_analysis.ts'
import type { ContractScan, StyleUse } from './contract_scanner.ts'
import { DeclarationReader } from './declaration_reader.ts'
import type { RecipeReader } from './recipe_reader.ts'
import type { StyleReader } from './style_reader.ts'
import type { ThemeReader } from './theme_reader.ts'
import type { TokenReader } from './token_reader.ts'
import { rangeOf, unwrap, type ParentIndex } from './syntax.ts'
import type { ValueReader } from './value_reader.ts'

/** A call whose placement is valid, with the `const` it initializes. */
export interface PlacedCall {
    readonly site: FacadeSite
    readonly declaration: string | null
}

/** A valid place (`name` is the const it initializes; `null` for an inline style of a recipe), or why not. */
type Placement =
    | { readonly name: string | null }
    | { readonly problem: string; readonly code?: TxErrorCode }

/** Declarations and the name their fix-it suggests. */
const DECLARATIONS: ReadonlyMap<TxMethod, string> = new Map([
    ['create', 'styles'],
    ['style', 'style'],
    ['condition', 'condition'],
    ['variable', 'progress'],
    ['recipe', 'button'],
    ['slotRecipe', 'card'],
    ['defineStyleContract', 'contract'],
    ['defineTokens', 'tokens'],
    ['createTheme', 'appTheme'],
    ['createThemeOverride', 'brandTheme'],
])

/** The readers of token trees and theme values. */
export interface ThemeReaders {
    readonly tokens: TokenReader
    readonly themes: ThemeReader
}

/** Reads a contract style's object with its diagnostics held back (the receiver may be no contract). */
export type HeldStyleReader = (call: AstNode) => {
    readonly style: StyleNode
    readonly problems: readonly AnalysisProblem[]
}

/**
 * Parts read with what holds them, never placed as calls: the items of a key's value (the style reader), `tx.token()`
 * (the token reader) and the theme value helpers (the theme reader).
 */
const ITEMS: ReadonlySet<TxMethod> = new Set([
    'raw',
    'member',
    'token',
    'cssValue',
    'shadow',
    'cubicBezier',
    'animation',
])

/** Where a part that no reader read belongs, by method. */
const PART_HOMES: Readonly<Partial<Record<TxMethod, string>>> = {
    raw: 'tx.css.raw() is written as the value of a key in a style object',
    member: 'tx.member() is written as the value of a key in a style object',
    token: 'tx.token() is a leaf of a tx.defineTokens() tree',
    cssValue:
        'tx.css.cssValue is a value in tx.createTheme() or tx.createThemeOverride()',
    shadow: 'tx.css.shadow() is a value in tx.createTheme() or tx.createThemeOverride()',
    cubicBezier:
        'tx.css.cubicBezier() is a value in tx.createTheme() or tx.createThemeOverride()',
    animation:
        'tx.css.animation() is a value in tx.createTheme() or tx.createThemeOverride()',
}

/** How a method is written: `tx.css.variable`, `tx.style`. */
export const spelling = (method: TxMethod): string =>
    CSS_SPELLED.has(method) ? `css.${method}` : method

/** The methods written under `tx.css`. */
const CSS_SPELLED: ReadonlySet<TxMethod> = new Set([
    'variable',
    'raw',
    'cssValue',
    'shadow',
    'cubicBezier',
    'animation',
])

const FUNCTIONS: ReadonlySet<string> = new Set([
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
    'StaticBlock',
])

export class CallReader {
    readonly #tracker: ScopeTracker
    readonly #parents: ParentIndex
    readonly #facade: FacadeScan
    readonly #contracts: ContractScan
    readonly #diagnostics: AnalysisDiagnostics
    readonly #declarations: DeclarationReader
    /** `contract.style({...})` calls outside a top-level const initializer. */
    readonly #misplaced: StyleUse[] = []

    constructor(
        tracker: ScopeTracker,
        parents: ParentIndex,
        facade: FacadeScan,
        contracts: ContractScan,
        diagnostics: AnalysisDiagnostics
    ) {
        this.#tracker = tracker
        this.#parents = parents
        this.#facade = facade
        this.#contracts = contracts
        this.#diagnostics = diagnostics
        this.#declarations = new DeclarationReader(diagnostics)
    }

    /**
     * The calls with a valid placement, in source order; a misplaced declaration is TX1003. A misplaced
     * `contract.style({...})` is a contract use: the compiler reports it when the receiver is a contract.
     */
    place(): readonly PlacedCall[] {
        const placed: PlacedCall[] = []
        const sites = [
            ...this.#facade.sites,
            ...this.#contracts.calls.map((call): FacadeSite => ({
                call,
                method: 'contractStyle',
            })),
        ].sort((left, right) => left.call.start - right.call.start)
        for (const site of sites) {
            if (ITEMS.has(site.method)) continue
            const placement = this.#placement(site.call)
            if (site.method === 'contractStyle') {
                if ('name' in placement && placement.name !== null)
                    placed.push({ site, declaration: placement.name })
                else
                    this.#misplaced.push({
                        receiver: receiverOf(site.call),
                        node: site.call,
                        message:
                            'problem' in placement
                                ? placement.problem
                                : 'is the whole initializer of a top-level const',
                    })
                continue
            }
            const name = DECLARATIONS.get(site.method)
            if (name === undefined) {
                placed.push({
                    site,
                    declaration: 'name' in placement ? placement.name : null,
                })
            } else if ('name' in placement) {
                placed.push({ site, declaration: placement.name })
            } else {
                const written = spelling(site.method)
                this.#facade.rejectCall(site.call)
                this.#diagnostics.report(
                    placement.code ?? 'TX1003',
                    rangeOf(site.call),
                    `tx.${written}() ${placement.problem}`,
                    {
                        suggestedResolution: `Declare \`const ${name} = tx.${written}(...)\` at the top level of the module and use ${name} here.`,
                    }
                )
            }
        }
        return placed
    }

    /**
     * TX1003 for each part no reader read: a `tx.css.raw()` or `tx.member()` outside a key's value, and a `tx.token()`
     * or theme helper outside a token tree or theme values. A token or helper inside another `tx.*` call is that
     * call's problem, reported by its reader.
     */
    reportStrayItems(consumed: ReadonlySet<AstNode>): void {
        for (const site of this.#facade.sites) {
            if (!ITEMS.has(site.method) || consumed.has(site.call)) continue
            const item = site.method === 'raw' || site.method === 'member'
            if (!item && this.#insideTxCall(site.call)) continue
            this.#facade.rejectCall(site.call)
            this.#diagnostics.report(
                'TX1003',
                rangeOf(site.call),
                PART_HOMES[site.method]!,
                {
                    suggestedResolution:
                        site.method === 'raw'
                            ? 'Write it under its key: tx.style({ backgroundColor: tx.css.raw("bg-[#fff]") }).'
                            : site.method === 'member'
                              ? 'Write it under its key: tx.style({ padding: tx.member("paddingInline", gutter.ref) }).'
                              : site.method === 'token'
                                ? 'Declare it in a tree: tx.defineTokens({ color: { surface: tx.token() } }).'
                                : 'Write it as a theme value, or in a const values object that tx.createTheme() reads.',
                }
            )
        }
    }

    /** Whether `node` lies inside another `tx.*` call. */
    #insideTxCall(node: AstNode): boolean {
        for (
            let current = this.#parents.parent(node);
            current;
            current = this.#parents.parent(current)
        )
            if (this.#facade.isTxCall(current)) return true
        return false
    }

    /** Each placed call with what it holds; `placed` is the result of {@link place}. */
    /** The `style` uses of module bindings that certify nothing; `values` reads their receivers. */
    contractUses(values: ValueReader): readonly ContractUse[] {
        return [...this.#contracts.uses, ...this.#misplaced]
            .map((use): ContractUse => ({
                contract: values.read(use.receiver),
                code: use.code ?? 'TX1003',
                message:
                    use.code === 'TX1006'
                        ? use.message
                        : `contract.style ${use.message}`,
                range: rangeOf(use.node),
            }))
            .filter((use) => use.contract.kind !== 'dynamic')
            .sort((left, right) => left.range[0] - right.range[0])
    }

    read(
        placed: readonly PlacedCall[],
        styles: StyleReader,
        values: ValueReader,
        recipes: RecipeReader,
        held: HeldStyleReader,
        themes: ThemeReaders
    ): readonly TxCall[] {
        return placed.map(({ site, declaration }, id): TxCall => {
            const base = { id, range: rangeOf(site.call), declaration }
            switch (site.method) {
                case 'create':
                    return {
                        ...base,
                        method: 'create',
                        members: styles.createMembers(site.call),
                    }
                case 'style': {
                    const style: StyleNode = styles.style(site.call) ?? {
                        kind: 'style',
                        entries: [],
                        range: base.range,
                    }
                    return { ...base, method: 'style', style }
                }
                case 'condition':
                    return {
                        ...base,
                        method: 'condition',
                        segment: this.#declarations.segment(site.call),
                    }
                case 'variable':
                    return {
                        ...base,
                        method: 'variable',
                        ...this.#declarations.variable(site.call),
                    }
                case 'recipe':
                case 'slotRecipe':
                    return {
                        ...base,
                        method: site.method,
                        recipe: recipes.read(site.call, site.method),
                    }
                case 'defineStyleContract':
                    return {
                        ...base,
                        method: 'defineStyleContract',
                        ...this.#declarations.contract(site.call),
                    }
                case 'contractStyle':
                    return {
                        ...base,
                        method: 'contractStyle',
                        contract: values.read(receiverOf(site.call)),
                        ...held(site.call),
                    }
                case 'raw':
                case 'member':
                case 'token':
                case 'cssValue':
                case 'shadow':
                case 'cubicBezier':
                case 'animation':
                    throw new Error(
                        `tx.${spelling(site.method)}() is never placed`
                    )
                case 'defineTokens':
                    return {
                        ...base,
                        method: 'defineTokens',
                        groups: themes.tokens.read(site.call),
                    }
                case 'createTheme':
                    return {
                        ...base,
                        method: 'createTheme',
                        ...themes.themes.createTheme(site.call),
                    }
                case 'createThemeOverride':
                    return {
                        ...base,
                        method: 'createThemeOverride',
                        ...themes.themes.createThemeOverride(site.call),
                    }
                case 'packageTokens':
                    return {
                        ...base,
                        method: 'packageTokens',
                        ...this.#declarations.packageTokens(site.call),
                    }
                default:
                    return {
                        ...base,
                        method: site.method,
                        args: this.#args(site, placed, values),
                    }
            }
        })
    }

    #args(
        site: FacadeSite,
        placed: readonly PlacedCall[],
        values: ValueReader
    ): readonly ValueNode[] {
        const args: ValueNode[] = []
        for (const arg of children(site.call, 'arguments')) {
            if (arg.type === 'SpreadElement') {
                this.#diagnostics.report(
                    'TX1002',
                    rangeOf(arg),
                    `tx.${site.method}() takes its styles one by one, not spread`,
                    {
                        suggestedResolution: `Pass each style: tx.${site.method}(a, b).`,
                    }
                )
                continue
            }
            const value = values.read(arg)
            if (this.#accepts(site.method, value, placed, values))
                args.push(value)
        }
        return args
    }

    /** Whether an output call accepts a value; an output or a whole sheet in its place is a diagnostic. */
    #accepts(
        method: TxMethod,
        value: ValueNode,
        placed: readonly PlacedCall[],
        values: ValueReader
    ): boolean {
        switch (value.kind) {
            case 'set':
                if (method === 'props') return true
                this.#diagnostics.report(
                    'TX1001',
                    value.range,
                    `variable.set(...) binds a run-time value for tx.props(); tx.${method}() takes styles only`,
                    {
                        suggestedResolution: `Pass the binding to tx.props(...) on the element, and the styles here.`,
                    }
                )
                return false
            case 'when':
                return this.#accepts(method, value.value, placed, values)
            case 'either':
                return (
                    this.#accepts(method, value.whenTrue, placed, values) &&
                    this.#accepts(method, value.whenFalse, placed, values)
                )
            case 'fallback':
                return (
                    this.#accepts(method, value.value, placed, values) &&
                    this.#accepts(method, value.otherwise, placed, values)
                )
            case 'list':
                return value.elements
                    .map((element) =>
                        this.#accepts(method, element, placed, values)
                    )
                    .every(Boolean)
            case 'call': {
                const inner = placed[value.call]?.site.method
                if (inner !== 'props' && inner !== 'className') return true
                this.#diagnostics.report(
                    'TX1001',
                    value.range,
                    `tx.${inner}() gives the finished output, not a style; tx.${method}() takes styles`,
                    {
                        suggestedResolution: `Pass the styles to tx.${method}() directly, or combine them with tx.compose().`,
                    }
                )
                return false
            }
            case 'local': {
                if (!isSheet(value.name, placed, values)) return true
                this.#diagnostics.report(
                    'TX1504',
                    value.range,
                    `${value.name} is a whole tx.create() sheet; tx.${method}() takes one of its styles`,
                    {
                        suggestedResolution: `Pass a named style, such as ${value.name}.<name>.`,
                    }
                )
                return false
            }
            default:
                return true
        }
    }

    #placement(call: AstNode): Placement {
        const recipe =
            this.#facade.methodOf(call) === 'style'
                ? this.#enclosingRecipe(call)
                : undefined
        if (recipe !== undefined)
            return 'name' in this.#placement(recipe)
                ? { name: null }
                : {
                      code: 'TX1006',
                      problem:
                          'is written inline only in a recipe that initializes a top-level const (const button = tx.recipe(...))',
                  }
        const { placement } = this.#parents.outer(call)
        const holder = placement?.parent
        if (holder?.type === 'VariableDeclarator' && placement?.key === 'init')
            return this.#declarator(holder)
        if (holder?.type === 'ExportDefaultDeclaration')
            return {
                problem: 'is bound to a named const, not default-exported',
            }
        if (this.#insideOutputCall(call))
            return {
                problem:
                    'is declared as a top-level const and passed by name, not written inline',
            }
        if (this.#insideFunction(call))
            return {
                problem:
                    'is declared at the top level of the module, not inside a function',
            }
        return { problem: 'is the initializer of a top-level const' }
    }

    #declarator(declarator: AstNode): Placement {
        const id = child(declarator, 'id')
        const declaration = this.#parents.parent(declarator)
        const container = declaration
            ? this.#parents.parent(declaration)
            : undefined
        const topLevel =
            container?.type === 'Program' ||
            (container?.type === 'ExportNamedDeclaration' &&
                this.#parents.parent(container)?.type === 'Program')
        if (!isIdentifier(id))
            return { problem: 'is bound to one const name, not destructured' }
        const kind = declaration ? text(declaration, 'kind') : undefined
        if (kind !== 'const')
            return {
                problem: `is bound with const, not ${kind ?? 'this declaration'}`,
            }
        if (!topLevel)
            return this.#insideFunction(declarator)
                ? {
                      problem:
                          'is declared at the top level of the module, not inside a function',
                  }
                : {
                      problem:
                          'is declared at the top level of the module, not inside a block',
                  }
        return { name: this.#tracker.bindingName(id) }
    }

    /** The `tx.recipe` / `tx.slotRecipe` call whose configuration holds `node`, within no function. */
    #enclosingRecipe(node: AstNode): AstNode | undefined {
        for (
            let current = this.#parents.parent(node);
            current;
            current = this.#parents.parent(current)
        ) {
            if (FUNCTIONS.has(current.type)) return undefined
            if (current.type !== 'CallExpression') continue
            const method = this.#facade.methodOf(current)
            if (method === 'recipe' || method === 'slotRecipe') return current
            if (method !== undefined) return undefined
        }
        return undefined
    }

    #insideOutputCall(node: AstNode): boolean {
        for (
            let current = this.#parents.parent(node);
            current;
            current = this.#parents.parent(current)
        ) {
            const method =
                current.type === 'CallExpression'
                    ? this.#facade.methodOf(current)
                    : undefined
            if (
                method === 'props' ||
                method === 'className' ||
                method === 'compose'
            )
                return true
        }
        return false
    }

    #insideFunction(node: AstNode): boolean {
        for (
            let current = this.#parents.parent(node);
            current;
            current = this.#parents.parent(current)
        )
            if (FUNCTIONS.has(current.type)) return true
        return false
    }
}

/** Whether the module `const` `name` holds a whole `tx.create()` sheet, directly or through `const` aliases. */
function isSheet(
    name: string,
    placed: readonly PlacedCall[],
    values: ValueReader
): boolean {
    const seen = new Set<string>()
    let value = values.bindingValue(name)
    while (value?.kind === 'local' && !seen.has(value.name)) {
        seen.add(value.name)
        value = values.bindingValue(value.name)
    }
    return (
        value?.kind === 'call' && placed[value.call]?.site.method === 'create'
    )
}

/** The receiver of `receiver.style(...)`. */
function receiverOf(call: AstNode): AstNode {
    const callee = unwrap(child(call, 'callee'))
    const object = callee ? child(callee, 'object') : undefined
    return (object ? unwrap(object) : undefined) ?? call
}
