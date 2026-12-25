/**
 * The `style` uses of module bindings (styling guide "Style Contracts"): a contract certifies only through a direct
 * `const value = contract.style({...})` at the top level. The frontend cannot know which binding is a contract (it may
 * be imported), so it finds every `<binding>.style(...)` call and every other `style` use of a module binding; the
 * call reader places the calls, and the compiler decides which receiver is a contract (TX1003 for the other uses).
 * Other named members are recorded too, for TX1006 once the receiver is proven to be a contract.
 */
import {
    child,
    children,
    field,
    flag,
    forEachChild,
    isIdentifier,
    type AstNode,
} from '../ast.ts'
import type { ScopeTracker } from '../scope/scope_tracker.ts'
import type { FacadeScan } from './facade.ts'
import type { ModuleRecords } from './module_records.ts'
import { type ParentIndex, unwrap } from './syntax.ts'

/** A `style` use that certifies nothing, with its receiver and why. */
export interface StyleUse {
    readonly receiver: AstNode
    readonly node: AstNode
    readonly message: string
    readonly code?: 'TX1006'
}

export interface ContractScan {
    /** `<binding>.style({...})` calls, wherever they stand. */
    readonly calls: readonly AstNode[]
    readonly uses: readonly StyleUse[]
}

export class ContractScanner {
    readonly #tracker: ScopeTracker
    readonly #parents: ParentIndex
    readonly #facade: FacadeScan
    readonly #records: ModuleRecords

    constructor(
        tracker: ScopeTracker,
        parents: ParentIndex,
        facade: FacadeScan,
        records: ModuleRecords
    ) {
        this.#tracker = tracker
        this.#parents = parents
        this.#facade = facade
        this.#records = records
    }

    scan(program: AstNode): ContractScan {
        const calls: AstNode[] = []
        const uses: StyleUse[] = []
        const stack: AstNode[] = [program]
        for (let node = stack.pop(); node; node = stack.pop()) {
            if (node.type === 'MemberExpression')
                this.#member(node, calls, uses)
            else if (node.type === 'VariableDeclarator')
                this.#destructured(node, uses)
            forEachChild(node, (item) => stack.push(item))
        }
        return { calls, uses }
    }

    #member(member: AstNode, calls: AstNode[], uses: StyleUse[]): void {
        const property = child(member, 'property')
        const computed = flag(member, 'computed')
        const literal =
            property?.type === 'Literal' ? field(property, 'value') : undefined
        const name = computed
            ? typeof literal === 'string'
                ? literal
                : undefined
            : isIdentifier(property)
              ? property.name
              : undefined
        if (name === undefined) return
        const object = child(member, 'object')
        const receiver = object ? unwrap(object) : undefined
        if (!receiver || !this.#static(receiver)) return
        if (name !== 'style') {
            uses.push({
                receiver,
                node: member,
                code: 'TX1006',
                message: `A Style Contract has only style(); ${JSON.stringify(name)} is not a method.`,
            })
            return
        }
        if (computed) {
            uses.push({
                receiver,
                node: member,
                message:
                    'reads style by element access: call contract.style({...}) directly',
            })
            return
        }
        if (receiver !== object || flag(member, 'optional')) {
            uses.push({
                receiver,
                node: member,
                message:
                    'is called on the contract itself, not on a wrapped or optional receiver',
            })
            return
        }
        const call = this.#parents.parent(member)
        const called =
            call?.type === 'CallExpression' && child(call, 'callee') === member
        if (!called) {
            uses.push({
                receiver,
                node: member,
                message:
                    'is called where it is written: const value = contract.style({...})',
            })
            return
        }
        const args = children(call, 'arguments')
        const style = args.length === 1 ? unwrap(args[0]) : undefined
        if (style?.type === 'ObjectExpression' && !flag(call, 'optional'))
            calls.push(call)
        else
            uses.push({
                receiver,
                node: call,
                message:
                    'takes one style object written in place: contract.style({...})',
            })
    }

    /** `const { style } = contract`. */
    #destructured(declarator: AstNode, uses: StyleUse[]): void {
        const pattern = child(declarator, 'id')
        const init = child(declarator, 'init')
        const receiver = init ? unwrap(init) : undefined
        if (
            pattern?.type !== 'ObjectPattern' ||
            !receiver ||
            !this.#static(receiver)
        )
            return
        const takesStyle = children(pattern, 'properties').some((property) => {
            const key = child(property, 'key')
            return isIdentifier(key) && key.name === 'style'
        })
        if (takesStyle)
            uses.push({
                receiver,
                node: declarator,
                message:
                    'is not destructured: call contract.style({...}) on the contract',
            })
    }

    /**
     * What may be a contract: an import other than the facade, a module const initialized by
     * `tx.defineStyleContract(...)` or by another such reference, or a static member chain of one (`ns.contract`).
     */
    #static(node: AstNode, seen = new Set<AstNode>()): boolean {
        if (isIdentifier(node)) {
            if (
                this.#facade.hasBinding(this.#tracker.symbolOf(node)) ||
                !this.#tracker.isModuleBinding(node)
            )
                return false
            const symbol = this.#tracker.symbolOf(node)
            if (!symbol) return false
            if (this.#records.importOf(symbol)) return true
            return symbol.declarations.some((declaration) => {
                const declarator = this.#parents.parent(declaration)
                const init =
                    declarator?.type === 'VariableDeclarator'
                        ? unwrap(child(declarator, 'init'))
                        : undefined
                if (!init || seen.has(init)) return false
                seen.add(init)
                return init.type === 'CallExpression'
                    ? this.#facade.methodOf(init) === 'defineStyleContract'
                    : this.#static(init, seen)
            })
        }
        if (
            node.type !== 'MemberExpression' ||
            flag(node, 'computed') ||
            flag(node, 'optional')
        )
            return false
        const object = child(node, 'object')
        return object !== undefined && this.#static(object, seen)
    }
}
