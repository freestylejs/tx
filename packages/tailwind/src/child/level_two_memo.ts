import type {
    CatalogueSummary,
    LevelTwoEvidence,
    ProjectKnowledge,
    ThemeSurface,
} from '@tailwind-x/model'

/**
 * One state's Level 2 as this child derived it: everything its `level2` reply is made of but `namespaceChanges`, which
 * depends on what the host has read and is asked again each time (architecture §6).
 */
export interface LevelTwoDerivation {
    readonly knowledge: ProjectKnowledge
    readonly evidence: LevelTwoEvidence
    /** `Prediction.declared`. */
    readonly declared: readonly string[] | null
    readonly summary: CatalogueSummary
    readonly surface: ThemeSurface
}

/**
 * Level 2 by state identity, the newest `limit` (architecture §6): a state loaded again with the same bytes and reads, as
 * when one child serves several entries in turn, derives nothing. The key is the caller's: it must hold every input of
 * the derivation (`HostService.#levelTwo`).
 */
export class LevelTwoMemo {
    readonly #entries = new Map<string, LevelTwoDerivation>()
    readonly #limit: number

    constructor(limit = 4) {
        this.#limit = limit
    }

    /** The derivation under `key`, now the newest; `undefined` when none is kept. */
    get(key: string): LevelTwoDerivation | undefined {
        const derivation = this.#entries.get(key)
        if (derivation === undefined) return undefined
        this.#entries.delete(key)
        this.#entries.set(key, derivation)
        return derivation
    }

    /** Keeps `derivation` under `key` as the newest; the oldest goes beyond the limit. */
    keep(key: string, derivation: LevelTwoDerivation): void {
        this.#entries.delete(key)
        this.#entries.set(key, derivation)
        while (this.#entries.size > this.#limit)
            this.#entries.delete(this.#entries.keys().next().value!)
    }

    /** Forgets the derivation under `key`. */
    drop(key: string): void {
        this.#entries.delete(key)
    }

    /** Forgets every derivation: the Level 1 they were derived over is gone, or the host is. */
    clear(): void {
        this.#entries.clear()
    }

    get size(): number {
        return this.#entries.size
    }
}
