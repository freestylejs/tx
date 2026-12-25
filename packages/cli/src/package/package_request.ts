import { type TxPackageConfig, TxError } from '@tailwind-x/model'

/** The two package targets: a linked package for TX apps, precompiled CSS and JS for apps without TX. */
export type PackageTargetName = 'linked' | 'precompiled'

/** The targets in the order a run packages them. */
const TARGETS: readonly PackageTargetName[] = ['linked', 'precompiled']

/** One configured target: its name, its out-dir as written, and the config key that names it. */
export interface TargetRequest {
    readonly name: PackageTargetName
    readonly outDir: string
    /** `package.linked` or `package.precompiled`: what a refusal of the out-dir names. */
    readonly key: string
}

/** What `tx package` was asked for: the configured targets, entries deduplicated in order, the identity flags. */
export interface PackageRequest {
    readonly targets: readonly TargetRequest[]
    readonly entries: readonly string[]
    readonly name?: string
    readonly version?: string
}

/** The raw `tx package` options as commander parsed them. */
export interface PackageFlags {
    readonly entry: readonly string[]
    readonly name?: string
    readonly version?: string
}

/**
 * The request of a run (configuration reference "`package`"): the targets `package` in the config names, linked then
 * precompiled. A config that names none is TX0001 naming the field: `tx package` takes no target flags.
 */
export function packageRequestOf(
    flags: PackageFlags,
    config: TxPackageConfig | undefined
): PackageRequest {
    const targets = TARGETS.flatMap((name) => {
        const outDir = config?.[name]
        return outDir === undefined
            ? []
            : [{ name, outDir, key: `package.${name}` }]
    })
    if (targets.length === 0)
        throw new TxError(
            'TX0001',
            'tx package needs package.linked or package.precompiled in the config: it names no target to write',
            {
                details: { key: 'package' },
                suggestedResolution:
                    "Add package: { linked: 'dist/tx' } (a TX package for TX apps), package: { precompiled: 'dist/precompiled' } (CSS and JavaScript for apps without TX), or both, to tx.config.ts.",
            }
        )
    return {
        targets,
        entries: [...new Set(flags.entry)],
        ...(flags.name === undefined ? {} : { name: flags.name }),
        ...(flags.version === undefined ? {} : { version: flags.version }),
    }
}
