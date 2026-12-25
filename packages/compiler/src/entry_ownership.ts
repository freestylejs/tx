import type { ModuleAnalysis } from '@tailwind-x/frontend'
import { Designator, type Designation, type ModuleLinks } from './designator.ts'

type ForeignValue = Extract<Designation, { readonly kind: 'invalid' }>

/** Proves a cross-entry TX reference; an ordinary JavaScript value has no refusal. */
export interface ForeignReferences {
    resolve(
        module: string,
        specifier: string,
        members: readonly string[]
    ): ForeignValue | null
}

/**
 * Entry ownership from parsed facades, resolved project imports and configured
 * membership. Root facade imports are neutral; explicit entry facades are not.
 * The session supplies filesystem facts; no pattern matching or reads occur here.
 */
export class EntryOwnership implements ForeignReferences {
    readonly #entry: string
    readonly #modules: ReadonlyMap<string, ModuleAnalysis>
    readonly #links: ModuleLinks
    readonly #configured: ReadonlyMap<string, ReadonlySet<string>>
    readonly #values: Designator
    readonly #allowed = new Map<string, boolean>()

    constructor(
        entry: string,
        modules: ReadonlyMap<string, ModuleAnalysis>,
        links: ModuleLinks,
        configured: ReadonlyMap<string, ReadonlySet<string>>
    ) {
        this.#entry = entry
        this.#modules = modules
        this.#links = links
        this.#configured = configured
        this.#values = new Designator(modules, links)
    }

    allows(file: string): boolean {
        const cached = this.#allowed.get(file)
        if (cached !== undefined) return cached
        const answer = this.#allows(file)
        this.#allowed.set(file, answer)
        return answer
    }

    #allows(file: string): boolean {
        const owner = this.#owner(file)
        if (owner !== null) return owner === this.#entry
        if (
            !this.#configured.get(this.#entry)?.has(file) &&
            [...this.#configured].some(
                ([entry, files]) => entry !== this.#entry && files.has(file)
            )
        )
            return false
        const seen = new Set([file])
        const queue = [file]
        while (queue.length > 0) {
            const at = queue.pop()!
            for (const dependency of this.#links.get(at)?.values() ?? []) {
                if (
                    dependency === null ||
                    seen.has(dependency) ||
                    !this.#modules.has(dependency)
                )
                    continue
                seen.add(dependency)
                const dependencyOwner = this.#owner(dependency)
                if (dependencyOwner !== null) {
                    if (dependencyOwner !== this.#entry) return false
                } else queue.push(dependency)
            }
        }
        return true
    }

    #owner(file: string): string | null {
        const specifier = this.#modules.get(file)?.facade?.specifier
        return specifier?.startsWith('@tailwind-x/core/entries/')
            ? specifier.slice('@tailwind-x/core/entries/'.length)
            : null
    }

    resolve(
        module: string,
        specifier: string,
        members: readonly string[]
    ): ForeignValue | null {
        const target = this.#links.get(module)?.get(specifier)
        if (target === undefined || target === null || members.length === 0)
            return null
        const value = this.#values.exported(
            target,
            members[0]!,
            members.slice(1)
        )
        if (
            !TX_VALUES.has(value.kind) ||
            !('module' in value) ||
            (this.allows(target) && this.allows(value.module))
        )
            return null
        return {
            kind: 'invalid',
            code: 'TX1006',
            reason: `"${members.join('.')}" from ${target} crosses an entry boundary (producer ${value.module}); a module may take TX values from one entry only`,
        }
    }
}

const TX_VALUES: ReadonlySet<Designation['kind']> = new Set([
    'style',
    'sheet',
    'member',
    'condition',
    'variable',
    'variableRef',
    'contract',
    'contractStyle',
    'recipe',
    'invocation',
    'compose',
    'tokens',
    'tokenGroup',
    'token',
    'theme',
    'override',
])
