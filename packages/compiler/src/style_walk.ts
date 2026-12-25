import type {
    ConditionEntry,
    Range,
    SpreadEntry,
    StyleEntry,
    StyleNode,
    VariantEntry,
    WriteEntry,
} from '@tailwind-x/frontend'
import type { TxDiagnosticFields, TxErrorCode } from '@tailwind-x/model'
import type { Designation, Designator } from './designator.ts'
import type { StateFacts } from './facts.ts'
import { refusedAt } from './unknown_member.ts'

/** Where a write stands: its module (diagnostics locate there) and whether a spread brought it into the style. */
export interface WriteSite {
    readonly module: string
    readonly path: readonly string[]
    /** The outermost spread that brought the write into the style being built, or `null` for a field written in it. */
    readonly spread: SpreadSite | null
}

/** Where a spread is written: its module and the range of `...value`. */
export interface SpreadSite {
    readonly module: string
    readonly range: Range
}

/** What a style's walk meets, in source order. */
export interface StyleVisitor {
    write(entry: WriteEntry, site: WriteSite): void
    /** A `$name` key the state has no variant for (TX1101). */
    unknownVariant(entry: VariantEntry, site: WriteSite): void
    /** A spread or a condition key whose value TX refuses: its code, reason and range in `module`. */
    refuse(
        module: string,
        code: TxErrorCode,
        message: string,
        range: Range,
        fields?: TxDiagnosticFields
    ): void
}

/**
 * One walk of a style object's entries (keys-and-merging §4.6), shared by the
 * session's fact prefetch and the style builder so both meet the same
 * classes at the same variant paths: `$name` keys nest by their Tailwind
 * segment, `[cond]` keys by the segment their `tx.condition()` declares, in
 * source nesting order, and a spread puts the entries a style was written with
 * at its place, read in that style's own module: the written object, never the
 * style's merged handle, so its keys land under the path of the spread.
 */
export class StyleWalker {
    readonly #designator: Designator
    readonly #state: StateFacts

    constructor(designator: Designator, state: StateFacts) {
        this.#designator = designator
        this.#state = state
    }

    walk(
        module: string,
        entries: readonly StyleEntry[],
        visitor: StyleVisitor
    ): void {
        this.#walk(module, entries, [], null, new Set(), visitor)
    }

    #walk(
        module: string,
        entries: readonly StyleEntry[],
        path: readonly string[],
        spread: SpreadSite | null,
        spreading: ReadonlySet<string>,
        visitor: StyleVisitor
    ): void {
        for (const entry of entries) {
            const site: WriteSite = { module, path, spread }
            if (entry.kind === 'write') visitor.write(entry, site)
            else if (entry.kind === 'variant') {
                const segment = this.#state.variantSegment(entry.name)
                if (segment === null) visitor.unknownVariant(entry, site)
                else
                    this.#walk(
                        module,
                        entry.style.entries,
                        [...path, segment],
                        spread,
                        spreading,
                        visitor
                    )
            } else if (entry.kind === 'condition')
                this.#condition(module, entry, path, spread, spreading, visitor)
            else this.#spread(module, entry, path, spread, spreading, visitor)
        }
    }

    #condition(
        module: string,
        entry: ConditionEntry,
        path: readonly string[],
        spread: SpreadSite | null,
        spreading: ReadonlySet<string>,
        visitor: StyleVisitor
    ): void {
        const target = this.#designator.designate(module, entry.condition)
        if (target.kind === 'condition') {
            // A segment the declaration already reported (TX1102) contributes nothing.
            if (target.segment !== null)
                this.#walk(
                    module,
                    entry.style.entries,
                    [...path, target.segment],
                    spread,
                    spreading,
                    visitor
                )
            return
        }
        visitor.refuse(
            module,
            target.kind === 'invalid' ? target.code : 'TX1004',
            target.kind === 'invalid'
                ? `The computed key is not a tx.condition(): ${target.reason}.`
                : 'A computed key names a tx.condition() declared as a top-level const: [cond] with const cond = tx.condition("…").',
            entry.range
        )
    }

    #spread(
        module: string,
        entry: SpreadEntry,
        path: readonly string[],
        spread: SpreadSite | null,
        spreading: ReadonlySet<string>,
        visitor: StyleVisitor
    ): void {
        const target = this.#designator.designate(module, entry.value)
        const written = writtenStyle(target)
        if (written === null) {
            const [code, message] = refusal(target)
            const { range, fields } = refusedAt(
                module,
                target.kind === 'invalid' ? target.unknown : undefined,
                entry.range
            )
            visitor.refuse(module, code, message, range, fields)
            return
        }
        const id = `${written.module}\u0000${written.style.range.join(':')}`
        if (spreading.has(id)) {
            visitor.refuse(
                module,
                'TX1005',
                'The style spreads itself: a cyclic static dependency.',
                entry.range
            )
            return
        }
        this.#walk(
            written.module,
            written.style.entries,
            path,
            spread ?? { module, range: entry.range },
            new Set([...spreading, id]),
            visitor
        )
    }
}

/** A style written as an object, with the module that wrote it: what a spread reads. */
interface WrittenStyle {
    readonly module: string
    readonly style: StyleNode
}

/** The object a `tx.style()`, a `tx.create()` member or a `contract.style()` was written with; `null` for any other value. */
function writtenStyle(target: Designation): WrittenStyle | null {
    switch (target.kind) {
        case 'style':
        case 'contractStyle':
            return { module: target.module, style: target.call.style }
        case 'member': {
            const member = target.call.members.find(
                (entry) => entry.name === target.member
            )
            return member
                ? { module: target.module, style: member.style }
                : null
        }
        default:
            return null
    }
}

const SPREAD_RULE =
    'spread a style of this project written as an object (tx.style, a tx.create member, contract.style), or combine finished styles with tx.props(a, b) or tx.compose(a, b)'

/** Why a spread value gives no entries. */
function refusal(target: Designation): [TxErrorCode, string] {
    switch (target.kind) {
        case 'sheet':
            return [
                'TX1002',
                'A whole tx.create() result is not spread: spread one of its styles, ...styles.card.',
            ]
        case 'invalid':
            return [
                target.code,
                `The spread value is not a style written as an object: ${target.reason}.`,
            ]
        // The compiler sees no style here: a package's value, or a plain object or run-time value of this project.
        case 'runtime':
            return [
                'TX1002',
                target.via
                    ? `A value imported from "${target.via.specifier}" is not spread: only a style written in this project is, so combine a package's style with tx.props(a, b) or tx.compose(a, b).`
                    : 'The spread value is a plain object (as const or not) or a run-time value, not a style written as an object: write it with tx.style({ … }) and spread that, or combine finished styles with tx.props(a, b) or tx.compose(a, b).',
            ]
        default:
            return [
                'TX1002',
                `${refused(target)} is not spread: ${SPREAD_RULE}.`,
            ]
    }
}

/** What a refused spread value is, as the message names it. */
function refused(target: Designation): string {
    switch (target.kind) {
        case 'compose':
            return 'A tx.compose() result'
        case 'invocation':
            return 'A recipe call'
        case 'recipe':
            return 'A recipe'
        case 'foreign':
            return 'A value of a module outside this entry'
        default:
            return 'This value'
    }
}
