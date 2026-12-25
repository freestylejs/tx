/**
 * Read-set recording inside the user-code host (architecture §6): every module Node loads (through `module.registerHooks`)
 * with the package scopes that decide its format, every package manifest a bare or `#` import resolves through, which
 * file a relative or absolute import chose (`binding.ts`), every file read, directory listed or path probed through
 * `node:fs` (`fs_reads.ts`), and every environment variable read.
 * Recording starts after the host's own modules are loaded, so the set holds only what Tailwind, plugins and configs
 * executed or read.
 */
import fs from 'node:fs'
import { findPackageJSON, registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { sha256 } from '@tailwind-x/model'
import { digestRecord } from '../evidence/digest.ts'
import { FileFacts } from '../host/file_facts.ts'
import type { ReadEntry, ReadKind, ReadSet } from '@tailwind-x/model'
import { bindingOf } from './binding.ts'
import { installEnvReads } from './env_reads.ts'
import { installFsReads } from './fs_reads.ts'
import { ImportReads } from './import_reads.ts'
import { SelectedFiles } from './selected_file.ts'

/** A dynamic-import specifier that resolves `specifier` as if `parent` imported it (see `resolveFrom`). */
const FROM_PREFIX = 'tx-from:'

interface Recorded {
    readonly kind: ReadKind
    /**
     * The absolute path as it was looked up (through symlinks, so a retargeted `node_modules` link changes what the
     * entry reads), or the variable name for `env`.
     */
    readonly key: string
    /** The real path, which decides the entry's scope and what it selected; the key for `env`. */
    readonly real: string
    readonly digest: string | null
}

type ReadFileSync = typeof fs.readFileSync

/** Extensions whose module format Node takes from the package scope's `type`. */
const SCOPED_FORMATS = new Set(['.js', '.ts', ''])

/**
 * The path a relative or absolute `specifier` names from `parentURL`, outside any package (a `node_modules` path is a
 * package's own, changed by an install); `null` for a bare or `#` import.
 */
function namedOf(
    specifier: string,
    parentURL: string | undefined
): string | null {
    if (
        parentURL === undefined ||
        isBare(specifier) ||
        specifier.startsWith('#')
    )
        return null
    try {
        const named = fileURLToPath(new URL(specifier, parentURL))
        return named.split(path.sep).includes('node_modules') ? null : named
    } catch {
        return null
    }
}

const isBare = (specifier: string): boolean =>
    !specifier.startsWith('.') &&
    !specifier.startsWith('/') &&
    !specifier.startsWith('#') &&
    !/^[a-z][a-z0-9+.-]*:/iu.test(specifier)

function pathOf(file: unknown): string | null {
    if (typeof file === 'string') return path.resolve(file)
    if (file instanceof URL)
        return file.protocol === 'file:' ? fileURLToPath(file) : null
    if (Buffer.isBuffer(file)) return path.resolve(file.toString())
    return null
}

export class ReadRecorder {
    readonly #entries = new Map<string, Recorded>()
    /**
     * The keys the loaded state's work touched since `beginState`: its own reads, whatever this process read before.
     * A module Node has cached is touched with everything its first import recorded and everything its code read while
     * a request ran (`importing`, `#note`).
     */
    #state = new Set<string>()
    /** Reads of the state that are not the file's own bytes (a proposal's overlay): never the process's. */
    #stateOnly = new Map<string, Recorded>()
    /** Each module file's imports, and the manifests that decided them, as keys. */
    readonly #deps = new Map<string, Set<string>>()
    /**
     * Each imported unit (a module file, or a named load): the keys its first import recorded, and for a module file
     * the keys its code read while a request ran.
     */
    readonly #attributed = new Map<string, Set<string>>()
    readonly #imports = new ImportReads()
    /** The imports in progress: every key recorded meanwhile is theirs. */
    readonly #windows: Set<string>[] = []
    /** The host's own source or dist directory: never recorded. */
    readonly #ownDir: string
    readonly #readFileSync: ReadFileSync
    /** Facts taken with the `node:fs` functions as they were before `install`. */
    readonly #facts = new FileFacts()
    /** Directories whose package scope is recorded. */
    readonly #scopes = new Set<string>()
    #recording = false
    /** Inside Node's own module loading, whose source reads go through `node:fs` too: those are modules, not files. */
    #loading = 0
    /**
     * Inside the recorder's own reads: Node's `readFileSync` opens through the exported `fs.openSync`, so a digest
     * the recorder takes would otherwise record itself as a file read.
     */
    #own = 0

    constructor(ownDir: string) {
        this.#ownDir = ownDir + path.sep
        this.#readFileSync = fs.readFileSync
    }

    /** Installs the module hooks, the `node:fs` read wrappers and the environment proxy. Call once, at host start. */
    install(): void {
        registerHooks({
            resolve: (specifier, context, nextResolve) => {
                if (specifier.startsWith(FROM_PREFIX)) {
                    const { target, parent } = JSON.parse(
                        decodeURIComponent(specifier.slice(FROM_PREFIX.length))
                    ) as { target: string; parent: string }
                    const result = nextResolve(target, {
                        ...context,
                        parentURL: parent,
                    })
                    this.#recordResolution(target, parent, result.url)
                    return result
                }
                const result = nextResolve(specifier, context)
                this.#recordResolution(specifier, context.parentURL, result.url)
                return result
            },
            load: (url, context, nextLoad) => {
                this.#loading += 1
                let result: ReturnType<typeof nextLoad>
                try {
                    result = nextLoad(url, context)
                } finally {
                    this.#loading -= 1
                }
                if (this.#recording && url.startsWith('file:'))
                    this.#recordModule(url, result.source)
                return result
            },
        })
        this.#wrapFs()
        this.#wrapEnv()
    }

    /** From now on, loads and reads are recorded. */
    start(): void {
        this.#recording = true
    }

    /**
     * Records bytes given for a file in place of its own (a proposal's overlay, a CSS override) as the state's read of
     * the file. The process never read the file, so its edits do not respawn the host.
     */
    recordText(kind: ReadKind, file: string, text: string): string {
        const key = `${kind}\0${file}`
        this.#stateOnly.set(key, {
            kind,
            key: file,
            real: file,
            digest: sha256(text),
        })
        this.#state.add(key)
        return text
    }

    /** A state starts loading: from now on, its read set is what it touches. */
    beginState(): void {
        this.#state = new Set()
        this.#stateOnly = new Map()
    }

    /**
     * Runs an import of `unit` (a module file, or a named load such as Oxide's) and touches it for the loaded state. The
     * first import records what it reads as the unit's; a later one, answered from Node's cache, reads nothing, so the
     * unit's recorded reads and the closure of its imports are touched instead.
     */
    async importing<T>(unit: string, load: () => Promise<T>): Promise<T> {
        let result: T
        if (path.isAbsolute(unit)) result = await this.#imports.run(unit, load)
        else if (this.#attributed.has(unit)) result = await load()
        else {
            const window = new Set<string>()
            this.#windows.push(window)
            try {
                result = await load()
            } finally {
                this.#windows.splice(this.#windows.indexOf(window), 1)
            }
            this.#attributed.set(unit, window)
        }
        this.#touch(unit)
        return result
    }

    /** The loaded state's read set (`beginState`), scoped and written as `readSet` writes the process's. */
    stateReadSet(root: string | null, tailwindDir: string | null): ReadSet {
        const entries = [...this.#state].flatMap((key) => {
            const entry = this.#stateOnly.get(key) ?? this.#entries.get(key)
            return entry === undefined ? [] : [entry]
        })
        return readSetOf(entries, root, tailwindDir)
    }

    /** Touches a unit for the state: its recorded reads, and for a module its imports' closure and package scope. */
    #touch(unit: string): void {
        const pending = [unit]
        const seen = new Set<string>()
        while (pending.length > 0) {
            const file = pending.pop()!
            if (seen.has(file)) continue
            seen.add(file)
            const keys = [
                `module\0${file}`,
                ...(this.#attributed.get(file) ?? []),
                ...(this.#deps.get(file) ?? []),
            ]
            for (const key of keys) {
                if (!this.#entries.has(key)) continue
                this.#state.add(key)
                if (key.startsWith('module\0')) pending.push(key.slice(7))
            }
            this.#touchScope(file)
        }
    }

    /** The recorded package scope of `file` (`#recordScope`'s walk, over what it recorded). */
    #touchScope(file: string): void {
        for (let dir = path.dirname(file); ;) {
            const key = `manifest\0${path.join(dir, 'package.json')}`
            const entry = this.#entries.get(key)
            if (entry === undefined) return
            this.#state.add(key)
            const parent = path.dirname(dir)
            if (
                entry.digest !== null ||
                path.basename(dir) === 'node_modules' ||
                parent === dir
            )
                return
            dir = parent
        }
    }

    /**
     * Notes `key` for the loaded state and the imports in progress, and attributes it to its reader: the importing unit,
     * or, while a request runs, every module whose code read it (a plugin's matcher and what it reads through). A
     * cached module touched for another state carries these reads with it: what it keeps can be that state's answer.
     */
    #note(key: string, reader: string | null = null): void {
        this.#state.add(key)
        for (const window of this.#windows) window.add(key)
        const readers =
            reader !== null
                ? [reader]
                : this.#recording && this.#loading === 0
                  ? this.#imports.callers()
                  : []
        for (const unit of readers) {
            const reads = this.#attributed.get(unit) ?? new Set<string>()
            reads.add(key)
            this.#attributed.set(unit, reads)
        }
    }

    /** Tailwind's package directory: the code that calls a plugin, never one of the modules a read is attributed to. */
    library(dir: string): void {
        let real = dir
        try {
            real = fs.realpathSync(dir)
        } catch {
            // attributed by the path as given
        }
        this.#imports.library(real)
    }

    /** Reads a file the host itself reads for Tailwind (a stylesheet), recording it. */
    readRecorded(kind: ReadKind, file: string): string {
        try {
            const bytes = this.#quietly(() => this.#readFileSync(file))
            this.#put(kind, file, sha256(bytes))
            return bytes.toString('utf8')
        } catch (error) {
            this.#put(kind, file, null)
            throw error
        }
    }

    /** Records a file's current bytes (a manifest the host consulted), or its absence. */
    recordFile(kind: ReadKind, file: string): void {
        this.#put(kind, file, this.#digestOf(file))
    }

    /** Reads a file the read set must not hold (a source file Oxide scans): its edits never respawn the host. */
    readUnrecorded(file: string): string {
        return this.#quietly(() => this.#readFileSync(file, 'utf8'))
    }

    /**
     * The read set, scoped against `tailwindDir` (the real path of the Tailwind package) and written relative to
     * `root`.
     */
    readSet(root: string | null, tailwindDir: string | null): ReadSet {
        return readSetOf([...this.#entries.values()], root, tailwindDir)
    }

    /**
     * The recorded entries whose real path is under `dir`, each once, as `<kind>:<path relative to dir>` with its
     * digest: the package's content however the project reaches it (for a package digest).
     */
    entriesUnder(dir: string): readonly (readonly [string, string | null])[] {
        const inside = dir + path.sep
        const unique = new Map<string, string | null>()
        for (const entry of this.#entries.values())
            if (entry.kind !== 'env' && entry.real.startsWith(inside))
                unique.set(
                    `${entry.kind}:${entry.real.slice(inside.length).split(path.sep).join('/')}`,
                    entry.digest
                )
        return [...unique].sort((a, b) => compareText(a[0], b[0]))
    }

    #recordResolution(
        specifier: string,
        parentURL: string | undefined,
        url: string
    ): void {
        if (!this.#recording || !url.startsWith('file:')) return
        // The manifest that decided the target: the package's own for a bare import (its `exports`), the
        // importer's for a `#` import. A retargeted `exports` changes this digest.
        let manifest: string | undefined
        try {
            if (isBare(specifier) && parentURL !== undefined)
                manifest = findPackageJSON(specifier, parentURL)
            else if (specifier.startsWith('#') && parentURL !== undefined)
                manifest = findPackageJSON(parentURL)
        } catch {
            manifest = undefined
        }
        if (manifest !== undefined && !this.#isOwn(manifest))
            this.recordFile('manifest', manifest)
        // Which file a relative or absolute specifier chose (`bindingOf`): the names tried before it and where the
        // chosen one leads, first record kept as the module cache holds it.
        const named = namedOf(specifier, parentURL)
        const binding =
            named === null || this.#isOwn(named)
                ? []
                : this.#quietly(() =>
                      bindingOf(named, fileURLToPath(url), this.#facts)
                  )
        for (const [kind, file, digest] of binding)
            if (this.#entries.has(`${kind}\0${file}`))
                this.#note(`${kind}\0${file}`, null)
            else this.#put(kind, file, digest)
        if (parentURL?.startsWith('file:')) {
            const deps =
                this.#deps.get(fileURLToPath(parentURL)) ?? new Set<string>()
            deps.add(`module\0${fileURLToPath(url)}`)
            if (manifest !== undefined) deps.add(`manifest\0${manifest}`)
            for (const [kind, file] of binding) deps.add(`${kind}\0${file}`)
            this.#deps.set(fileURLToPath(parentURL), deps)
        }
        // A bare import first tries the importer's own package (self-reference), a `#` import reads its `imports`:
        // both consult the importer's package scope.
        if (
            parentURL?.startsWith('file:') &&
            (isBare(specifier) || specifier.startsWith('#'))
        )
            this.#recordScope(fileURLToPath(parentURL))
    }

    /**
     * The package scope Node consults for `file`: every directory's `package.json` from the file's up to the first
     * that exists, stopping at a `node_modules` directory as Node does. Absent ones are recorded absent, so a
     * `package.json` created nearer, or a changed `type`, respawns the host.
     */
    #recordScope(file: string): void {
        for (let dir = path.dirname(file); ;) {
            if (this.#scopes.has(dir)) break
            this.#scopes.add(dir)
            const manifest = path.join(dir, 'package.json')
            const digest = this.#digestOf(manifest)
            if (!this.#isOwn(manifest)) this.#put('manifest', manifest, digest)
            const parent = path.dirname(dir)
            if (
                digest !== null ||
                path.basename(dir) === 'node_modules' ||
                parent === dir
            )
                break
            dir = parent
        }
        // A scope recorded before (by a config, another state) is consulted again: the loaded state reads it too.
        this.#touchScope(file)
    }

    #recordModule(url: string, source: unknown): void {
        const file = fileURLToPath(url)
        if (this.#isOwn(file)) return
        if (SCOPED_FORMATS.has(path.extname(file))) this.#recordScope(file)
        const bytes =
            typeof source === 'string' || source instanceof Uint8Array
                ? source
                : source instanceof ArrayBuffer
                  ? new Uint8Array(source)
                  : this.#quietly(() => this.#readFileSync(file))
        this.#put('module', file, sha256(bytes))
        this.#imports.module(file)
    }

    #isOwn(file: string): boolean {
        return file.startsWith(this.#ownDir)
    }

    #digestOf(file: string): string | null {
        return this.#quietly(() => this.#facts.content(file))
    }

    #quietly<T>(read: () => T): T {
        this.#own += 1
        try {
            return read()
        } finally {
            this.#own -= 1
        }
    }

    #put(
        kind: ReadKind,
        key: string,
        digest: string | null,
        reader: string | null = null
    ): void {
        let real = key
        if (kind !== 'env')
            try {
                real = fs.realpathSync(key)
            } catch {
                // a missing file is scoped where it was looked for
            }
        this.#entries.set(`${kind}\0${key}`, { kind, key, real, digest })
        this.#note(`${kind}\0${key}`, reader)
    }

    /** Records `kind` of `target` once: the first record of a read is what the host's caches hold. */
    #once(
        kind: Exclude<ReadKind, 'env'>,
        target: unknown,
        fact?: string | null,
        reader: string | null = null
    ): void {
        if (!this.#recording || this.#loading > 0 || this.#own > 0) return
        const resolved = pathOf(target)
        if (resolved === null || this.#isOwn(resolved)) return
        if (this.#entries.has(`${kind}\0${resolved}`)) {
            this.#note(`${kind}\0${resolved}`, reader)
            return
        }
        this.#put(
            kind,
            resolved,
            fact === undefined
                ? this.#quietly(() => this.#facts.of(kind, resolved))
                : fact,
            reader
        )
    }

    #reader(): string | null {
        if (!this.#recording || this.#loading > 0 || this.#own > 0) return null
        return this.#imports.reader()
    }

    #wrapFs(): void {
        installFsReads({
            reader: () => this.#reader(),
            // A read that returned bytes is digested from them, never from a decoding of them.
            content: (file, bytes, reader) =>
                this.#once(
                    'file',
                    file,
                    bytes instanceof Uint8Array ? sha256(bytes) : undefined,
                    reader
                ),
            failed: (file, error, reader) => {
                const code = (error as NodeJS.ErrnoException | null)?.code
                if (code === 'ENOENT' || code === 'ENOTDIR')
                    this.#once('file', file, null, reader)
            },
            listing: (dir, reader) =>
                this.#once('directory', dir, undefined, reader),
            link: (target, reader) =>
                this.#once('link', target, undefined, reader),
            presence: (target, reader) =>
                this.#once('exists', target, undefined, reader),
        })
    }

    /**
     * Records each variable read as the host was spawned with it, and the file Node's own `.env` loader reads
     * (`env_reads.ts`): what the child's own code writes into `process.env` is its state, not an input.
     */
    #wrapEnv(): void {
        installEnvReads({
            variable: (name, value) => {
                if (!this.#recording) return
                this.#put(
                    'env',
                    name,
                    value === undefined ? null : sha256(value),
                    this.#reader()
                )
            },
            envFile: (file) =>
                this.#once('file', file, undefined, this.#reader()),
        })
    }
}

/** Resolves `specifier` with Node's own ESM rules as if a module in `parentDir` imported it; returns a file URL. */
export function resolveFrom(specifier: string, parentDir: string): string {
    const parent = pathToFileURL(path.join(parentDir, '__tx_parent__.js')).href
    return import.meta.resolve(
        FROM_PREFIX +
            encodeURIComponent(JSON.stringify({ target: specifier, parent }))
    )
}

/** Entries as a read set: scoped against `tailwindDir` (the real path of the Tailwind package), relative to `root`. */
function readSetOf(
    recorded: readonly Recorded[],
    root: string | null,
    tailwindDir: string | null
): ReadSet {
    const inside = tailwindDir === null ? null : tailwindDir + path.sep
    const selected = new SelectedFiles(root)
    const entries: ReadEntry[] = recorded.map((entry) => ({
        kind: entry.kind,
        path: entry.kind === 'env' ? entry.key : displayPath(root, entry.key),
        digest: entry.digest,
        scope:
            inside !== null &&
            entry.kind !== 'env' &&
            entry.real.startsWith(inside)
                ? 'tailwind'
                : 'user',
        selected: entry.kind === 'env' ? entry.key : selected.of(entry.real),
    }))
    entries.sort((a, b) =>
        a.kind === b.kind
            ? compareText(a.path, b.path)
            : compareText(a.kind, b.kind)
    )
    return { entries, digest: digestRecord(entries) }
}

function displayPath(root: string | null, file: string): string {
    if (root !== null) {
        const relative = path.relative(root, file)
        if (!relative.startsWith('..') && !path.isAbsolute(relative))
            return relative.split(path.sep).join('/')
    }
    return file.split(path.sep).join('/')
}

function compareText(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0
}
