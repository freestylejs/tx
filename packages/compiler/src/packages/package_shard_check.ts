import {
    authoringKeyName,
    compareUtf8,
    type PackageModuleShard,
    type TxDiagnostic,
    underRoot,
} from '@tailwind-x/model'
import type { FactAnswer } from '../facts.ts'
import type { LinkedPackage } from './linked_package.ts'

/** What the entry's loaded state says about its classes. */
export interface EntryState {
    readonly prefix: string | null
    /** The utility names the project registers differently from Level 1 (`null`: not recorded). */
    readonly declared: readonly string[] | null
}

/**
 * The checks of the selected shards against the consumer's Tailwind (architecture §13
 * step 7): the package's prefix is the entry's (TX1602); each class is a utility here (TX1602) under the key it ships
 * with (TX1605); under `adapter-only` trust, none uses a utility the project declares itself (TX1606).
 */
export class PackageShardCheck {
    readonly #shards: ReadonlyMap<LinkedPackage, readonly PackageModuleShard[]>
    readonly #builtInOnly: boolean

    constructor(
        shards: ReadonlyMap<LinkedPackage, readonly PackageModuleShard[]>,
        requiresBuiltIn: boolean
    ) {
        this.#shards = shards
        this.#builtInOnly = requiresBuiltIn
    }

    check(
        facts: { fact(candidate: string): FactAnswer | undefined },
        state: EntryState
    ): TxDiagnostic[] {
        return [
            ...verify(this.#shards, facts, state.prefix),
            ...(this.#builtInOnly
                ? builtInOnly(this.#shards, facts, state)
                : []),
        ]
    }
}

function verify(
    shards: ReadonlyMap<LinkedPackage, readonly PackageModuleShard[]>,
    facts: { fact(candidate: string): FactAnswer | undefined },
    prefix: string | null
): TxDiagnostic[] {
    const diagnostics: TxDiagnostic[] = []
    for (const [linked, list] of shards) {
        const where = `${linked.name}@${linked.version}`
        if (list.length > 0 && linked.metadata.tailwindPrefix !== prefix) {
            diagnostics.push({
                code: 'TX1602',
                message: `${where} was built with the Tailwind prefix ${show(linked.metadata.tailwindPrefix)}; this entry's is ${show(prefix)}, so its classes would not match.`,
                suggestedResolution:
                    'Use the same prefix() in both, or install a release built with yours.',
            })
            continue
        }
        for (const shard of list) {
            for (const candidate of shard.module.candidates) {
                const answer = facts.fact(candidate)
                if (answer?.ok === true) continue
                diagnostics.push({
                    code: 'TX1602',
                    message: `"${candidate}" of ${where} (${shard.moduleId}) is not a utility of your Tailwind${answer && !answer.ok ? `: ${answer.reason}` : ''}`,
                    candidate,
                    suggestedResolution:
                        'Define what the package needs (@theme, @utility, @custom-variant or @plugin) in your CSS entry, or install a release built for your Tailwind.',
                })
            }
            for (const [key, candidate] of shard.module.assignments) {
                const answer = facts.fact(candidate)
                if (answer?.ok !== true) continue
                const own = authoringKeyName(answer.used.fact.key)
                if (own === key) continue
                diagnostics.push({
                    code: 'TX1605',
                    message: `"${candidate}" of ${where} (${shard.moduleId}) is merged under ${key}, but your Tailwind gives it the key ${own} (the package was built with Tailwind ${linked.metadata.tailwindVersion}): your styles would not replace it.`,
                    candidate,
                    key,
                    suggestedResolution: `Install a release of ${linked.name} built with your Tailwind version.`,
                })
            }
        }
    }
    return diagnostics
}

/**
 * `adapter-only`: a package may use only what Tailwind itself provides. A shard class whose utility the
 * project registers itself (`@utility`, a plugin, a config) is TX1606; theme values stay the consumer's to choose.
 */
function builtInOnly(
    shards: ReadonlyMap<LinkedPackage, readonly PackageModuleShard[]>,
    facts: { fact(candidate: string): FactAnswer | undefined },
    state: EntryState
): TxDiagnostic[] {
    const diagnostics: TxDiagnostic[] = []
    const declared = new Set(state.declared ?? [])
    for (const [linked, list] of shards) {
        const where = `${linked.name}@${linked.version}`
        const classes = new Set(
            list.flatMap((shard) => shard.module.candidates)
        )
        if (classes.size > 0 && state.declared === null) {
            diagnostics.push({
                code: 'TX1606',
                message: `${where} cannot be checked under trust.packages "adapter-only": this Tailwind does not record which utilities the project declares.`,
                suggestedResolution:
                    'Use the allow-listed-packages or allow-signed-packages trust policy.',
            })
            continue
        }
        for (const candidate of [...classes].sort(compareUtf8)) {
            const answer = facts.fact(candidate)
            if (answer?.ok !== true) continue
            if (!underRoot(answer.used.base, state.prefix, declared)) continue
            diagnostics.push({
                code: 'TX1606',
                message: `"${candidate}" of ${where} uses a utility your project declares, and trust.packages is "adapter-only": a package may use only Tailwind's own utilities.`,
                candidate,
                suggestedResolution: `Install a release of ${linked.name} that uses no project utility, or trust it with packageAllowlist.`,
            })
        }
    }
    return diagnostics
}

const show = (prefix: string | null): string =>
    prefix === null ? 'none' : `"${prefix}"`
