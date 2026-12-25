import type { ArbitraryLiterals } from '@tailwind-x/compiler'
import {
    type ArbitraryKind,
    ownValue,
    type TailwindHost,
} from '@tailwind-x/model'

/**
 * Which parts of the written classes the loaded Tailwind parses in brackets (`strict.disableArbitraryLiteral`,
 * TX1208), from the host's `candidateForms`: the union over every parse Tailwind returns, so a class whose parses
 * disagree on one printed form (an overlapping root on a release without `printCandidate`) is still classified. Asked only for an entry under
 * the policy, and kept per state (the Level 2 summary digest), so an edit asks only for its new classes.
 */
export class ArbitraryForms {
    readonly #host: TailwindHost
    #digest: string | null = null
    /** Each asked class's bracketed parts, over every parse Tailwind returns (`[]`: none); `null` when unanswered. */
    readonly #kinds = new Map<string, readonly ArbitraryKind[] | null>()

    constructor(host: TailwindHost) {
        this.#host = host
    }

    /** The classification of `candidates` under the state `digest` names, which the host holds. */
    async of(
        digest: string,
        candidates: readonly string[]
    ): Promise<ArbitraryLiterals> {
        if (digest !== this.#digest) {
            this.#kinds.clear()
            this.#digest = digest
        }
        const kinds = this.#kinds
        const missing = [...new Set(candidates)].filter(
            (candidate) => !kinds.has(candidate)
        )
        if (missing.length > 0) {
            const { answers } = (await this.#host.candidateForms(missing))
                .result
            for (const candidate of missing) {
                const answer = ownValue(answers, candidate)
                kinds.set(
                    candidate,
                    answer === undefined
                        ? null
                        : answer.valid
                          ? answer.syntax.arbitraryKinds
                          : answer.arbitraryKinds
                )
            }
        }
        return { kinds: (candidate) => kinds.get(candidate) ?? undefined }
    }
}
