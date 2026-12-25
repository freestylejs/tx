import {
    field,
    type Infer,
    RecordDecodeError,
    type Schema,
} from '../records/define_record.ts'

/**
 * The package ABI, format 1 (architecture §13): the files `tx package` (its linked target)
 * writes and a consumer reads. The index routes and authenticates; module shards and sidecars carry the payload. Every
 * file is canonical JSON, and every digest is over the parsed value's canonical compact form (`package_files.ts`).
 */

export const PACKAGE_FORMAT = 1
export const PACKAGE_TX_ABI = 1

/** `'*'` (every name) or the names imported from another package. */
const IMPORTED_NAMES: Schema<'*' | readonly string[]> = {
    expected: '"*" or an array of a string',
    parse(value, path) {
        if (value === '*') return '*'
        if (
            Array.isArray(value) &&
            value.every((item) => typeof item === 'string')
        )
            return value as readonly string[]
        throw new RecordDecodeError(path, this.expected, value)
    },
}

/** The identity every package file repeats: format, ABI, package name and version. */
export const PACKAGE_IDENTITY_FIELDS = {
    format: field.oneOf(PACKAGE_FORMAT),
    txAbi: field.oneOf(PACKAGE_TX_ABI),
    package: field.string(),
    version: field.string(),
}

export const PackageSidecarKindSchema = field.oneOf(
    'metadata',
    'contracts',
    'tokens',
    'themes'
)
export type PackageSidecarKind = Infer<typeof PackageSidecarKindSchema>

/** A module's shard: its file (relative to the index), digest, the modules loaded with it, and its sidecars. */
export const PackageModuleReferenceSchema = field.object({
    file: field.string(),
    digest: field.string(),
    dependencies: field.array(field.string()),
    sidecars: field.array(field.string()),
})
export type PackageModuleReference = Infer<typeof PackageModuleReferenceSchema>

export const PackageSidecarReferenceSchema = field.object({
    kind: PackageSidecarKindSchema,
    file: field.string(),
    digest: field.string(),
})
export type PackageSidecarReference = Infer<
    typeof PackageSidecarReferenceSchema
>

/** What one exported name needs (library reference G): the modules serving it, and other packages its closure imports. */
export const PackageExportSchema = field.object({
    modules: field.array(field.string()),
    imports: field.dictionary(IMPORTED_NAMES),
})
export type PackageExport = Infer<typeof PackageExportSchema>

export const PackageSignatureSchema = field.object({
    algorithm: field.oneOf('ed25519'),
    keyId: field.string(),
    value: field.string(),
})
export type PackageSignature = Infer<typeof PackageSignatureSchema>

/** The routing index, `<entry>.txm`. */
export const PackageIndexSchema = field.object({
    ...PACKAGE_IDENTITY_FIELDS,
    producerEntryKind: field.oneOf('logical'),
    modules: field.dictionary(PackageModuleReferenceSchema),
    sidecars: field.dictionary(PackageSidecarReferenceSchema),
    exports: field.dictionary(PackageExportSchema),
    imports: field.dictionary(IMPORTED_NAMES),
    manifestDigest: field.string(),
    signature: field.optional(PackageSignatureSchema),
})
export type PackageIndex = Infer<typeof PackageIndexSchema>

/** The index without its digest and signature: what `manifestDigest` covers. */
export type PackageIndexBody = Omit<
    PackageIndex,
    'manifestDigest' | 'signature'
>

/**
 * One module's payload: every class its emitted code applies (sorted, with the producer's prefix), and its
 * residual assignments as `[key, classes]`, the keys baked into the precompiled JavaScript.
 */
export const PackageModuleShardSchema = field.object({
    ...PACKAGE_IDENTITY_FIELDS,
    moduleId: field.string(),
    module: field.object({
        candidates: field.array(field.string()),
        assignments: field.array(field.tuple(field.string(), field.string())),
    }),
})
export type PackageModuleShard = Infer<typeof PackageModuleShardSchema>

/** The metadata sidecar: the producer's Tailwind prefix (the consumer's must equal it) and version (for messages). */
export const PackageMetadataSchema = field.object({
    ...PACKAGE_IDENTITY_FIELDS,
    tailwindPrefix: field.nullable(field.string()),
    tailwindVersion: field.string(),
})
export type PackageMetadata = Infer<typeof PackageMetadataSchema>

/** A Style Contract a module exports (`tx.defineStyleContract(name, { keys })`), by package-relative origin. */
export const PackageStyleContractSchema = field.object({
    module: field.string(),
    exportName: field.string(),
    name: field.string(),
    keys: field.array(field.string()),
})
export type PackageStyleContract = Infer<typeof PackageStyleContractSchema>

/** `contracts-<h24>.txm`: one module's Style Contracts. */
export const PackageContractsSchema = field.object({
    ...PACKAGE_IDENTITY_FIELDS,
    contracts: field.array(PackageStyleContractSchema),
})
export type PackageContracts = Infer<typeof PackageContractsSchema>
