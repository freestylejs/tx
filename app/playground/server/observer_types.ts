// Mirror of the Vite plugin's private observer seam. The source is
// packages/hosts/src/vite/observer.ts (OBSERVER_KEY, TxViteObserver and the
// Observed* types); this file repeats its shapes exactly, with the diagnostics
// typed as the public `TxDiagnosticData`, so the playground passes an observer
// to `tx()` without a cast. The seam is not public API: the key stays out of
// `TxViteOptions`.
import type { TxDiagnosticData } from '@tailwind-x/core/session'
import type { TxViteOptions } from '@tailwind-x/core/vite'

export const OBSERVER_KEY: unique symbol = Symbol.for(
    'tailwind-x.vite.observer.v1'
)

export interface ObservedStage {
    readonly stage: string
    readonly ms: number
    readonly notes: Readonly<Record<string, number | string>>
}

export interface ObservedEntry {
    readonly id: string
    /** The entry's CSS file, absolute. */
    readonly cssEntry: string
    /** The entry's CSS as the revision holds it. */
    readonly css: string
    readonly candidates: readonly string[]
    /** The Tailwind version the entry was built with. */
    readonly tailwind: string
    readonly diagnostics: readonly TxDiagnosticData[]
}

export interface ObservedRevision {
    readonly entries: readonly ObservedEntry[]
    readonly diagnostics: readonly TxDiagnosticData[]
    readonly stages: readonly ObservedStage[]
    readonly wallMs: number
}

export type ObservedFailure =
    | {
          readonly kind: 'diagnostics'
          readonly diagnostics: readonly [
              TxDiagnosticData,
              ...TxDiagnosticData[],
          ]
      }
    | { readonly kind: 'error'; readonly message: string }

export interface ObservedStart {
    readonly n: number
    readonly phase: 'start' | 'apply'
    /** Absolute paths. */
    readonly files: readonly string[]
}

export type ObservedEnd =
    | {
          readonly n: number
          readonly status: 'committed'
          readonly revision: ObservedRevision
          readonly wallMs: number
      }
    | {
          readonly n: number
          readonly status: 'failed'
          readonly failure: ObservedFailure
          /** The committed revision, which stays (`null` before the first commit). */
          readonly committed: ObservedRevision | null
          /** The revision it built and the commit refused (`null` when the build itself threw). */
          readonly refused: ObservedRevision | null
          readonly wallMs: number
      }

export interface ObservedTypes {
    readonly n: number
}

export interface Observer {
    start?(event: ObservedStart): void
    stage?(timing: ObservedStage): void
    end?(event: ObservedEnd): void
    types?(event: ObservedTypes): void
}

/** The options of `tx()` that carry an observer. */
export type ObservedOptions = TxViteOptions & {
    readonly [OBSERVER_KEY]: Observer
}
