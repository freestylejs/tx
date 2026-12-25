import type {
    ModuleAnalysis,
    StyleNode,
    TxCall,
    ValueItem,
} from '@tailwind-x/frontend'
import { isKeyName } from '@tailwind-x/model'
import { Designator } from './designator.ts'
import type { EntryInput } from './entry_compiler.ts'
import { bundleId } from './facts.ts'
import { ItemMaterializer, type Materialized } from './items.ts'
import { type StyleVisitor, StyleWalker } from './style_walk.ts'
import { TokenReferences } from './themes/token_refs.ts'
import { VariableRoots } from './variables.ts'

/**
 * What the session asks the host for before compiling (architecture §3.2), in two rounds that walk the styles exactly as the
 * builder does: each literal under its `$name` keys' Tailwind segments, a spread style's at the place it is spread.
 * What the compile reports instead (an unknown variant, a refused spread) adds none. Each array value of two or more
 * classes is also a bundle whose stylesheet order the host gives (keys-and-merging §4.7, TX1211).
 */
export interface PrefetchRound {
    readonly candidates: readonly string[]
    readonly bundles: readonly (readonly string[])[]
}

const hasReference = (values: readonly ValueItem[]): boolean =>
    values.some((item) => item.kind === 'ref' || item.kind === 'member')

/**
 * Round 1, before any fact: every class string and raw class, the root probes of each declared variable's key, the
 * classes each token reference makes on the roots of its key that take its namespace, and the bundles of class strings
 * and raw classes alone.
 */
export function writtenCandidates(
    input: Pick<
        EntryInput,
        | 'modules'
        | 'links'
        | 'state'
        | 'theme'
        | 'packages'
        | 'packageTokens'
        | 'foreign'
    >
): PrefetchRound {
    const out = new Set<string>()
    const bundles = new Bundles()
    const designator = new Designator(
        input.modules,
        input.links,
        input.packages,
        input.packageTokens,
        input.foreign
    )
    const roots = new VariableRoots(input.state, null)
    const items = new ItemMaterializer(
        designator,
        input.state,
        roots,
        '',
        new TokenReferences(input.state, null, input.theme)
    )
    walkWrites(input, designator, (module, entry, path) => {
        const values = entry.value.values
        for (const item of values) {
            addCandidate(out, items.written(item, path))
            // A string of several classes is refused (TX1201); their facts tell the author the key of each.
            for (const part of items.parts(item, path)) out.add(part.candidate)
            for (const probe of items.tokenProbes(module, item, entry.key))
                out.add(probe)
        }
        if (values.length > 1 && !hasReference(values))
            bundles.add(items.bundle(module, values, path, entry.key))
    })
    for (const analysis of input.modules.values())
        for (const call of analysis.calls)
            if (
                call.method === 'variable' &&
                call.key &&
                isKeyName(call.key.value)
            )
                for (const probe of roots.probes(call.key.value)) out.add(probe)
    return { candidates: [...out], bundles: bundles.list() }
}

/**
 * Round 2, with round 1's facts: the class each variable or token reference materializes, at each path it is written,
 * and the bundles that hold a reference.
 */
export function materializedCandidates(
    input: Pick<
        EntryInput,
        | 'modules'
        | 'links'
        | 'state'
        | 'facts'
        | 'namespace'
        | 'theme'
        | 'packages'
        | 'packageTokens'
        | 'foreign'
    >
): PrefetchRound {
    // Without a declaration or a projected token, a reference materializes nothing (TX1006, TX1701 or TX1001).
    const declares =
        input.theme.tokens.length > 0 ||
        [...input.modules.values()].some((analysis) =>
            analysis.calls.some((call) => call.method === 'variable')
        )
    if (!declares) return { candidates: [], bundles: [] }
    const out = new Set<string>()
    const bundles = new Bundles()
    const designator = new Designator(
        input.modules,
        input.links,
        input.packages,
        input.packageTokens,
        input.foreign
    )
    const items = new ItemMaterializer(
        designator,
        input.state,
        new VariableRoots(input.state, input.facts),
        input.namespace,
        new TokenReferences(input.state, input.facts, input.theme)
    )
    walkWrites(input, designator, (module, entry, path) => {
        const values = entry.value.values
        for (const item of values)
            if (item.kind === 'ref' || item.kind === 'member')
                addCandidate(
                    out,
                    items.materialize(module, item, path, entry.key)
                )
        if (values.length > 1 && hasReference(values))
            bundles.add(items.bundle(module, values, path, entry.key))
    })
    return { candidates: [...out], bundles: bundles.list() }
}

/** Distinct bundles of two or more classes. */
class Bundles {
    readonly #byId = new Map<string, readonly string[]>()

    add(bundle: readonly string[]): void {
        if (bundle.length > 1) this.#byId.set(bundleId(bundle), bundle)
    }

    list(): (readonly string[])[] {
        return [...this.#byId.values()]
    }
}

function addCandidate(out: Set<string>, item: Materialized | null): void {
    if (item?.kind === 'candidate') out.add(item.candidate)
}

/** Every write of every declared style, at its module and variant path. */
function walkWrites(
    input: Pick<EntryInput, 'modules' | 'state'>,
    designator: Designator,
    write: (
        module: string,
        entry: Parameters<StyleVisitor['write']>[0],
        path: readonly string[]
    ) => void
): void {
    const walker = new StyleWalker(designator, input.state)
    for (const [module, analysis] of input.modules)
        for (const style of declaredStyles(
            analysis,
            (call) =>
                designator.designate(module, call.contract).kind === 'contract'
        ))
            walker.walk(module, style.entries, {
                write: (entry, site) => write(site.module, entry, site.path),
                unknownVariant: () => undefined,
                refuse: () => undefined,
            })
}

/**
 * The styles a module declares: each `tx.style()`, each `tx.create()` member and each contract style whose receiver is
 * a Style Contract, each at its own root; a style spread into another is met there again, under the spread's path.
 */
function declaredStyles(
    analysis: ModuleAnalysis,
    certifies: (call: TxCall & { method: 'contractStyle' }) => boolean
): StyleNode[] {
    return analysis.calls.flatMap((call) =>
        call.method === 'style'
            ? [call.style]
            : call.method === 'create'
              ? call.members.map((member) => member.style)
              : call.method === 'contractStyle' && certifies(call)
                ? [call.style]
                : []
    )
}
