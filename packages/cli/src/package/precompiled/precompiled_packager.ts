import path from 'node:path'
import { hashObject, stableJson, type TxDiagnostic } from '@tailwind-x/model'
import type { PackageIdentity } from '@tailwind-x/session'
import type { PackageManifest } from '../package_identity.ts'
import type { PackagedEntry, TargetResult } from '../package_target.ts'
import type {
    EntryRoute,
    PrecompiledEntryInput,
    PrecompiledEntryWriter,
} from './precompiled_entry.ts'

/** The build routes of a precompiled package, beside its sources. */
export const BUILD_FILE = 'tx-build.json'

/** Where an entry's precompiled files go, relative to the out-dir: the owned subtree `.tx-source/<entry>/`. */
export const entryDirectoryOf = (entryId: string): string =>
    `.tx-source/${entryId}`

const RUNTIME = /^@tailwind-x\/runtime(?:\/|$)/u

/**
 * A precompiled package: each entry's files under its owned `.tx-source/<entry>/`, and
 * `tx-build.json` routing every entry's files with their digests. TX1906 when the emitted JavaScript imports
 * `@tailwind-x/runtime` and package.json declares it neither as a dependency nor as a peer dependency.
 */
export class PrecompiledPackager {
    readonly #writer: PrecompiledEntryWriter

    constructor(writer: PrecompiledEntryWriter) {
        this.#writer = writer
    }

    /** `outDir`: the out-dir relative to the project root, `/`-separated (for the pretty report). */
    async package(
        entries: readonly PrecompiledEntryInput[],
        identity: PackageIdentity,
        manifest: PackageManifest,
        outDir: string
    ): Promise<TargetResult> {
        const files = new Map<string, string>()
        const routes: (EntryRoute & { readonly directory: string })[] = []
        const packaged: PackagedEntry[] = []
        const diagnostics: TxDiagnostic[] = []
        let runtime = false
        for (const input of entries) {
            const directory = entryDirectoryOf(input.entryId)
            const entry = await this.#writer.write(input)
            for (const [file, text] of entry.files)
                files.set(`${directory}/${file}`, text)
            diagnostics.push(...entry.diagnostics)
            runtime ||= [...entry.packages].some((name) => RUNTIME.test(name))
            const route = { directory, ...entry.route }
            routes.push(route)
            packaged.push({
                entry: input.entryId,
                digest: hashObject(route),
                path: path.posix.join(outDir, directory),
            })
        }
        if (
            runtime &&
            manifest.dependencies['@tailwind-x/runtime'] === undefined &&
            manifest.peerDependencies['@tailwind-x/runtime'] === undefined
        )
            diagnostics.push({
                code: 'TX1906',
                message:
                    'the packaged modules import @tailwind-x/runtime, but package.json declares it neither in dependencies nor in peerDependencies',
                suggestedResolution:
                    'Add "@tailwind-x/runtime" to dependencies or peerDependencies in package.json, then run tx package again.',
            })
        files.set(
            BUILD_FILE,
            `${stableJson(
                {
                    format: 1,
                    txAbi: 1,
                    target: 'precompiled',
                    package: { name: identity.name, version: identity.version },
                    entries: routes,
                },
                2
            )}\n`
        )
        return {
            files,
            owned: entries.map((input) => entryDirectoryOf(input.entryId)),
            packaged,
            diagnostics,
        }
    }
}
