/**
 * What `tx doctor` reports of a project root, answered in the user-code host: the root's Tailwind and
 * Oxide resolved and loaded exactly as a build loads them (the same functions, the same failures), and where each asked
 * package resolves from the root. The host never sees `NODE_PATH`, so doctor and every host agree on what they find.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
    HostResults,
    InstalledPackage,
    ProvidedPackage,
} from '@tailwind-x/model'
import type { Oxide } from './oxide.ts'
import { type ReadRecorder, resolveFrom } from './recorder.ts'
import { findPackageDir, HostFailureError, importTailwind } from './state.ts'

const OXIDE = '@tailwindcss/oxide'

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** A failure as a build would report it: a host failure keeps its reason, anything else is `internal`. */
function failed(error: unknown): ProvidedPackage {
    return {
        status: 'failed',
        failure:
            error instanceof HostFailureError
                ? { reason: error.reason, message: error.message }
                : { reason: 'internal', message: messageOf(error) },
    }
}

export class ProjectEnvironment {
    readonly #recorder: ReadRecorder
    readonly #oxideOf: (root: string) => Promise<Oxide>

    /** `oxideOf` is the host's own Oxide loader, so doctor loads Oxide as `scan` and `files` do. */
    constructor(
        recorder: ReadRecorder,
        oxideOf: (root: string) => Promise<Oxide>
    ) {
        this.#recorder = recorder
        this.#oxideOf = oxideOf
    }

    async of(
        root: string,
        packages: readonly string[]
    ): Promise<HostResults['environment']> {
        return {
            tailwind: await this.#tailwind(root),
            oxide: await this.#oxide(root),
            packages: Object.fromEntries(
                packages.map((name) => [name, this.#installed(root, name)])
            ),
        }
    }

    async #tailwind(root: string): Promise<ProvidedPackage> {
        try {
            const { packageDir, version } = await importTailwind(
                root,
                this.#recorder
            )
            return { status: 'found', version, path: packageDir }
        } catch (error) {
            return failed(error)
        }
    }

    async #oxide(root: string): Promise<ProvidedPackage> {
        try {
            await this.#oxideOf(root)
            const dir = findPackageDir(
                fileURLToPath(resolveFrom(OXIDE, root)),
                OXIDE,
                this.#recorder,
                'oxide-unavailable'
            )
            const manifest = JSON.parse(
                this.#recorder.readRecorded(
                    'manifest',
                    path.join(dir, 'package.json')
                )
            ) as { version?: unknown }
            if (typeof manifest.version !== 'string')
                throw new HostFailureError(
                    'oxide-unavailable',
                    `${dir}/package.json has no version`
                )
            return { status: 'found', version: manifest.version, path: dir }
        } catch (error) {
            return failed(error)
        }
    }

    /**
     * Where `name` resolves from `root` and its version, `null` when it does not resolve. Its `package.json` is asked
     * first; a package whose `exports` hide it is found from its main module upwards. Host packages are not build
     * inputs, so these reads stay out of the read set.
     */
    #installed(root: string, name: string): InstalledPackage | null {
        try {
            const dir = this.#directoryOf(root, name)
            const manifest = JSON.parse(
                this.#recorder.readUnrecorded(path.join(dir, 'package.json'))
            ) as { name?: unknown; version?: unknown }
            return manifest.name === name &&
                typeof manifest.version === 'string'
                ? { version: manifest.version, path: dir }
                : null
        } catch {
            return null
        }
    }

    #directoryOf(root: string, name: string): string {
        try {
            return path.dirname(
                fs.realpathSync(
                    fileURLToPath(resolveFrom(`${name}/package.json`, root))
                )
            )
        } catch {
            return this.#ascend(fileURLToPath(resolveFrom(name, root)), name)
        }
    }

    /** The nearest directory above `file` whose `package.json` is named `name`. */
    #ascend(file: string, name: string): string {
        for (
            let dir = path.dirname(fs.realpathSync(file));
            ;
            dir = path.dirname(dir)
        ) {
            const manifest = path.join(dir, 'package.json')
            if (fs.existsSync(manifest)) {
                const parsed = JSON.parse(
                    this.#recorder.readUnrecorded(manifest)
                ) as { name?: unknown }
                if (parsed.name === name) return dir
            }
            if (path.dirname(dir) === dir)
                throw new Error(`no ${name} package.json above ${file}`)
        }
    }
}
