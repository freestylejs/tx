import fs from 'node:fs/promises'
import path from 'node:path'
import {
    compareUtf8,
    defineRecord,
    field,
    type Infer,
    sha256,
} from '@tailwind-x/model'

/** An import whose file the bundler's config decides (`CommittedEntry.unresolved`): the module, absolute, and what it wrote. */
export interface UnresolvedImport {
    readonly from: string
    readonly specifier: string
}

/** A CSS output a commit wrote, as its config's record holds it. */
export interface WrittenOutput {
    /** Absolute. */
    readonly file: string
    readonly entry: string
    /** The digest of the bytes published there. */
    readonly digest: string
    /**
     * Whether TX wrote those bytes there: a file whose bytes were on disk already when the config first published it is
     * the config's output, and is needed, but is never removed as a former one.
     */
    readonly written: boolean
    /** The digest of the config file's text then. */
    readonly config: string
    /** Whether no entry writes it any more, and TX has not removed it yet. */
    readonly former: boolean
    /** The files its entry loaded by name, absolute (`EntryLoads`). */
    readonly loads: readonly string[]
    /** `CommittedEntry.unresolved`. */
    readonly unresolved: readonly UnresolvedImport[]
}

/** What an entry loaded by name in a commit that wrote no CSS file: a bundler serves its CSS. */
export interface ServedEntry {
    readonly entry: string
    /** The digest of the config file's text then. */
    readonly config: string
    /** Absolute. */
    readonly loads: readonly string[]
    /** `CommittedEntry.unresolved`. */
    readonly unresolved: readonly UnresolvedImport[]
}

/** What a config's commits left: the outputs it wrote, and the entries it served. */
export interface Publication {
    readonly outputs: readonly WrittenOutput[]
    readonly served: readonly ServedEntry[]
}

const FILES = field.array(field.string())

/** `UnresolvedImport`s, each module relative to the project root. */
const IMPORTS = field.array(
    field.object({ from: field.string(), specifier: field.string() })
)

/** What a config's commits left on disk, beside its generated types. */
const OutputRecord = defineRecord('tx-outputs', {
    /** The project root, relative to the record's directory. */
    root: field.string(),
    /** The config file, relative to the project root; `null` when the config was given as data. */
    config: field.nullable(field.string()),
    outputs: field.array(
        field.object({
            /** Relative to the project root, as every file here. */
            file: field.string(),
            entry: field.string(),
            digest: field.string(),
            written: field.boolean(),
            config: field.string(),
            former: field.boolean(),
            loads: FILES,
            unresolved: IMPORTS,
        })
    ),
    served: field.array(
        field.object({
            entry: field.string(),
            config: field.string(),
            loads: FILES,
            unresolved: IMPORTS,
        })
    ),
})
type OutputRecord = Infer<typeof OutputRecord.schema>

/** TX's own state in a generated root: no declaration, and no public path. */
const PRIVATE = '.internal'

const RECORD_NAME = /^outputs\.[0-9a-f]{16}\.json$/u

/** A file every project root holds one of. */
const PROJECT = /^package\.json$|\.config\.[cm]?[jt]s$/u

/** How deep below a project directory above the repository or workspace its generated root is looked for. */
const GENERATED_DEPTH = 4

/** Where packages are installed: a generated root can be one of its own directories, none is deeper. */
const INSTALLED = 'node_modules'

/** Where package managers keep the packages a `node_modules` links to. */
const STORES: ReadonlySet<string> = new Set(['.pnpm', '.store', '.bun'])

const posix = (file: string): string => file.split(path.sep).join('/')

/**
 * One config's record of the CSS outputs it published, in its generated root's private state: configs that share a
 * generated root have one each. A record is plain project state anyone can edit, so an output read from it names a file
 * only when it is a path inside the project, and a malformed record is none.
 */
export class OutputRecords {
    /** The config's own record, absolute. */
    readonly file: string
    readonly #root: string
    readonly #config: string | null

    /** `configFile` is `null` for a config given as data. */
    constructor(
        root: string,
        generatedRoot: string,
        configFile: string | null
    ) {
        this.#root = root
        this.#config =
            configFile === null ? null : posix(path.relative(root, configFile))
        // Named from the generated root, so two projects whose configs share it and a name have a record each.
        const id = sha256(
            posix(path.relative(generatedRoot, configFile ?? root)) +
                (configFile === null ? '\0data' : '')
        )
            .slice('sha256:'.length)
            .slice(0, 16)
        this.file = path.join(generatedRoot, PRIVATE, `outputs.${id}.json`)
    }

    get #configFile(): string | null {
        return this.#config === null
            ? null
            : path.resolve(this.#root, this.#config)
    }

    /** What the config's commits left; nothing without a record. */
    async own(): Promise<Publication> {
        const record = await read(this.file)
        return record === null ||
            record.config !== this.#config ||
            path.resolve(path.dirname(this.file), record.root) !== this.#root
            ? { outputs: [], served: [] }
            : publicationOf(this.#root, record)
    }

    /** The record's text for `publication`. */
    encode({ outputs, served }: Publication): string {
        const relative = (file: string) =>
            posix(path.relative(this.#root, file))
        const all = (files: readonly string[]) =>
            files.map(relative).sort(compareUtf8)
        const imports = (found: readonly UnresolvedImport[]) =>
            [
                ...new Map(
                    found.map(({ from, specifier }) => {
                        const at = { from: relative(from), specifier }
                        return [`${at.from}\0${specifier}`, at] as const
                    })
                ).values(),
            ].sort(
                (a, b) =>
                    compareUtf8(a.from, b.from) ||
                    compareUtf8(a.specifier, b.specifier)
            )
        const record: OutputRecord = {
            root: posix(path.relative(path.dirname(this.file), this.#root)),
            config: this.#config,
            outputs: outputs
                .map((output) => ({
                    ...output,
                    file: relative(output.file),
                    loads: all(output.loads),
                    unresolved: imports(output.unresolved),
                }))
                .sort((a, b) => compareUtf8(a.file, b.file)),
            served: served
                .map((entry) => ({
                    ...entry,
                    loads: all(entry.loads),
                    unresolved: imports(entry.unresolved),
                }))
                .sort((a, b) => compareUtf8(a.entry, b.entry)),
        }
        return `${OutputRecord.encode(record)}\n`
    }

    /**
     * The places of the lock a publication holds while it reads, merges and writes records (`PublicationLock`), in order:
     * one set for every config of the project's repository or workspace, since a publication of one removes what it finds
     * no other config's record needing, and another's claim written meanwhile would come too late. They are in the top
     * directory every build of them sees, whatever its environment: the repository's `.git` directory when it is one, the
     * workspace's `node_modules/.cache/tailwind-x` when it has a `node_modules`, and the top directory itself. They follow
     * from the layout alone, never from what this process may write. None outside both: then only this config's record
     * is read, under a lock of its own, and nothing is removed.
     */
    async lockPlaces(): Promise<readonly string[]> {
        const top = await surroundingsOf(this.#root)
        return top === null ? [] : await lockPlacesAt(top)
    }

    /**
     * The lock places (`lockPlaces`) of each repository or workspace that holds one of `files`, outside a `node_modules`:
     * a publication that claims a file there holds them too, so a build of a config there that would remove the file
     * waits for the claim, or the claim for the removal, wherever the claiming config is (a project above, below or
     * beside it).
     */
    async claimPlaces(files: Iterable<string>): Promise<readonly string[]> {
        const tops = new Map<string, Promise<string | null>>()
        for (const file of files) {
            const directory = path.dirname(file)
            if (isInstalled(directory) || tops.has(directory)) continue
            tops.set(directory, surroundingsOf(directory))
        }
        const found = new Set(
            (await Promise.all(tops.values())).filter(
                (top): top is string => top !== null
            )
        )
        return (await Promise.all([...found].map(lockPlacesAt))).flat()
    }

    /**
     * Every file another config needs, absolute: the outputs it publishes, and what those and its served entries load.
     * The configs are those of the project's repository or workspace, and those above it; `null` where none of the two
     * is known, so any other project can need a file, and where one imports a stylesheet only its bundler resolves
     * (`importsUnresolved`), which can be any file. A record whose config file is gone still needs what it named: the config
     * may have been renamed, and its project still loads the files.
     */
    async neededByOthers(): Promise<string[] | null> {
        const others = await this.#others()
        return others === null || importsUnresolved(others)
            ? null
            : others.flatMap(neededBy)
    }

    /**
     * The digest of each file another config's record says TX wrote, absolute: an output one config hands to another
     * (the same path and bytes) stays one TX wrote. Nothing where neither a repository nor a workspace is known.
     */
    async writtenByOthers(): Promise<ReadonlyMap<string, string>> {
        const written = new Map<string, string>()
        for (const { outputs } of (await this.#others()) ?? [])
            for (const output of outputs)
                if (output.written) written.set(output.file, output.digest)
        return written
    }

    /** The publications of the other configs' records around the project; `null` where none is known. */
    async #others(): Promise<Publication[] | null> {
        const top = await surroundingsOf(this.#root)
        if (top === null) return null
        const others: Publication[] = []
        for (const file of await recordFilesAround(top)) {
            if (file === this.file) continue
            const record = await read(file)
            if (record === null) continue
            const root = path.resolve(path.dirname(file), record.root)
            if (
                record.config !== null &&
                path.resolve(root, record.config) === this.#configFile
            )
                continue
            others.push(publicationOf(root, record))
        }
        return others
    }
}

/** The outputs `publication` still publishes, and every file those and its served entries load. */
export function neededBy({ outputs, served }: Publication): string[] {
    const published = outputs.filter((output) => !output.former)
    return [
        ...published.map((output) => output.file),
        ...[...published, ...served].flatMap(({ loads }) => loads),
    ]
}

/**
 * Whether an output one of `publications` still publishes, or an entry it serves, has an import whose file its bundler's
 * config decides (`CommittedEntry.unresolved`): one that can load any output. A recorded import counts until the config
 * that recorded it publishes again, which keeps only those its modules still hold (`ModuleTexts`): an import moved to
 * another module keeps protecting what it loads until then.
 */
export function importsUnresolved(
    publications: readonly Publication[]
): boolean {
    return publications.some(({ outputs, served }) =>
        [...outputs.filter((output) => !output.former), ...served].some(
            ({ unresolved }) => unresolved.length > 0
        )
    )
}

/** The modules' texts, each read once: which recorded imports a module still holds. */
export class ModuleTexts {
    readonly #texts = new Map<string, Promise<string | null>>()

    /** The imports of `found` whose module is there and still holds what it wrote. */
    async held(
        found: readonly UnresolvedImport[]
    ): Promise<UnresolvedImport[]> {
        const held: UnresolvedImport[] = []
        for (const item of found)
            if ((await this.#textOf(item.from))?.includes(item.specifier))
                held.push(item)
        return held
    }

    #textOf(file: string): Promise<string | null> {
        let text = this.#texts.get(file)
        if (text === undefined) {
            text = fs.readFile(file, 'utf8').catch(() => null)
            this.#texts.set(file, text)
        }
        return text
    }
}

/** A record's publication; an output is one only at a path inside `root`, written as a record writes it. */
function publicationOf(root: string, record: OutputRecord): Publication {
    const absolute = (files: readonly string[]) =>
        files.map((file) => path.resolve(root, file))
    const placed = (found: readonly UnresolvedImport[]) =>
        found.map(({ from, specifier }) => ({
            from: path.resolve(root, from),
            specifier,
        }))
    return {
        outputs: record.outputs.flatMap((output) => {
            const file = path.resolve(root, output.file)
            const relative = posix(path.relative(root, file))
            return relative !== output.file ||
                relative === '..' ||
                relative.startsWith('../') ||
                path.isAbsolute(relative)
                ? []
                : [
                      {
                          ...output,
                          file,
                          loads: absolute(output.loads),
                          unresolved: placed(output.unresolved),
                      },
                  ]
        }),
        served: record.served.map((entry) => ({
            ...entry,
            loads: absolute(entry.loads),
            unresolved: placed(entry.unresolved),
        })),
    }
}

async function read(file: string): Promise<OutputRecord | null> {
    try {
        if (!(await fs.lstat(file)).isFile()) return null
        return OutputRecord.decode(await fs.readFile(file, 'utf8'))
    } catch {
        return null
    }
}

/** A file only a workspace's root holds; a `package.json` is one when it has `workspaces`. */
const WORKSPACE = [
    'pnpm-workspace.yaml',
    'lerna.json',
    'rush.json',
    'nx.json',
    'turbo.json',
]

/**
 * The directory that holds what belongs with `root`: the repository it is in, or the workspace, whichever is wider;
 * `null` in neither.
 */
async function surroundingsOf(root: string): Promise<string | null> {
    let repository: string | null = null
    let workspace: string | null = null
    for (const directory of [root, ...directoriesAbove(root)]) {
        if (repository === null && (await isRepository(directory)))
            repository = directory
        if (await isWorkspace(directory)) workspace = directory
    }
    if (repository === null || workspace === null)
        return repository ?? workspace
    return repository.length < workspace.length ? repository : workspace
}

/** Whether `directory` is a repository's own root: a submodule belongs to the repository above it. */
async function isRepository(directory: string): Promise<boolean> {
    const git = path.join(directory, '.git')
    try {
        if ((await fs.stat(git)).isDirectory()) return true
        const text = await fs.readFile(git, 'utf8')
        const segments = text.trim().split(/[\\/]/u)
        return !segments.includes('modules') || segments.includes('worktrees')
    } catch {
        return false
    }
}

async function isWorkspace(directory: string): Promise<boolean> {
    for (const name of WORKSPACE)
        if (await exists(path.join(directory, name))) return true
    try {
        const manifest: unknown = JSON.parse(
            await fs.readFile(path.join(directory, 'package.json'), 'utf8')
        )
        return (
            typeof manifest === 'object' &&
            manifest !== null &&
            'workspaces' in manifest
        )
    } catch {
        return false
    }
}

/**
 * Every output record under `top`, and those in a generated root of any project directory above it: up to
 * `GENERATED_DEPTH` directories below that project (`.tx`, `types/tx`, `src/generated/tx`).
 */
async function recordFilesAround(top: string): Promise<ReadonlySet<string>> {
    const found = new Set(await recordFiles(top))
    for (const directory of directoriesAbove(top)) {
        const items = await itemsOf(directory)
        if (!items.some((item) => item.isFile() && PROJECT.test(item.name)))
            continue
        for (const item of items) {
            if (!item.isDirectory()) continue
            const full = path.join(directory, item.name)
            for (const record of await (item.name === INSTALLED
                ? installedRecords(full)
                : recordsBelow(full, GENERATED_DEPTH - 1)))
                found.add(record)
        }
    }
    return found
}

/** The records of the generated root `directory`, and of those up to `depth` directories below it. */
async function recordsBelow(
    directory: string,
    depth: number
): Promise<string[]> {
    const found = await recordsIn(directory)
    if (depth === 0) return found
    for (const item of await itemsOf(directory)) {
        if (
            !item.isDirectory() ||
            item.name === '.git' ||
            item.name === PRIVATE
        )
            continue
        const full = path.join(directory, item.name)
        found.push(
            ...(await (item.name === INSTALLED
                ? installedRecords(full)
                : recordsBelow(full, depth - 1)))
        )
    }
    return found
}

/** The records of one generated root. */
async function recordsIn(generatedRoot: string): Promise<string[]> {
    const directory = path.join(generatedRoot, PRIVATE)
    return (await itemsOf(directory))
        .filter((item) => item.isFile() && RECORD_NAME.test(item.name))
        .map((item) => path.join(directory, item.name))
}

/** The directories above `directory`, the nearest first. */
function directoriesAbove(directory: string): string[] {
    const above: string[] = []
    let current = directory
    while (path.dirname(current) !== current) {
        current = path.dirname(current)
        above.push(current)
    }
    return above
}

const itemsOf = (directory: string) =>
    fs.readdir(directory, { withFileTypes: true }).catch(() => [])

/** Every output record under `directory`, through real directories only. */
async function recordFiles(directory: string): Promise<string[]> {
    const found: string[] = []
    for (const item of await itemsOf(directory)) {
        const full = path.join(directory, item.name)
        if (item.isDirectory()) {
            if (item.name === INSTALLED)
                found.push(...(await installedRecords(full)))
            else if (item.name !== '.git')
                found.push(...(await recordFiles(full)))
        } else if (item.isFile() && RECORD_NAME.test(item.name))
            found.push(full)
    }
    return found
}

/**
 * The records of the generated roots in a `node_modules`: anywhere but inside a package or a package manager's store, whose
 * contents an install replaces. A generated root may be a package by its own name (`node_modules/@acme/types`).
 */
async function installedRecords(directory: string): Promise<string[]> {
    const found: string[] = []
    for (const item of await itemsOf(directory)) {
        if (!item.isDirectory() || STORES.has(item.name)) continue
        const full = path.join(directory, item.name)
        if (item.name.startsWith('@'))
            found.push(...(await installedRecords(full)))
        else if (
            item.name.startsWith('.') ||
            !(await exists(path.join(full, 'package.json')))
        )
            found.push(...(await recordFiles(full)))
        else found.push(...(await recordsIn(full)))
    }
    return found
}

const exists = (file: string): Promise<boolean> =>
    fs.access(file).then(
        () => true,
        () => false
    )

/** The lock places of the repository or workspace `top` (`OutputRecords.lockPlaces`), in their order. */
async function lockPlacesAt(top: string): Promise<string[]> {
    const name = 'tailwind-x-publication.lock'
    const git = path.join(top, '.git')
    const modules = path.join(top, 'node_modules')
    return [
        ...((await isDirectory(git)) ? [path.join(git, name)] : []),
        ...((await isDirectory(modules))
            ? [path.join(modules, '.cache', 'tailwind-x', name)]
            : []),
        path.join(top, `.${name}`),
    ]
}

/** Whether `directory` is in a `node_modules`, however its case is spelled. */
function isInstalled(directory: string): boolean {
    return directory
        .split(path.sep)
        .some((part) => part.toLowerCase() === INSTALLED)
}

async function isDirectory(directory: string): Promise<boolean> {
    try {
        return (await fs.stat(directory)).isDirectory()
    } catch {
        return false
    }
}
