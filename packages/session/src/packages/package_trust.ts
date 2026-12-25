import {
    type PackageIndex,
    packageIndexBody,
    TxError,
    type TxPackageTrustPolicy,
    type TxTrustConfig,
    verifyPackageSignature,
} from '@tailwind-x/model'

/** The policy when `trust.packages` is not set (configuration "`trust`"): an allowlist, empty by default. */
export const DEFAULT_PACKAGE_TRUST: TxPackageTrustPolicy =
    'allow-listed-packages'

/**
 * The trust check of a linked package's index, before any shard or sidecar is read. Under
 * `allow-listed-packages` the package must be in `trust.packageAllowlist`; under `allow-signed-packages` its index must
 * carry an Ed25519 signature that a key of `trust.packageSigningKeys` verifies, a key whose `packages` (when given)
 * name it. `adapter-only` admits only classes Tailwind itself provides; that is checked against the entry's knowledge
 * (`requiresBuiltIn`). Every refusal is TX1606.
 */
export class PackageTrust {
    readonly policy: TxPackageTrustPolicy
    readonly #config: TxTrustConfig

    constructor(config: TxTrustConfig | undefined) {
        this.#config = config ?? {}
        this.policy = this.#config.packages ?? DEFAULT_PACKAGE_TRUST
    }

    /** Whether every class of a linked package must be one the installed Tailwind provides itself. */
    get requiresBuiltIn(): boolean {
        return this.policy === 'adapter-only'
    }

    check(index: PackageIndex, file: string): void {
        if (this.policy === 'allow-listed-packages') {
            if (!(this.#config.packageAllowlist ?? []).includes(index.package))
                throw refused(
                    index,
                    'is not in the trust allowlist',
                    `Add "${index.package}" to trust.packageAllowlist in tx.config.ts.`
                )
            return
        }
        if (this.policy === 'allow-signed-packages') this.#signed(index, file)
    }

    #signed(index: PackageIndex, file: string): void {
        const signature = index.signature
        if (signature === undefined)
            throw refused(
                index,
                `has an unsigned index (${file})`,
                'Install a signed release of the package.'
            )
        const key = this.#config.packageSigningKeys?.[signature.keyId]
        if (key === undefined)
            throw refused(
                index,
                `is signed with key ${signature.keyId}, which trust.packageSigningKeys does not list`,
                `Add the public key ${signature.keyId} to trust.packageSigningKeys.`
            )
        if (key.packages !== undefined && !key.packages.includes(index.package))
            throw refused(
                index,
                `is signed with key ${signature.keyId}, which may sign only ${key.packages.join(', ')}`,
                `Add "${index.package}" to the packages of key ${signature.keyId}.`
            )
        if (
            !verifyPackageSignature(
                packageIndexBody(index),
                index.manifestDigest,
                signature,
                key.publicKey
            )
        )
            throw refused(
                index,
                `has a signature that key ${signature.keyId} does not verify (${file})`,
                'Reinstall the package; if it persists, it was changed after it was signed.'
            )
    }
}

function refused(
    index: PackageIndex,
    problem: string,
    resolution: string
): TxError {
    return new TxError(
        'TX1606',
        `the linked package ${index.package}@${index.version} ${problem}`,
        {
            suggestedResolution: resolution,
        }
    )
}
