/**
 * Theme reads of one class's compile (invariant I1). Tailwind compiles a class deterministically from its
 * utility registrations, the theme lookups the compile makes, the prefix and `important`; so recording each class's
 * lookups lets Level 2 find every class a project's theme can change.
 *
 * A compile looks the theme up through the theme's own `values` store (`has`, `get`) and enumerates namespaces through
 * `namespace` and `keysInNamespaces`. The capture interposes on exactly those four, on the instances, and restores them
 * afterwards. Tailwind caches `parseCandidate` and `compileAstNodes` per candidate, so only a class's first compile in
 * a design system shows its reads: capture before anything else compiles (`getClassOrder` and `candidatesToCss`
 * compile).
 */
import type { TwDesignSystem } from '../child/design_system.ts'
import { interpose, namespaceList } from './interpose.ts'

export interface ThemeReads {
    /** Every theme key looked up, found or not, each once, in first-lookup order. */
    readonly themeKeys: string[]
    /** Every namespace enumerated, each once, in first-enumeration order. */
    readonly themeNamespaces: string[]
}

const NO_READS = (): ThemeReads => ({ themeKeys: [], themeNamespaces: [] })

export class ThemeReadCapture {
    /** Whether this release exposes the four lookups the capture interposes on. */
    readonly supported: boolean
    readonly #ds: TwDesignSystem
    #keys: Set<string> | null = null
    #namespaces: Set<string> | null = null

    constructor(ds: TwDesignSystem) {
        this.#ds = ds
        const theme = ds.theme
        this.supported =
            theme.values instanceof Map &&
            typeof theme.namespace === 'function' &&
            typeof theme.keysInNamespaces === 'function'
    }

    /** Runs `body` with the lookups interposed; `record` calls inside it capture per class. */
    during<T>(body: () => T): T {
        if (!this.supported) return body()
        const theme = this.#ds.theme
        const values = theme.values as Map<string, unknown>
        const key = (args: readonly unknown[]) => {
            if (typeof args[0] === 'string') this.#keys?.add(args[0])
        }
        const namespaces = (args: readonly unknown[]) => {
            for (const namespace of namespaceList(args[0]))
                this.#namespaces?.add(namespace)
        }
        const restore = [
            interpose(values, 'has', key),
            interpose(values, 'get', key),
            interpose(theme, 'namespace', namespaces),
            interpose(theme, 'keysInNamespaces', namespaces),
        ]
        try {
            return body()
        } finally {
            for (const undo of restore.toReversed()) undo()
        }
    }

    /** The reads `body` makes; empty lists when the capture is not supported. Call inside `during`. */
    record<T>(body: () => T): {
        readonly result: T
        readonly reads: ThemeReads
    } {
        if (!this.supported) return { result: body(), reads: NO_READS() }
        const keys = new Set<string>()
        const namespaces = new Set<string>()
        this.#keys = keys
        this.#namespaces = namespaces
        try {
            const result = body()
            return {
                result,
                reads: {
                    themeKeys: [...keys],
                    themeNamespaces: [...namespaces],
                },
            }
        } finally {
            this.#keys = null
            this.#namespaces = null
        }
    }
}
