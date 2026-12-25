import fs from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { sha256, TxError } from '@tailwind-x/model'
import type { EntrySpec } from '../pipeline/entry_revision.ts'
import {
    neededBy,
    OutputRecords,
    importsUnresolved,
    ModuleTexts,
    type ServedEntry,
    type UnresolvedImport,
    type WrittenOutput,
} from './output_record.ts'
import type { OutputTransaction } from './output_transaction.ts'
import { type PublicationHold, PublicationLock } from './record_lock.ts'
import { isUnchangedFile } from './unchanged_file.ts'

/** What ownership needs of a project's configuration (`ProjectConfig`). */
export interface OutputConfig {
    /** The config file, absolute. */
    readonly file: string
    /** The digest of `file`'s text; `null` when the config was not read from it. */
    readonly digest: string | null
    /** Every configured entry. */
    entries(): readonly Pick<EntrySpec, 'id' | 'output'>[]
}

/** One entry of the revision a commit publishes. */
export interface CommittedEntry {
    readonly entry: string
    /** Its CSS output, absolute, with its bytes; `null` when a bundler serves its CSS. */
    readonly css: { readonly file: string; readonly bytes: string } | null
    /** Every file it was built from, absolute. */
    readonly inputs: Iterable<string>
    /**
     * The files among them it loaded by name (its stylesheets, their plugins and configs, its modules' imports, and what
     * a bundler reads through those and its pages), absolute.
     */
    readonly loads: Iterable<string>
    /**
     * The imports whose file the bundler's config decides, which TX does not read, of its modules and of the stylesheets
     * and pages a bundler reads for it: one from the project root (`"/assets/tokens.css"`, read from a Vite `root`), one no
     * file is found for (an alias), a stylesheet found through TypeScript's `paths`, or one of a workspace package (which an
     * alias often points at its source). Such an import can load any output, so while an entry of the repository or
     * workspace has one, no former output is removed (`importsUnresolved`). None when absent.
     */
    readonly unresolved?: Iterable<UnresolvedImport>
}

/** What a publication does with the outputs the config wrote before: `keep` leaves them to a later one, as the run that publishes is not over. */
export type FormerOutputs = 'remove' | 'keep'

/** What a commit stages besides its own files, in the same transaction. */
export interface StagedAlongside {
    stage(transaction: OutputTransaction): void
}

/** In place of a config file's digest when the config is data: no edit of a file ends what it wrote. */
const DATA = 'data'

const RECORD_KEY = 'typegen.output'
const keyOf = (entry: string): string => `entries.${entry}.output`

interface CssFile {
    readonly entry: string
    readonly file: string
    readonly bytes: string
}

/**
 * One publication of a project's CSS: the outputs, the former outputs that go with it, and the config's record of what
 * is then on disk (`null`: the commit records nothing).
 */
export class CssPublication implements StagedAlongside {
    readonly #outputs: readonly CssFile[]
    readonly #removed: readonly WrittenOutput[]
    readonly #record: { readonly file: string; readonly text: string } | null

    constructor(
        outputs: readonly CssFile[],
        removed: readonly WrittenOutput[] = [],
        record: { readonly file: string; readonly text: string } | null = null
    ) {
        this.#outputs = outputs
        this.#removed = removed
        this.#record = record
    }

    stage(transaction: OutputTransaction): void {
        for (const { file, bytes, entry } of this.#outputs)
            transaction.stage(file, bytes, keyOf(entry))
        if (this.#record !== null)
            transaction.stage(this.#record.file, this.#record.text, RECORD_KEY)
        for (const { file, entry, digest } of this.#removed)
            transaction.remove(file, keyOf(entry), digest)
    }
}

/**
 * Which files on disk are a config's own CSS outputs. An output the config wrote, and that an edit of the config file
 * left no entry to write (a renamed `output`, a removed entry), goes with a publication of every entry, when it still
 * holds the bytes TX wrote. It stays while something needs it: this revision is built from it, an output the config
 * still publishes or an entry it served loads it, another config publishes or loads it, or the project is in no
 * repository or workspace, so the configs that can need it are not known; a later publication removes it then. A file changed since is no output any more, and one reached through a symbolic link, or in a
 * `node_modules`, whose loads no record names, is never removed. An
 * output of the same config text stays too, since a config that computes `output` from the environment writes several
 * sets. A publication of some entries (`--entry`) does not know what the others are built from, so it removes nothing.
 * A config given as data has no file whose edit could end what it wrote, so it records what it needs and removes nothing.
 */
export class OutputOwnership {
    readonly #root: string
    readonly #config: OutputConfig
    readonly #records: OutputRecords
    /** Each entry's loads at its last publication, with those that are the project's: an edit rarely changes them. */
    readonly #loads = new Map<
        string,
        { readonly loads: readonly string[]; readonly files: readonly string[] }
    >()

    constructor(root: string, generatedRoot: string, config: OutputConfig) {
        this.#root = root
        this.#config = config
        this.#records = new OutputRecords(
            root,
            generatedRoot,
            config.digest === null ? null : config.file
        )
    }

    /**
     * Runs `work`, which reads the records in a publication and commits what it gives, while no other publication of a
     * config of the project's repository or workspace, in this process or another, does (`OutputRecords.lockPlaces`),
     * nor one of a config anywhere else that removes from where `claims` (the files the publication loads) are
     * (`OutputRecords.claimPlaces`). The hold says whether the publication may remove former outputs
     * (`PublicationLock`); one that may not is given `'keep'`.
     */
    async exclusively<T>(
        claims: Iterable<string>,
        work: (hold: PublicationHold) => Promise<T>
    ): Promise<T> {
        return new PublicationLock(
            await this.#records.lockPlaces(),
            await this.#records.claimPlaces(claims),
            `${this.#records.file}.lock`
        ).holding(work)
    }

    /** The publication of `entries`, over the disk as it is; inside `exclusively`, with its commit. */
    async publication(
        given: readonly CommittedEntry[],
        former: FormerOutputs
    ): Promise<CssPublication> {
        // Read more than once below; a caller may give them as generators.
        const entries = given.map((entry) => ({
            ...entry,
            inputs: [...entry.inputs],
            loads: [...entry.loads],
            unresolved: [...(entry.unresolved ?? [])],
        }))
        const files = entries.flatMap(({ entry, css }) =>
            css === null ? [] : [{ entry, ...css }]
        )
        if (entries.length === 0) return new CssPublication(files)
        await assertLoaded(entries)
        const config = this.#config.digest ?? DATA
        const previous = await this.#records.own()
        const committed = await this.#committed(entries, config)
        const written = await this.#provenance(
            previous.outputs,
            committed.written
        )
        const { served } = committed
        const rest = this.#rest(previous.outputs, written, config)
        const kept = rest.filter((output) => !output.former)
        const pending = await this.#unchanged(
            rest.filter((output) => output.former)
        )
        // A recorded import its module dropped is no claim: an entry served earlier keeps only those it still holds.
        const texts = new ModuleTexts()
        const next = {
            outputs: [...written, ...kept],
            served: await Promise.all(
                this.#served(previous.served, served, config).map(
                    async (entry) => ({
                        ...entry,
                        unresolved: await texts.held(entry.unresolved),
                    })
                )
            ),
        }
        const removes =
            former === 'remove' && files.length > 0 && this.#whole(entries)
        // An import only a bundler resolves, here or in another config, can load any output: nothing is removed.
        const others =
            removes && pending.length > 0 && !importsUnresolved([next])
                ? await this.#records.neededByOthers()
                : null
        const removed =
            others === null
                ? []
                : await this.#unneeded(pending, [
                      ...this.#config.entries().map((spec) => spec.output),
                      ...entries.flatMap(({ inputs }) => [...inputs]),
                      ...neededBy(next),
                      ...others,
                  ])
        const gone = new Set(removed)
        return new CssPublication(files, removed, {
            file: this.#records.file,
            text: this.#records.encode({
                ...next,
                outputs: [
                    ...next.outputs,
                    ...pending.filter((output) => !gone.has(output)),
                ],
            }),
        })
    }

    /** What the record says of `entries`. */
    async #committed(
        entries: readonly CommittedEntry[],
        config: string
    ): Promise<{ written: WrittenOutput[]; served: ServedEntry[] }> {
        const written: WrittenOutput[] = []
        const served: ServedEntry[] = []
        for (const { entry, css, loads, unresolved } of entries) {
            const files = await this.#projectFiles(entry, [...loads])
            const bundled = [...(unresolved ?? [])]
            if (css === null)
                served.push({
                    entry,
                    config,
                    loads: files,
                    unresolved: bundled,
                })
            else
                written.push({
                    file: css.file,
                    entry,
                    digest: sha256(css.bytes),
                    written: true,
                    config,
                    former: false,
                    loads: files,
                    unresolved: bundled,
                })
        }
        return { written, served }
    }

    /**
     * Who wrote each output's bytes: TX, when it writes them now, wrote these before, or another config's record says it
     * wrote them (an output handed from one config to another); nobody it knows of, when they were on disk already the
     * first time the config published the file there. A file TX did not write stays.
     */
    async #provenance(
        previous: readonly WrittenOutput[],
        written: readonly WrittenOutput[]
    ): Promise<WrittenOutput[]> {
        const before = new Map(previous.map((output) => [output.file, output]))
        let others: ReadonlyMap<string, string> | null = null
        const result: WrittenOutput[] = []
        for (const output of written) {
            const earlier = before.get(output.file)
            const known =
                !(await isUnchangedFile(
                    this.#root,
                    output.file,
                    output.digest
                )) ||
                (earlier?.written === true && earlier.digest === output.digest)
            others ??= known ? null : await this.#records.writtenByOthers()
            result.push({
                ...output,
                written: known || others?.get(output.file) === output.digest,
            })
        }
        return result
    }

    async #projectFiles(
        entry: string,
        loads: readonly string[]
    ): Promise<readonly string[]> {
        const known = this.#loads.get(entry)
        if (known !== undefined && isDeepStrictEqual(known.loads, loads))
            return known.files
        const files = await projectFiles(loads)
        this.#loads.set(entry, { loads, files })
        return files
    }

    /** The earlier outputs this publication does not write, each with whether an entry of the config still does. */
    #rest(
        previous: readonly WrittenOutput[],
        written: readonly WrittenOutput[],
        config: string
    ): WrittenOutput[] {
        const configured = new Set(
            this.#config.entries().map((spec) => spec.output)
        )
        const replaced = new Set(written.map(({ file }) => file))
        return previous
            .filter(({ file }) => !replaced.has(file))
            .map((output) => ({
                ...output,
                former:
                    output.config !== config && !configured.has(output.file),
            }))
    }

    /**
     * The entries served under this config text: with this commit's, what the earlier commits of an entry loaded that is
     * still there, since an environment may serve another set.
     */
    #served(
        previous: readonly ServedEntry[],
        served: readonly ServedEntry[],
        config: string
    ): ServedEntry[] {
        const merged = new Map<
            string,
            {
                readonly loads: Set<string>
                readonly unresolved: Map<string, UnresolvedImport>
            }
        >()
        for (const item of [...previous, ...served]) {
            if (item.config !== config) continue
            const known = merged.get(item.entry) ?? {
                loads: new Set<string>(),
                unresolved: new Map<string, UnresolvedImport>(),
            }
            for (const file of item.loads) known.loads.add(file)
            for (const found of item.unresolved)
                known.unresolved.set(`${found.from}\0${found.specifier}`, found)
            merged.set(item.entry, known)
        }
        return [...merged].map(([entry, { loads, unresolved }]) => ({
            entry,
            config,
            loads: [...loads],
            unresolved: [...unresolved.values()],
        }))
    }

    /** Whether `entries` are every configured entry. */
    #whole(entries: readonly CommittedEntry[]): boolean {
        const built = new Set(entries.map(({ entry }) => entry))
        return this.#config.entries().every(({ id }) => built.has(id))
    }

    /** The outputs that still hold the bytes TX wrote there, but in a `node_modules`: nobody records what loads those. */
    async #unchanged(
        outputs: readonly WrittenOutput[]
    ): Promise<WrittenOutput[]> {
        const ours = new Set(
            await projectFiles(outputs.map((output) => output.file))
        )
        const unchanged: WrittenOutput[] = []
        for (const output of outputs)
            if (
                output.written &&
                ours.has(output.file) &&
                (await isUnchangedFile(this.#root, output.file, output.digest))
            )
                unchanged.push(output)
        return unchanged
    }

    /** The outputs that are none of the files `needed`: by identity, as `App.css` and `app.css` are one file where case does not tell files apart. */
    async #unneeded(
        outputs: readonly WrittenOutput[],
        needed: readonly string[]
    ): Promise<WrittenOutput[]> {
        const identities = new Set(await Promise.all(needed.map(identityOf)))
        const unneeded: WrittenOutput[] = []
        for (const output of outputs) {
            const identity = await identityOf(output.file)
            if (identity !== null && !identities.has(identity))
                unneeded.push(output)
        }
        return unneeded
    }
}

/**
 * Throws when a file an entry loaded is gone by its publication: another config's publication removed it while this
 * build ran, after reading no claim of this one. Published, the output would be built from a file that is no more, and its
 * record would claim nothing; failed, it is as if the removal came first. What the publication writes itself is no load.
 */
async function assertLoaded(entries: readonly CommittedEntry[]): Promise<void> {
    const written = new Set(
        entries.flatMap(({ css }) => (css === null ? [] : [css.file]))
    )
    for (const { entry, loads } of entries)
        for (const file of new Set(loads)) {
            if (written.has(file)) continue
            const there = await fs.access(file).then(
                () => true,
                () => false
            )
            if (!there)
                throw new TxError(
                    'TX1402',
                    `entry ${entry} loaded ${file}, which was removed while it built: another publication removed it as an output its config no longer writes`,
                    {
                        details: { path: file },
                        suggestedResolution:
                            'Build again: the file is gone, so the entry is built without it, or the import names the new output.',
                    }
                )
        }
}

/** The files among `files` that exist in no `node_modules`: what it holds is installed, and no record names it. */
async function projectFiles(files: Iterable<string>): Promise<string[]> {
    const distinct = [...new Set(files)]
    const reals = await Promise.all(
        distinct.map((file) => fs.realpath(file).catch(() => null))
    )
    return distinct.filter(
        (_, at) =>
            reals[at] !== null &&
            reals[at] !== undefined &&
            !reals[at]
                .split(path.sep)
                .some((segment) => segment.toLowerCase() === 'node_modules')
    )
}

/** The file a path names, whatever its spelling; `null` when there is none. */
async function identityOf(file: string): Promise<string | null> {
    try {
        const { dev, ino } = await fs.stat(file, { bigint: true })
        return `${dev}:${ino}`
    } catch {
        return null
    }
}
