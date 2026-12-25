/**
 * Lexical scopes and the symbols they declare. A symbol is one name in one scope, merged across every declaration of
 * that name there (overloads, a class and an interface, a function and a namespace), as TypeScript's binder merges
 * them. A symbol carries the meanings its declarations give it: a value, a type, a namespace, or an import alias,
 * which answers to every meaning.
 */
import type { AstNode } from '../ast.ts'

export const Meaning = {
    Value: 1,
    Type: 2,
    Namespace: 4,
    /** An import or `import x =` alias: it stands for whatever it imports, so it answers every meaning. */
    Alias: 8,
} as const

export type MeaningMask = number

/** A meaning a reference asks for: one of value, type or namespace, or all three. */
export const ANY_MEANING: MeaningMask =
    Meaning.Value | Meaning.Type | Meaning.Namespace

export type ScopeKind =
    | 'global'
    | 'module'
    | 'function'
    | 'function-name'
    | 'block'
    | 'catch'
    | 'class'
    | 'namespace'
    | 'enum'
    | 'type'
    | 'conditional'

/** Scopes that own `var` declarations (TypeScript's function-like containers). */
const VAR_SCOPES: ReadonlySet<ScopeKind> = new Set([
    'global',
    'module',
    'function',
    'namespace',
])

/** The read-only view of a symbol that consumers see. */
export interface LexicalSymbol {
    readonly name: string
    readonly meanings: MeaningMask
    readonly declarations: readonly AstNode[]
    /** Declared by a top-level value or import statement of the module (the frontend's module-static bindings). */
    readonly isModuleBinding: boolean
    /** Every declaration is a type-only import. */
    readonly isTypeOnly: boolean
    readonly scope: Scope
}

export class BindingSymbol implements LexicalSymbol {
    meanings: MeaningMask = 0
    readonly declarations: AstNode[] = []
    isModuleBinding = false
    #typeOnlyDeclarations = 0
    readonly name: string
    readonly scope: Scope

    constructor(name: string, scope: Scope) {
        this.name = name
        this.scope = scope
    }

    get isTypeOnly(): boolean {
        return (
            this.declarations.length > 0 &&
            this.#typeOnlyDeclarations === this.declarations.length
        )
    }

    declare(
        node: AstNode,
        meanings: MeaningMask,
        options: DeclarationOptions
    ): void {
        this.meanings |= meanings
        this.declarations.push(node)
        if (options.typeOnly) this.#typeOnlyDeclarations += 1
        if (options.moduleBinding) this.isModuleBinding = true
    }

    answers(meaning: MeaningMask): boolean {
        return (this.meanings & (meaning | Meaning.Alias)) !== 0
    }
}

export interface DeclarationOptions {
    readonly moduleBinding: boolean
    readonly typeOnly: boolean
}

export class Scope {
    readonly #symbols = new Map<string, BindingSymbol>()
    readonly kind: ScopeKind
    readonly parent: Scope | undefined
    readonly host: Scope | undefined

    /**
     * @param host a scope that receives this scope's declarations (a `declare global` block declares into the global
     *   scope while its references still resolve through the module).
     */
    constructor(kind: ScopeKind, parent: Scope | undefined, host?: Scope) {
        this.kind = kind
        this.parent = parent
        this.host = host
    }

    /** The nearest scope that owns `var` declarations. */
    get varScope(): Scope {
        return VAR_SCOPES.has(this.kind) || !this.parent
            ? this
            : this.parent.varScope
    }

    /** The nearest enclosing scope of a kind, this one included. */
    nearest(kind: ScopeKind): Scope | undefined {
        return this.kind === kind ? this : this.parent?.nearest(kind)
    }

    declare(
        name: string,
        node: AstNode,
        meanings: MeaningMask,
        options: DeclarationOptions
    ): BindingSymbol {
        if (this.host) return this.host.declare(name, node, meanings, options)
        let symbol = this.#symbols.get(name)
        if (!symbol) {
            symbol = new BindingSymbol(name, this)
            this.#symbols.set(name, symbol)
        }
        symbol.declare(node, meanings, options)
        return symbol
    }

    /** The symbol `name` resolves to from this scope for `meaning`, walking outwards. */
    resolve(name: string, meaning: MeaningMask): BindingSymbol | undefined {
        const symbol = this.#symbols.get(name)
        if (symbol?.answers(meaning)) return symbol
        return this.parent?.resolve(name, meaning)
    }
}
