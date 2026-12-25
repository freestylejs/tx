import type { ThemeSurface } from '@tailwind-x/model'
import { unsafeText } from './value_kinds.ts'

/** One certified default of the consumer install, with its private projection and dependency edges. */
export interface NativeBinding {
    readonly variable: string
    readonly alias: string
    readonly css: string
    readonly dependencies: readonly NativeBinding[]
}

/** Authoring identity is independent of the CSS slot a project token happens to replace. */
export interface NativeIdentity {
    readonly namespace: string
    readonly name: string
    readonly bindings: readonly NativeBinding[]
}

/**
 * Certifies only the installed default relation, before loading the entry's projection.
 * Public custom properties can be replaced at runtime, including by authored CSS.
 * Project the requested closure into private aliases, never through a mutable public slot.
 * Each default is resolved once per entry; portable references carry names, not these values.
 */
export class NativeDefaults {
    readonly #values: ThemeSurface['defaultValues']
    readonly #scope: string
    readonly #prefix: string | null
    readonly #memo = new Map<string, NativeBinding | null>()
    readonly #visiting = new Set<string>()

    constructor(surface: ThemeSurface, scope: string) {
        this.#values = surface.defaultValues
        this.#scope = scope
        this.#prefix = surface.prefix
    }

    read(variable: string): NativeBinding | null {
        const known = this.#memo.get(variable)
        if (known !== undefined) return known
        if (this.#visiting.has(variable)) return null
        this.#visiting.add(variable)
        const binding = this.#certify(variable)
        this.#visiting.delete(variable)
        this.#memo.set(variable, binding)
        return binding
    }

    #certify(variable: string): NativeBinding | null {
        if (!Object.hasOwn(this.#values, variable)) return null
        const value = this.#values[variable]
        if (
            value === undefined ||
            unsafeText(value) !== null ||
            /^(?:initial|inherit|unset|revert|revert-layer)$/iu.test(
                value.trim()
            ) ||
            !/^--[\w-]+$/u.test(variable)
        )
            return null

        const dependencies = new Map<string, NativeBinding>()
        const css = rewriteReferences(value, (name) => {
            const lead = this.#prefix === null ? null : `--${this.#prefix}-`
            const canonical =
                lead !== null && name.startsWith(lead)
                    ? `--${name.slice(lead.length)}`
                    : name
            const dependency = this.read(
                Object.hasOwn(this.#values, canonical) ? canonical : name
            )
            if (dependency === null) return null
            dependencies.set(name, dependency)
            return dependency.alias
        })
        if (css === null) return null
        return {
            variable,
            // The double hyphen separates these aliases from token backing names.
            alias: `--tx-${this.#scope}--native-${variable.slice(2)}`,
            css,
            dependencies: [...dependencies.values()],
        }
    }
}

/**
 * Scan CSS function/quoted tokens, rewriting only var()'s first argument.
 * Refuse escaped identifiers, comments, unresolved Tailwind functions and
 * noncanonical references rather than certify a dependency we cannot see.
 */
function rewriteReferences(
    value: string,
    alias: (name: string) => string | null
): string | null {
    const tokens =
        /"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|[\p{L}\p{N}_-]+\(|\\|\/\*|["'!]/gu
    let result = ''
    let copied = 0
    for (const match of value.matchAll(tokens)) {
        const token = match[0]
        if (token.startsWith('"') || token.startsWith("'")) {
            if (token.length === 1) return null
            continue
        }
        if (!token.endsWith('(')) return null
        const fn = token.slice(0, -1).toLowerCase()
        if (fn === 'theme' || fn.startsWith('--')) return null
        if (fn !== 'var') continue
        const start = match.index + token.length
        const reference = /^\s*(--[\w-]+)\s*(?=[,)])/u.exec(value.slice(start))
        const name = reference?.[1]
        if (reference === null || name === undefined) return null
        const replacement = alias(name)
        if (replacement === null) return null
        const at = start + reference[0].indexOf(name)
        result += value.slice(copied, at) + replacement
        copied = at + name.length
    }
    return result + value.slice(copied)
}
