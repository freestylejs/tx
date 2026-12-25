import {
    type ArbitraryKind,
    type CandidateForm,
    type CandidateFormAnswer,
    separatorPositions,
} from '@tailwind-x/model'
import type { TwCandidate, TwDesignSystem } from './design_system.ts'

/**
 * How Tailwind parses and prints candidates under a loaded state (session reference F,
 * `validate`). A candidate is valid when every parse prints the same, the arbitrary parts agree, and the
 * printed form parses back to itself. A release without `printCandidate` prints the spelling as written, and its parses
 * are the same when they compile to the same nodes. Whether the state emits CSS is the `facts` answer's.
 */
export class CandidateForms {
    readonly #ds: TwDesignSystem
    readonly #prefix: string | null
    readonly #print: ((candidate: TwCandidate) => string) | null

    constructor(designSystem: TwDesignSystem) {
        this.#ds = designSystem
        this.#prefix = designSystem.theme.prefix || null
        this.#print =
            typeof designSystem.printCandidate === 'function'
                ? (candidate) => designSystem.printCandidate!(candidate)
                : null
    }

    answer(candidate: string): CandidateFormAnswer {
        const parsed = this.#parse(candidate)
        if (typeof parsed === 'string') return invalid(parsed)
        if (parsed.length === 0) return invalid('Candidate did not parse')
        const printed = [
            ...new Set(parsed.map((item) => this.#printed(item, candidate))),
        ]
        if (printed.length > 1 || !this.#sameNodes(parsed))
            return invalid(
                `Candidate has non-equivalent parses: ${printed.join(', ')}`,
                parsed
            )
        const canonical = printed[0]!
        const kinds = agreedKinds(parsed)
        if (kinds === null)
            return invalid(
                'Candidate equivalent parses disagree on arbitrary syntax',
                parsed
            )
        const again = canonical === candidate ? parsed : this.#parse(canonical)
        if (
            typeof again === 'string' ||
            again.length === 0 ||
            again.some((item) => this.#printed(item, canonical) !== canonical)
        )
            return invalid(
                'Candidate parse/print round-trip is unstable',
                parsed
            )
        if (JSON.stringify(agreedKinds(again)) !== JSON.stringify(kinds))
            return invalid(
                'Candidate arbitrary syntax round-trip is unstable',
                parsed
            )
        return {
            valid: true,
            canonical,
            syntax: {
                ...formOf(canonical, again[0]!, this.#prefix),
                arbitraryKinds: kinds,
            },
        }
    }

    /** Every parse, or why Tailwind's parser threw. */
    #parse(candidate: string): TwCandidate[] | string {
        try {
            return [...this.#ds.parseCandidate(candidate)]
        } catch (error) {
            return error instanceof Error ? error.message : String(error)
        }
    }

    #printed(candidate: TwCandidate, written: string): string {
        return this.#print === null ? written : this.#print(candidate)
    }

    /** Without a printer, parses are one candidate when they compile to the same nodes. */
    #sameNodes(parsed: readonly TwCandidate[]): boolean {
        if (this.#print !== null || parsed.length < 2) return true
        try {
            const compiled = parsed.map((item) =>
                JSON.stringify(
                    this.#ds.compileAstNodes(item).map((entry) => entry.node)
                )
            )
            return new Set(compiled).size === 1
        } catch {
            return false
        }
    }
}

/** An invalid answer, with the bracketed parts of every parse Tailwind returned (`unionKinds`). */
const invalid = (
    reason: string,
    parsed: readonly TwCandidate[] = []
): CandidateFormAnswer => ({
    valid: false,
    reason,
    arbitraryKinds: unionKinds(parsed),
})

const KIND_ORDER: readonly ArbitraryKind[] = ['property', 'value', 'modifier']

/**
 * The bracketed parts of any of the parses, in the order property, value, modifier: what
 * `strict.disableArbitraryLiteral` reads, whether or not the parses agree on one printed form.
 */
export function unionKinds(parsed: readonly TwCandidate[]): ArbitraryKind[] {
    const kinds = new Set(parsed.flatMap((item) => kindsOf(item)))
    return KIND_ORDER.filter((kind) => kinds.has(kind))
}

/** The bracketed parts of one parse: the property, the value, the modifier. */
function kindsOf(candidate: TwCandidate): ArbitraryKind[] {
    const kinds: ArbitraryKind[] = []
    const value = candidate.value
    if (candidate.kind === 'arbitrary') kinds.push('property')
    if (typeof value === 'object' && value?.kind === 'arbitrary')
        kinds.push('value')
    if (candidate.modifier?.kind === 'arbitrary') kinds.push('modifier')
    return kinds
}

/** The parses' bracketed parts when they all agree, else `null`. */
function agreedKinds(parsed: readonly TwCandidate[]): ArbitraryKind[] | null {
    const unique = [
        ...new Set(parsed.map((item) => JSON.stringify(kindsOf(item)))),
    ]
    return unique.length === 1
        ? (JSON.parse(unique[0]!) as ArbitraryKind[])
        : null
}

/** The parts of a printed candidate: its variants, outermost first, and the utility with its root, value and modifier. */
function formOf(
    canonical: string,
    parsed: TwCandidate,
    prefix: string | null
): Omit<CandidateForm, 'arbitraryKinds'> {
    const unprefixed =
        prefix !== null && canonical.startsWith(`${prefix}:`)
            ? canonical.slice(prefix.length + 1)
            : canonical
    const colons = separatorPositions(unprefixed, ':')
    const variants = colons.map((position, index) =>
        unprefixed.slice(index === 0 ? 0 : colons[index - 1]! + 1, position)
    )
    const utility = unprefixed.slice(colons.length > 0 ? colons.at(-1)! + 1 : 0)
    const important = utility.endsWith('!') || utility.startsWith('!')
    const atom = utility.endsWith('!')
        ? utility.slice(0, -1)
        : utility.startsWith('!')
          ? utility.slice(1)
          : utility
    let root: string | null = null
    let value: string | null = null
    let modifier: string | null = null
    if (parsed.kind === 'functional' && typeof parsed.root === 'string') {
        root = parsed.root
        const rest = atom.startsWith(`${root}-`)
            ? atom.slice(root.length + 1)
            : null
        if (rest !== null) {
            const slashes = separatorPositions(rest, '/')
            if (parsed.modifier && slashes.length > 0) {
                value = rest.slice(0, slashes.at(-1))
                modifier = rest.slice(slashes.at(-1)! + 1)
            } else value = rest
        }
    }
    return { variants, utility: atom, root, value, modifier, important }
}
