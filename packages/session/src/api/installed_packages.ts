import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'

/** A package's manifest, as far as it says where an import of the package leads: what a bundler reads of it. */
interface PackageManifest {
    /** `exports`: a target, a list, conditions or subpaths, as the manifest writes them. */
    readonly exports: unknown
    /** `main`, `module`, `style` and a `browser` text: the files of the package's own name. */
    readonly fields: readonly string[]
    /** The files a `browser` table maps to. */
    readonly browser: readonly string[]
}

/**
 * The packages installed for the project's modules: whether an import names one, and every file the package's manifest
 * can lead it to. A bundler picks among them by its conditions (`browser`, `style`, `import`, `default`), which TX does not
 * read, so an import of a package claims each of them.
 */
export class InstalledPackages {
    readonly #directories = new Map<string, string | null>()
    readonly #manifests = new Map<string, PackageManifest | null>()

    /**
     * Whether `specifier` names a package installed from a registry: found in a `node_modules` above `from`, and really
     * there, not linked from the workspace. A workspace package's name is what a bundler's alias often points at its
     * source, so its file is the bundler's to decide.
     */
    installed(from: string, specifier: string): boolean {
        const directory = this.#directory(from, specifier)
        return (
            directory !== null &&
            realDirectory(directory)
                .split(path.sep)
                .some((part) => part.toLowerCase() === 'node_modules')
        )
    }

    /**
     * Every file the manifest of the package `specifier` names can lead it to, absolute, in the package's real directory:
     * the targets of `exports` for its subpath under every condition, and for the package's own name `main`, `module`,
     * `style` and `browser`, those that are there. None when it names no installed package.
     */
    targets(from: string, specifier: string): string[] {
        const directory = this.#directory(from, specifier)
        if (directory === null) return []
        const manifest = this.#manifest(directory)
        if (manifest === null) return []
        const subpath = subpathOf(specifier)
        const found = [
            ...exportTargets(manifest.exports, subpath),
            ...manifest.browser,
            ...(subpath === '.' ? manifest.fields : []),
        ]
        const real = realDirectory(directory)
        return [...new Set(found)]
            .map((file) => path.resolve(real, file))
            .filter((file) => existsSync(file))
    }

    #directory(from: string, specifier: string): string | null {
        const name = nameOf(specifier)
        if (name === null) return null
        for (
            let directory = path.dirname(from);
            ;
            directory = path.dirname(directory)
        ) {
            const key = `${directory}\0${name}`
            let found = this.#directories.get(key)
            if (found === undefined) {
                const candidate = path.join(directory, 'node_modules', name)
                found = existsSync(candidate) ? candidate : null
                this.#directories.set(key, found)
            }
            if (found !== null) return found
            if (path.dirname(directory) === directory) return null
        }
    }

    #manifest(directory: string): PackageManifest | null {
        let manifest = this.#manifests.get(directory)
        if (manifest === undefined) {
            manifest = readManifest(path.join(directory, 'package.json'))
            this.#manifests.set(directory, manifest)
        }
        return manifest
    }
}

/** The package name `specifier` begins with (`@scope/name`, `name`); `null` when it begins with none. */
function nameOf(specifier: string): string | null {
    const parts = specifier.split('/')
    const name = specifier.startsWith('@')
        ? parts.slice(0, 2).join('/')
        : parts[0]
    return name === undefined ||
        name === '' ||
        name.startsWith('.') ||
        (specifier.startsWith('@') && parts.length < 2)
        ? null
        : name
}

/** The subpath of the package `specifier` asks for, as `exports` writes it: `.` or `./rest`. */
function subpathOf(specifier: string): string {
    const name = nameOf(specifier) ?? ''
    const rest = specifier.slice(name.length).replace(/[?#][\s\S]*$/u, '')
    return rest === '' ? '.' : `.${rest}`
}

function readManifest(file: string): PackageManifest | null {
    let parsed: unknown
    try {
        parsed = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
        return null
    }
    if (!isRecord(parsed)) return null
    const { browser } = parsed
    return {
        exports: parsed.exports,
        fields: texts(parsed.main, parsed.module, parsed.style, browser),
        browser: isRecord(browser) ? texts(...Object.values(browser)) : [],
    }
}

function texts(...values: unknown[]): string[] {
    return values.filter((value): value is string => typeof value === 'string')
}

/** The targets `exports` gives `subpath` under every condition, `*` filled in. */
function exportTargets(exports: unknown, subpath: string): string[] {
    const table: Readonly<Record<string, unknown>> =
        isRecord(exports) &&
        Object.keys(exports).some((key) => key.startsWith('.'))
            ? exports
            : { '.': exports }
    const exact = table[subpath]
    if (exact !== undefined) return leaves(exact, null)
    const found: string[] = []
    for (const [key, value] of Object.entries(table)) {
        const [prefix, suffix, ...more] = key.split('*')
        if (prefix === undefined || suffix === undefined || more.length > 0)
            continue
        if (
            subpath.length >= prefix.length + suffix.length &&
            subpath.startsWith(prefix) &&
            subpath.endsWith(suffix)
        )
            found.push(
                ...leaves(
                    value,
                    subpath.slice(prefix.length, subpath.length - suffix.length)
                )
            )
    }
    return found
}

/** Every file a target names, through lists and conditions; `star` fills a pattern's `*`. */
function leaves(target: unknown, star: string | null): string[] {
    if (typeof target === 'string')
        return [star === null ? target : target.replaceAll('*', star)]
    if (Array.isArray(target))
        return target.flatMap((item: unknown) => leaves(item, star))
    if (isRecord(target))
        return Object.values(target).flatMap((item) => leaves(item, star))
    return []
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function realDirectory(directory: string): string {
    try {
        return realpathSync(directory)
    } catch {
        return directory
    }
}
