import { TxError } from '../diagnostics/diagnostic.ts'
import { RecordDecodeError, type Schema } from '../records/define_record.ts'
import {
    type PackageIndex,
    PackageIndexSchema,
    type PackageModuleReference,
    type PackageModuleShard,
    PackageModuleShardSchema,
    type PackageSidecarReference,
} from './package_abi.ts'
import { PackageFiles, packageIndexBody } from './package_files.ts'

// npm's name rule (lowercase, optional scope, at most 214 characters) and SemVer 2.0.0.
const PACKAGE_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/u
const SEMVER =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/u
const SIDECAR_ID = /^(?:metadata|(?:contracts|tokens|themes):[0-9a-f]{24})$/u

/** A relative, `/`-separated path with no empty, `.` or `..` segment: a module id or a file named by an index. */
export function isNormalizedRelativePath(value: string): boolean {
    if (value === '' || value.startsWith('/') || value.includes('\\'))
        return false
    return value
        .split('/')
        .every(
            (segment) => segment !== '' && segment !== '.' && segment !== '..'
        )
}

/** Whether a package name and version are an npm name and a SemVer version (TX1601 otherwise, at both ends). */
export function isPackageIdentity(name: string, version: string): boolean {
    return name.length <= 214 && PACKAGE_NAME.test(name) && SEMVER.test(version)
}

/**
 * Reads the files of a linked package from their text (architecture §13 steps 1, 2 and 7), failing closed:
 * text that is not JSON is TX1602 (the package is malformed); a wrong shape, an inconsistent reference, a digest that
 * does not match or a payload naming another package is TX1601. Containment and trust are the caller's (§10 steps 3–6).
 */
export class PackageReader {
    /** The index at `file`: its shape, identity, references and own digest. */
    index(text: string, file: string): PackageIndex {
        const raw = parse(text, file)
        const index = decode(PackageIndexSchema, raw, file)
        if (!isPackageIdentity(index.package, index.version))
            throw corrupt(
                file,
                `${JSON.stringify(index.package)}@${JSON.stringify(index.version)} is not an npm name and a SemVer version`
            )
        this.#references(index, file)
        const digest = PackageFiles.digest(
            packageIndexBody(raw as PackageIndex)
        )
        if (digest !== index.manifestDigest)
            throw corrupt(
                file,
                `its manifestDigest ${index.manifestDigest} does not match its content (${digest})`
            )
        return index
    }

    /** A module shard the index routes to: its digest, shape and identity. */
    moduleShard(
        text: string,
        file: string,
        index: PackageIndex,
        moduleId: string,
        reference: PackageModuleReference
    ): PackageModuleShard {
        const shard = this.#authenticated(
            PackageModuleShardSchema,
            text,
            file,
            reference.digest,
            index
        )
        if (shard.moduleId !== moduleId)
            throw corrupt(
                file,
                `it is the shard of ${shard.moduleId}, but the index routes ${moduleId} to it`
            )
        return shard
    }

    /** A sidecar the index lists, decoded by its kind's schema. */
    sidecar<T extends { readonly package: string; readonly version: string }>(
        text: string,
        file: string,
        index: PackageIndex,
        reference: PackageSidecarReference,
        schema: Schema<T>
    ): T {
        return this.#authenticated(schema, text, file, reference.digest, index)
    }

    #authenticated<
        T extends { readonly package: string; readonly version: string },
    >(
        schema: Schema<T>,
        text: string,
        file: string,
        digest: string,
        index: PackageIndex
    ): T {
        const raw = parse(text, file)
        const actual = PackageFiles.digest(raw)
        if (actual !== digest)
            throw corrupt(
                file,
                `its digest ${actual} is not the ${digest} the index authenticates`
            )
        const value = decode(schema, raw, file)
        if (value.package !== index.package || value.version !== index.version)
            throw corrupt(
                file,
                `it belongs to ${value.package}@${value.version}, not ${index.package}@${index.version}`
            )
        return value
    }

    #references(index: PackageIndex, file: string): void {
        const modules = new Set(Object.keys(index.modules))
        const sidecars = new Set(Object.keys(index.sidecars))
        for (const [id, sidecar] of Object.entries(index.sidecars)) {
            if (!SIDECAR_ID.test(id) || !id.startsWith(sidecar.kind))
                throw corrupt(
                    file,
                    `sidecar id ${id} does not name a ${sidecar.kind} sidecar`
                )
            if (!isNormalizedRelativePath(sidecar.file))
                throw corrupt(
                    file,
                    `sidecar ${id} names the file ${sidecar.file}`
                )
        }
        if (index.sidecars.metadata?.kind !== 'metadata')
            throw corrupt(file, 'it lists no metadata sidecar')
        for (const [id, module] of Object.entries(index.modules)) {
            if (!isNormalizedRelativePath(id))
                throw corrupt(
                    file,
                    `module id ${id} is not a project-relative path`
                )
            if (!isNormalizedRelativePath(module.file))
                throw corrupt(
                    file,
                    `module ${id} names the file ${module.file}`
                )
            for (const dependency of module.dependencies)
                if (!modules.has(dependency))
                    throw corrupt(
                        file,
                        `module ${id} depends on ${dependency}, which it does not list`
                    )
            for (const sidecar of module.sidecars)
                if (!sidecars.has(sidecar))
                    throw corrupt(
                        file,
                        `module ${id} names sidecar ${sidecar}, which it does not list`
                    )
        }
        for (const [name, entry] of Object.entries(index.exports))
            for (const module of entry.modules)
                if (!modules.has(module))
                    throw corrupt(
                        file,
                        `export ${name} names module ${module}, which it does not list`
                    )
    }
}

function parse(text: string, file: string): unknown {
    try {
        return JSON.parse(text)
    } catch (error) {
        throw new TxError(
            'TX1602',
            `${file} is not a package file: ${(error as Error).message}`,
            {
                suggestedResolution:
                    'Reinstall the package, or run tx package again for it.',
            }
        )
    }
}

function decode<T>(schema: Schema<T>, raw: unknown, file: string): T {
    try {
        return schema.parse(raw, '$')
    } catch (error) {
        if (error instanceof RecordDecodeError)
            throw corrupt(file, error.message)
        throw error
    }
}

function corrupt(file: string, problem: string): TxError {
    return new TxError(
        'TX1601',
        `the package file ${file} is invalid: ${problem}`,
        {
            suggestedResolution:
                'Reinstall the package; if it persists, the package was changed after tx package wrote it.',
        }
    )
}
