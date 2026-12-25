/**
 * The lexical binding questions the frontend asks of one module (architecture §5: oxc-parser plus a `ScopeTracker`):
 *
 * - `isModuleBinding`: the identifier names a module-static binding — a top-level variable, function, class, enum,
 *   namespace or value import — and never a shadow of one;
 * - `hasBinding`: the identifier names a declared binding, not an unbound global;
 * - `symbolOf`: the lexical symbol it names, at any scope, one identity per binding.
 *
 * The answers equal TypeScript's binder (`checker.getSymbolAtLocation` identity) over the frontend corpus; the
 * differential test in `__tests__/scope_tracker_differential.test.ts` holds them to it.
 */
import type { AstNode, IdentifierNode } from '../ast.ts'
import { Binder, type IdentifierOccurrence } from './binder.ts'
import { Meaning, type LexicalSymbol, type Scope } from './scope.ts'

/** The three binding questions, as a port the evaluator depends on. */
export interface BindingResolver {
    isModuleBinding(identifier: IdentifierNode): boolean
    hasBinding(identifier: IdentifierNode): boolean
    symbolOf(identifier: IdentifierNode): LexicalSymbol | undefined
}

export class ScopeTracker implements BindingResolver {
    readonly #occurrences: ReadonlyMap<AstNode, IdentifierOccurrence>
    readonly #byStart = new Map<number, IdentifierOccurrence>()
    readonly #moduleScope: Scope
    readonly #visibleScope: Scope

    private constructor(
        moduleScope: Scope,
        visibleScope: Scope,
        occurrences: ReadonlyMap<AstNode, IdentifierOccurrence>
    ) {
        this.#moduleScope = moduleScope
        this.#visibleScope = visibleScope
        this.#occurrences = occurrences
        for (const occurrence of occurrences.values()) {
            const previous = this.#byStart.get(occurrence.start)
            if (
                !previous ||
                (previous.role === 'non-lexical' &&
                    occurrence.role !== 'non-lexical')
            ) {
                this.#byStart.set(occurrence.start, occurrence)
            }
        }
    }

    /** Bind a parsed program. `text` is the source it was parsed from (UTF-16 offsets). */
    static of(
        program: AstNode,
        text: string,
        instanceStatements?: ReadonlySet<AstNode>
    ): ScopeTracker {
        const { moduleScope, visibleScope, occurrences } = new Binder(
            text
        ).bind(program, instanceStatements)
        return new ScopeTracker(moduleScope, visibleScope, occurrences)
    }

    /** The enclosing script scope of component template expressions. */
    get visibleScope(): Scope {
        return this.#visibleScope
    }

    /** Stable internal name for two distinct static bindings with the same spelling. */
    bindingName(identifier: IdentifierNode): string {
        const symbol = this.symbolOf(identifier)
        if (
            symbol?.scope !== this.#visibleScope ||
            this.#visibleScope === this.#moduleScope
        )
            return identifier.name
        return this.#moduleScope.resolve(identifier.name, Meaning.Value)
            ? `instance:${identifier.name}`
            : identifier.name
    }

    get moduleScope(): Scope {
        return this.#moduleScope
    }

    isModuleBinding(identifier: IdentifierNode): boolean {
        const symbol = this.symbolOf(identifier)
        return (
            symbol !== undefined && symbol.isModuleBinding && !symbol.isTypeOnly
        )
    }

    hasBinding(identifier: IdentifierNode): boolean {
        return this.symbolOf(identifier) !== undefined
    }

    symbolOf(identifier: IdentifierNode): LexicalSymbol | undefined {
        return this.occurrenceOf(identifier)?.symbol
    }

    /**
     * The occurrence of an identifier node of the bound program. The second node oxc gives the same name (a shorthand
     * property's key, `import { a }`'s imported name) answers as the identifier it shares its position with.
     */
    occurrenceOf(identifier: IdentifierNode): IdentifierOccurrence | undefined {
        const occurrence =
            this.#occurrences.get(identifier) ??
            this.#byStart.get(identifier.start)
        return occurrence?.name === identifier.name ? occurrence : undefined
    }

    /** The occurrence whose name starts at a UTF-16 offset; a binding or reference wins over a name at the same place. */
    occurrenceAt(start: number): IdentifierOccurrence | undefined {
        return this.#byStart.get(start)
    }

    /** Every identifier of the program, one per name position, in source order. */
    occurrences(): readonly IdentifierOccurrence[] {
        return [...this.#byStart.values()].toSorted(
            (left, right) => left.start - right.start
        )
    }
}
