import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { TxError } from '../diagnostics/diagnostic.ts'
import { hashObject, sha256, stableJson } from '../hash.ts'
import type {
    PackageIndex,
    PackageIndexBody,
    PackageSidecarKind,
    PackageSignature,
} from './package_abi.ts'

/** The first 24 hex digits of a text's SHA-256: a logical id's stem, stable for its project-relative module. */
function h24(text: string): string {
    return sha256(text).slice('sha256:'.length, 'sha256:'.length + 24)
}

/**
 * Where each file of a linked package lives, its canonical bytes, and its digest. Payload paths include the
 * full content digest; an index still names logical module and sidecar ids. No name depends on an absolute root (I11).
 */
export const PackageFiles = {
    index: (entryId: string): string => `${entryId}.txm`,

    moduleShard: (entryId: string, moduleId: string, digest: string): string =>
        `${entryId}.modules/${h24(moduleId)}-${digest.slice('sha256:'.length)}.txm`,

    /** `metadata`, or `<kind>:<h24 of the declaring module>`. */
    sidecarId: (
        kind: Exclude<PackageSidecarKind, 'metadata'>,
        moduleId: string
    ): string => `${kind}:${h24(moduleId)}`,

    sidecar: (entryId: string, id: string, digest: string): string =>
        `${entryId}.sidecars/${id.replace(':', '-')}-${digest.slice('sha256:'.length)}.txm`,

    /** The file text: canonical JSON (keys in UTF-8 order), indented by 2, with a final newline. */
    text: (value: unknown): string => `${stableJson(value, 2)}\n`,

    /** The digest of a parsed file value: SHA-256 of its canonical compact JSON. */
    digest: (value: unknown): string => hashObject(value),
} as const

/** The index without the fields its digest and signature are about. */
export function packageIndexBody(index: PackageIndex): PackageIndexBody {
    const { manifestDigest: _digest, signature: _signature, ...body } = index
    return body
}

/** The bytes an index signature covers: the body with its digest, canonical and compact. */
export function packageSignaturePayload(
    body: PackageIndexBody,
    manifestDigest: string
): string {
    return stableJson({ ...body, manifestDigest })
}

/**
 * Signs a package index with an Ed25519 private key (`packagesPolicy.signing`). A key of another type is TX1606:
 * ed25519 is the only algorithm.
 */
export class PackageSigner {
    readonly #keyId: string
    readonly #key: ReturnType<typeof createPrivateKey>

    constructor(keyId: string, privateKeyPem: string) {
        this.#keyId = keyId
        try {
            this.#key = createPrivateKey(privateKeyPem)
        } catch (error) {
            throw new TxError(
                'TX1606',
                `the signing key ${keyId} is not a readable private key: ${(error as Error).message}`
            )
        }
        if (this.#key.asymmetricKeyType !== 'ed25519')
            throw new TxError(
                'TX1606',
                `the signing key ${keyId} is ${this.#key.asymmetricKeyType ?? 'not asymmetric'}, not ed25519`,
                {
                    suggestedResolution:
                        'Generate an Ed25519 key, for example: openssl genpkey -algorithm ed25519 -out release.pem',
                }
            )
    }

    sign(body: PackageIndexBody, manifestDigest: string): PackageSignature {
        const payload = Buffer.from(
            packageSignaturePayload(body, manifestDigest),
            'utf8'
        )
        return {
            algorithm: 'ed25519',
            keyId: this.#keyId,
            value: sign(null, payload, this.#key).toString('base64'),
        }
    }
}

/** Whether `signature` is a valid Ed25519 signature of the index under the PEM public key. */
export function verifyPackageSignature(
    body: PackageIndexBody,
    manifestDigest: string,
    signature: PackageSignature,
    publicKeyPem: string
): boolean {
    try {
        const key = createPublicKey(publicKeyPem)
        if (key.asymmetricKeyType !== 'ed25519') return false
        const value = Buffer.from(signature.value, 'base64')
        if (value.toString('base64') !== signature.value) return false
        return verify(
            null,
            Buffer.from(packageSignaturePayload(body, manifestDigest), 'utf8'),
            key,
            value
        )
    } catch {
        return false
    }
}
