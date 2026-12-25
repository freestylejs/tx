/**
 * What a functional root takes besides the values Tailwind lists for it, learned once per install from the roots
 * themselves (architecture §4.1). Both answers are proposals only: the class each makes is compiled before it counts.
 */
import type { RootValueRecord } from '@tailwind-x/model'
import type { TwCandidate, TwDesignSystem } from '../child/design_system.ts'
import { ThemeReadCapture, type ThemeReads } from './theme_reads.ts'

/** A value no theme defines and no root compares with: the lookups it causes are the root's own. */
const SENTINEL = 'tx-no-such-value'

/** A quoted word standing alone in a function's text. */
const QUOTED_WORD = /(["'`])([A-Za-z][A-Za-z0-9-]*)\1/gu

/** Every functional root with values to learn, in the registry's order. */
export function rootValuesOf(ds: TwDesignSystem): RootValueRecord[] {
    const roots = [...new Set(ds.utilities.keys('functional'))]
    const namespaces = new RootNamespaceReads(ds).of(roots)
    return roots.flatMap((root) => {
        const record: RootValueRecord = {
            root,
            namespaces: namespaces.get(root) ?? [],
            words: wordsOf(ds, root),
        }
        return record.namespaces.length + record.words.length === 0
            ? []
            : [record]
    })
}

/** The theme namespaces a root's compile looks an unknown named value up in. */
class RootNamespaceReads {
    readonly #ds: TwDesignSystem
    readonly #capture: ThemeReadCapture

    constructor(ds: TwDesignSystem) {
        this.#ds = ds
        this.#capture = new ThemeReadCapture(ds)
    }

    /** Empty on a release whose lookups cannot be observed (`ThemeReadCapture.supported`). */
    of(roots: readonly string[]): ReadonlyMap<string, readonly string[]> {
        return new Map(
            this.#capture.during(() =>
                roots.map((root) => [root, this.#namespacesOf(root)] as const)
            )
        )
    }

    #namespacesOf(root: string): readonly string[] {
        const prefix = this.#ds.theme.prefix ? `${this.#ds.theme.prefix}:` : ''
        const { reads } = this.#capture.record(() => {
            for (const candidate of this.#ds.parseCandidate(
                `${prefix}${root}-${SENTINEL}`
            ))
                if (isOf(candidate, root)) this.#ds.compileAstNodes(candidate)
        })
        return [...new Set(namespacesIn(reads))]
    }
}

/** Whether a parse reads the name under `root`, not under a shorter root. */
function isOf(candidate: TwCandidate, root: string): boolean {
    return candidate.kind === 'functional' && candidate.root === root
}

function namespacesIn(reads: ThemeReads): string[] {
    const end = `-${SENTINEL}`
    return [
        ...reads.themeKeys
            .filter((key) => key.endsWith(end))
            .map((key) => key.slice(0, -end.length)),
        ...reads.themeNamespaces,
    ]
}

/**
 * The words in the text of a root's own compile functions: a value Tailwind handles in code (`filter-none`) is a word
 * there. A registration whose function or text is not there gives none.
 */
function wordsOf(ds: TwDesignSystem, root: string): string[] {
    const get = ds.utilities.get
    if (typeof get !== 'function') return []
    const registrations = Reflect.apply(get, ds.utilities, [root]) ?? []
    const words = new Set<string>()
    for (const registration of registrations) {
        const compile = compileFunctionOf(registration)
        if (compile === null) continue
        const text: string = Function.prototype.toString.call(compile)
        for (const match of text.matchAll(QUOTED_WORD))
            if (match[2] !== undefined) words.add(match[2])
    }
    return [...words]
}

/** The compile function of a functional registration, or `null` for any other shape. */
function compileFunctionOf(registration: unknown): CallableFunction | null {
    if (registration === null || typeof registration !== 'object') return null
    if (!('kind' in registration) || registration.kind !== 'functional')
        return null
    const compile = 'compileFn' in registration ? registration.compileFn : null
    return typeof compile === 'function' ? (compile as CallableFunction) : null
}
