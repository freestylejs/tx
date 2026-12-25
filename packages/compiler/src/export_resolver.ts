import type { ModuleAnalysis, ExportRecord } from '@tailwind-x/frontend'
import type { ModuleLinks } from './designator.ts'

type Binding =
    | { readonly kind: 'local'; readonly module: string; readonly name: string }
    | { readonly kind: 'namespace'; readonly module: string }
    | {
          readonly kind: 'external'
          readonly module: string
          readonly index: number
          readonly name: string
          readonly identity: string
          readonly uncertain: boolean
      }

export type ExportResolution =
    | Binding
    | { readonly kind: 'missing' }
    | { readonly kind: 'ambiguous' }
    | { readonly kind: 'runtime' }

/** Resolves an ESM export to its binding, without evaluating what that binding holds. */
export class ExportResolver {
    readonly #modules: ReadonlyMap<string, ModuleAnalysis>
    readonly #links: ModuleLinks
    readonly #memo = new Map<string, ExportResolution>()

    constructor(
        modules: ReadonlyMap<string, ModuleAnalysis>,
        links: ModuleLinks
    ) {
        this.#modules = modules
        this.#links = links
    }

    resolve(module: string, name: string): ExportResolution {
        const key = JSON.stringify([module, name])
        const cached = this.#memo.get(key)
        if (cached) return cached
        // Only complete queries are memoized. A branch pruned by the resolve set
        // may resolve when queried independently.
        const result = this.#resolve(module, name, new Set())
        this.#memo.set(key, result)
        return result
    }

    #resolve(
        module: string,
        name: string,
        seen: Set<string>
    ): ExportResolution {
        const key = JSON.stringify([module, name])
        if (seen.has(key)) return { kind: 'missing' }
        seen.add(key)
        const analysis = this.#modules.get(module)
        if (!analysis) return { kind: 'runtime' }
        const explicit = analysis.exports.find(
            (entry) =>
                entry.name === name &&
                !(
                    entry.kind === 'reexport' &&
                    entry.name === '*' &&
                    entry.imported === '*'
                )
        )
        if (explicit) {
            if (explicit.kind === 'local')
                return { kind: 'local', module, name: explicit.local }
            return this.#follow(
                module,
                explicit,
                explicit.imported,
                false,
                seen
            )
        }
        if (name === 'default') return { kind: 'missing' }

        let found: Binding | undefined
        let uncertain = false
        let opaque: Binding | undefined
        for (const entry of analysis.exports) {
            if (!isStar(entry)) continue
            const next = this.#follow(module, entry, name, true, seen)
            if (next.kind === 'missing') continue
            if (next.kind === 'ambiguous') return next
            if (next.kind === 'runtime') {
                uncertain = true
                continue
            }
            if (next.kind === 'external' && next.uncertain) {
                if (opaque && identity(opaque) !== identity(next))
                    uncertain = true
                opaque = next
                continue
            }
            if (found && identity(found) !== identity(next))
                return { kind: 'ambiguous' }
            found = next
        }
        if (
            uncertain ||
            (found && opaque && identity(found) !== identity(opaque))
        )
            return { kind: 'runtime' }
        return found ?? opaque ?? { kind: 'missing' }
    }

    #follow(
        module: string,
        entry: Extract<ExportRecord, { kind: 'reexport' }>,
        name: string,
        uncertain: boolean,
        seen: Set<string>
    ): ExportResolution {
        const record = this.#modules.get(module)?.imports[entry.import]
        if (!record) return { kind: 'missing' }
        const target = this.#links.get(module)?.get(record.specifier) ?? null
        if (target !== null && this.#modules.has(target))
            return name === '*' && !uncertain
                ? { kind: 'namespace', module: target }
                : this.#resolve(target, name, seen)
        return {
            kind: 'external',
            module,
            index: entry.import,
            name,
            identity: JSON.stringify([target ?? record.specifier, name]),
            uncertain,
        }
    }
}

function isStar(
    entry: ExportRecord
): entry is Extract<ExportRecord, { kind: 'reexport' }> {
    return (
        entry.kind === 'reexport' &&
        entry.name === '*' &&
        entry.imported === '*'
    )
}

function identity(binding: Binding): string {
    if (binding.kind === 'external') return binding.identity
    return JSON.stringify([
        binding.module,
        binding.kind === 'namespace' ? '*' : binding.name,
    ])
}
