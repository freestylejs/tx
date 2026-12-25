import { bundleId, type FactSource } from '@tailwind-x/compiler'
import {
    type FactAnswer,
    type LevelTwoFacts,
    ownValue,
    type StoredOrder,
    type TailwindHost,
} from '@tailwind-x/model'

/** Where the table's misses go: the host's `facts`, once the host holds knowledge of the loaded state. */
export type FactHost = Pick<TailwindHost, 'facts'>

/**
 * The class facts a program uses (architecture §4.2), as the user-code host answers them under one knowledge digest, with the
 * stylesheet order of each bundle (keys-and-merging §4.7). The session asks once per batch for the candidates and bundles
 * it has not asked about; a text edit asks only for new ones. A different knowledge digest starts an empty table. A
 * stored build seeds the table from the state's `LevelTwoFacts`, and the table tells what it learned since.
 */
export class FactTable implements FactSource {
    readonly #host: FactHost
    readonly #answers = new Map<string, FactAnswer>()
    readonly #orders = new Map<
        string,
        {
            readonly stored: StoredOrder
            readonly positions: ReadonlyMap<string, bigint | null>
        }
    >()
    #digest: string | null = null
    /** Whether the host answered anything since the table was seeded or started. */
    #learned = false

    constructor(host: FactHost) {
        this.#host = host
    }

    /** Starts the table under `digest` with stored facts of the same knowledge; a record of another digest is ignored. */
    seed(digest: string, stored: LevelTwoFacts | undefined): void {
        this.#start(digest)
        if (stored === undefined || stored.digest !== digest) return
        for (const [candidate, answer] of Object.entries(stored.answers))
            this.#answers.set(candidate, answer)
        for (const order of stored.orders) this.#order(order)
    }

    /** Asks the host for every candidate and bundle not yet answered under `digest`; returns how many candidates it asked. */
    async ensure(
        digest: string,
        candidates: Iterable<string>,
        bundles: Iterable<readonly string[]> = []
    ): Promise<{ asked: number; computeMs: number }> {
        if (digest !== this.#digest) this.#start(digest)
        const missing = [...new Set(candidates)].filter(
            (candidate) => !this.#answers.has(candidate)
        )
        const unordered = new Map<string, readonly string[]>()
        for (const bundle of bundles) {
            const id = bundleId(bundle)
            if (!this.#orders.has(id)) unordered.set(id, bundle)
        }
        if (missing.length === 0 && unordered.size === 0)
            return { asked: 0, computeMs: 0 }
        const asked = [...unordered.values()]
        const reply = await this.#host.facts(missing, {
            bundles: asked,
            suggest: true,
        })
        for (const candidate of missing) {
            const answer = ownValue(reply.result.answers, candidate)
            if (answer) this.#answers.set(candidate, answer)
        }
        for (const [index, bundle] of asked.entries())
            this.#order({
                bundle: [...bundle],
                positions: [...(reply.result.orders[index] ?? [])],
            })
        this.#learned = true
        return { asked: missing.length, computeMs: reply.computeMs }
    }

    fact(candidate: string): FactAnswer | undefined {
        return this.#answers.get(candidate)
    }

    order(
        bundle: readonly string[]
    ): ReadonlyMap<string, bigint | null> | undefined {
        return this.#orders.get(bundleId(bundle))?.positions
    }

    /** The table as a `LevelTwoFacts` record when the host answered something since it was seeded, else `null`. */
    learned(): LevelTwoFacts | null {
        if (!this.#learned || this.#digest === null) return null
        return {
            digest: this.#digest,
            answers: Object.fromEntries(this.#answers),
            orders: [...this.#orders.values()].map((order) => order.stored),
        }
    }

    /** The table's facts are stored: what it learns from now on is new again. */
    stored(): void {
        this.#learned = false
    }

    #start(digest: string): void {
        this.#answers.clear()
        this.#orders.clear()
        this.#digest = digest
        this.#learned = false
    }

    #order(stored: StoredOrder): void {
        this.#orders.set(bundleId(stored.bundle), {
            stored,
            positions: new Map(
                stored.bundle.map((candidate, at) => {
                    const position = stored.positions[at]
                    return [
                        candidate,
                        position === undefined || position === null
                            ? null
                            : BigInt(position),
                    ]
                })
            ),
        })
    }
}
