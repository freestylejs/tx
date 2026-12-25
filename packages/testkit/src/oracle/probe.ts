/**
 * The oracle's questions to one loaded design system. Membership is Tailwind's printed CSS for the candidate and nothing
 * else; a registration's own compile function only saves asking about pairs it gives nothing for.
 */
import { candidatesOf } from './candidate_shape.ts'
import { companionValues } from './companions.ts'
import { isRecord } from './guards.ts'
import { isInheritedMember, withoutInherited } from './inherited.ts'
import type { OracleDesignSystem, Registration } from './installed.ts'
import type {
    ClassesAnswer,
    CrossRequest,
    RegistryAnswer,
    ThemeFact,
} from './protocol.ts'

/** The name under which a plugin or a config holds the value of its bare class. */
const BARE = 'DEFAULT'

/** Candidates are printed in batches, so one answer never holds every candidate's CSS. */
const BATCH = 4000

export class DesignSystemProbe {
    readonly #system: OracleDesignSystem
    readonly #prefix: string
    readonly #functional = new Map<string, readonly Registration[]>()

    constructor(system: OracleDesignSystem) {
        this.#system = system
        this.#prefix = system.theme.prefix ? `${system.theme.prefix}:` : ''
    }

    registry(): RegistryAnswer {
        const { utilities, variants, theme } = this.#system
        const facts = this.#theme()
        return {
            prefix: theme.prefix,
            statics: [...new Set(utilities.keys('static'))],
            functional: [...new Set(utilities.keys('functional'))].map(
                (root) => [root, utilities.get(root).length] as const
            ),
            variants: [...variants.keys()].map(
                (name) => [name, variants.kind(name)] as const
            ),
            theme: facts,
            companions: [
                ...companionValues({
                    keys: new Set(facts.map((fact) => fact.key)),
                    enumerated: (namespace) =>
                        theme.keysInNamespaces([namespace]),
                }),
            ],
        }
    }

    classes(
        names: readonly string[],
        crosses: readonly CrossRequest[]
    ): ClassesAnswer {
        const proposed = new Set(names)
        const inherited = new Set<string>()
        let pairs = 0
        for (const { roots, words, prefilter } of crosses) {
            // Asked first: what Tailwind compiled once, it remembers.
            for (const member of words.filter(isInheritedMember))
                for (const name of this.#named(roots, member))
                    inherited.add(name)
            const own = words.filter((word) => !isInheritedMember(word))
            for (const root of roots) {
                pairs += words.length
                for (const word of prefilter ? this.#compiling(root, own) : own)
                    proposed.add(`${root}-${word}`)
            }
        }
        const all = [...proposed]
        const printed = this.css(all.map((name) => this.#prefix + name))
        const found = all.filter((_, at) => printed[at] !== null)
        return { names: [...this.#notBare(found), ...inherited], pairs }
    }

    /** The classes of `roots` that Tailwind has for `member` itself, not for being a member of every object. */
    #named(roots: readonly string[], member: string): string[] {
        const names = roots.map((root) => `${root}-${member}`)
        const printed = withoutInherited(member, () =>
            this.css(names.map((name) => this.#prefix + name))
        )
        return names.filter((_, at) => printed[at] !== null)
    }

    /** `names` without those that only spell a bare class with the name its value is held under (`stripe-DEFAULT`). */
    #notBare(names: readonly string[]): string[] {
        const suffix = `-${BARE}`
        const spelled = names.filter((name) => name.endsWith(suffix))
        const css = this.css(
            spelled.flatMap((name) => [
                this.#prefix + name,
                this.#prefix + name.slice(0, -suffix.length),
            ])
        ).map((text) => text?.slice(text.indexOf('{')))
        const bare = new Set(
            spelled.filter((_, at) => css[2 * at] === css[2 * at + 1])
        )
        return names.filter((name) => !bare.has(name))
    }

    css(candidates: readonly string[]): readonly (string | null)[] {
        const out: (string | null)[] = []
        for (let at = 0; at < candidates.length; at += BATCH)
            for (const css of this.#system.candidatesToCss(
                candidates.slice(at, at + BATCH)
            ))
                out.push(css === '' ? null : css)
        return out
    }

    /** The functional registrations of each parsed root. */
    #registrations(root: string): readonly Registration[] {
        const known = this.#functional.get(root)
        if (known !== undefined) return known
        const registrations = this.#system.utilities
            .get(root)
            .filter((registration) => registration.kind === 'functional')
        this.#functional.set(root, registrations)
        return registrations
    }

    /** The words some registration compiles to something (or throws on: Tailwind is then asked). */
    #compiling(root: string, words: readonly string[]): string[] {
        const own = this.#registrations(root)
        const candidates = candidatesOf(this.#system, this.#prefix, root)
        return words.filter((value) =>
            candidates(value).some((candidate) => {
                if (
                    !isRecord(candidate) ||
                    candidate['kind'] !== 'functional' ||
                    typeof candidate['root'] !== 'string'
                )
                    return true
                const candidateRoot = candidate['root']
                const registrations =
                    candidateRoot === root
                        ? own
                        : this.#registrations(candidateRoot)
                if (candidateRoot !== root && registrations.length === 0)
                    return true
                return registrations.some(({ compileFn }) => {
                    try {
                        const nodes = compileFn(candidate)
                        return Array.isArray(nodes)
                            ? nodes.length > 0
                            : nodes !== undefined && nodes !== null
                    } catch {
                        return true
                    }
                })
            })
        )
    }

    /** The raw theme entries; Tailwind names them with the installation prefix in some releases. */
    #theme(): ThemeFact[] {
        const { theme } = this.#system
        const prefix = theme.prefix ? `--${theme.prefix}-` : null
        return [...theme.entries()].map(([key, entry]) => ({
            key:
                prefix !== null && key.startsWith(prefix)
                    ? `--${key.slice(prefix.length)}`
                    : key,
            value: String(entry.value),
            options: entry.options,
        }))
    }
}
