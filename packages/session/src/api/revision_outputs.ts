import { existsSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import path from 'node:path'
import {
    isBlocking,
    type ReadKind,
    type TxDiagnostic,
    TxError,
} from '@tailwind-x/model'
import type {
    CommittedEntry,
    CssPublication,
    FormerOutputs,
    OutputOwnership,
} from '../commit/output_ownership.ts'
import type { UnresolvedImport } from '../commit/output_record.ts'
import type { PublicationHold } from '../commit/record_lock.ts'
import {
    type CommitFaults,
    type CommitResult,
    OutputTransaction,
} from '../commit/output_transaction.ts'
import type { EntrySpec } from '../pipeline/entry_pipeline.ts'
import type { EntryRevision } from '../pipeline/entry_revision.ts'
import type { StageClock } from '../pipeline/stage_clock.ts'
import {
    type TypesInput,
    type TypesRun,
    typesInput,
} from '../pipeline/types_run.ts'
import type { CssUse, Revision } from '../session_options.ts'
import type { TypesResult, TypesStage } from '../types/types_stage.ts'
import { CssMinifier } from './css_minifier.ts'
import { InstalledPackages } from './installed_packages.ts'
import {
    type FollowedStylesheets,
    STYLESHEET,
    StylesheetImports,
} from './stylesheet_imports.ts'

/** What a render of a revision's types takes: its entries' specs, and each one's types input. */
export function revisionTypes(
    revision: Revision
): [EntrySpec[], (spec: EntrySpec) => Promise<TypesInput>] {
    return [
        [...revision.entries.values()].map((entry) => entry.spec),
        async (spec) => entryTypesInput(revision.entries.get(spec.id)!),
    ]
}

/** What an entry revision's types are rendered from. */
export function entryTypesInput(entry: EntryRevision): TypesInput {
    return typesInput({ ...entry, packageTokens: entry.linked.tokens })
}

/** The files an entry's modules import, its own modules aside. */
function* importedFiles({ links, texts }: EntryRevision): Iterable<string> {
    for (const targets of links.values())
        for (const file of targets.values())
            if (file !== null && !texts.has(file)) yield file
}

/** What a load reads for its bytes: no directory's listing, path probe or variable. */
const LOADED: ReadonlySet<ReadKind> = new Set(['module', 'file', 'stylesheet'])

/**
 * The project's own files an entry loads by name, absolute: its stylesheets, what they load, what its modules import, the
 * stylesheets they import for a bundler (`import "./tokens.css"`, `"./tokens.pcss"`, `"./tokens.css?inline"`,
 * `"/assets/tokens.css"`), which may be another config's output, and what those and the pages it scans load in turn
 * (`StylesheetImports`).
 */
function* loadedFiles(root: string, entry: EntryRevision): Iterable<string> {
    yield entry.spec.css
    for (const { kind, path: file, scope } of entry.reads)
        if (scope === 'user' && LOADED.has(kind)) yield path.resolve(root, file)
    yield* importedFiles(entry)
    yield* bundled(root, entry).files
}

/** The stylesheets an entry's modules import for a bundler, and what they and the pages it scans load; once per entry. */
const BUNDLED = new WeakMap<EntryRevision, FollowedStylesheets>()

function bundled(root: string, entry: EntryRevision): FollowedStylesheets {
    let found = BUNDLED.get(entry)
    if (found === undefined) {
        const stylesheets = [...importedStylesheets(root, entry)]
        const followed = new StylesheetImports(root).follow(
            stylesheets,
            entry.inputs
        )
        found = {
            files: [...stylesheets, ...followed.files],
            unresolved: followed.unresolved,
        }
        BUNDLED.set(entry, found)
    }
    return found
}

/**
 * The stylesheets an entry's modules import for a bundler. An import of a package loads each stylesheet its manifest can
 * lead it to (`InstalledPackages.targets`): the bundler's conditions choose one.
 */
function* importedStylesheets(
    root: string,
    entry: EntryRevision
): Iterable<string> {
    const packages = new InstalledPackages()
    for (const [from, targets] of entry.routing.paths)
        for (const [specifier, file] of targets) {
            const target =
                file === null
                    ? unresolved(root, from, specifier)
                    : withoutSuffix(file, specifier)
            if (target !== null && STYLESHEET.test(target)) yield target
            for (const found of packages.targets(from, specifier))
                if (STYLESHEET.test(found)) yield found
        }
}

/**
 * The imports of an entry's modules whose file the bundler's config decides, which TX does not read
 * (`CommittedEntry.unresolved`). TX trusts an import to name its file when it is relative, a builtin, or a package
 * installed from a registry (what every bundler does with such a name; `loadedFiles` claims each file its manifest
 * names), or when it leads to a module, not a
 * stylesheet. The rest can lead anywhere a bundler is told to: an import from the project root (`"/assets/tokens.css"`,
 * which Vite reads from its `root`), one no file is found for (an alias, `"@theme"`, or a virtual module), and a
 * stylesheet reached any other way (TypeScript's `paths`, which an alias of the bundler can contradict, or a workspace
 * package's name, which an alias often points at its source).
 */
function* unresolvedImports(
    root: string,
    entry: EntryRevision
): Iterable<UnresolvedImport> {
    const packages = new InstalledPackages()
    for (const [from, targets] of entry.routing.paths)
        for (const [specifier, file] of targets)
            if (bundlerDecides(from, specifier, file, packages))
                yield { from, specifier }
    yield* bundled(root, entry).unresolved
}

function bundlerDecides(
    from: string,
    specifier: string,
    file: string | null,
    packages: InstalledPackages
): boolean {
    const bare = specifier.replace(/[?#][\s\S]*$/u, '')
    if (bare.startsWith('./') || bare.startsWith('../') || isBuiltin(bare))
        return false
    if (bare.startsWith('/')) return !bare.startsWith('//')
    if (file === null) return true
    if (!STYLESHEET.test(withoutSuffix(file, specifier))) return false
    return !packages.installed(from, bare)
}

/** A resolved file without the query or hash its specifier ends with: the resolver keeps them (`app.css?inline`). */
function withoutSuffix(file: string, specifier: string): string {
    const suffix = /[?#][\s\S]*$/u.exec(specifier)?.[0]
    return suffix !== undefined && file.endsWith(suffix)
        ? file.slice(0, -suffix.length)
        : file
}

/**
 * The file a bundler reads for an import the resolver found none for, when it is there: a relative one with a query or a
 * hash (`./tokens.css?inline`, `?url`, `?raw`), or one from the project root (`/assets/tokens.css`, as Vite reads it from
 * its root). `null` for any other specifier.
 */
function unresolved(
    root: string,
    from: string,
    specifier: string
): string | null {
    const bare = specifier.replace(/[?#][\s\S]*$/u, '')
    const file =
        bare.startsWith('/') && !bare.startsWith('//')
            ? path.join(root, bare)
            : (bare.startsWith('./') || bare.startsWith('../')) &&
                bare !== specifier
              ? path.resolve(path.dirname(from), bare)
              : null
    // A file not there yet is loaded by no build: the bundler fails on it.
    return file !== null && existsSync(file) ? file : null
}

/** A revision with a blocking diagnostic publishes nothing (architecture §9 D5): it throws them. */
export function assertPublishable(revision: Revision): void {
    const blocking = revision.diagnostics.filter(isBlocking)
    if (blocking.length > 0)
        throw TxError.of(blocking as [TxDiagnostic, ...TxDiagnostic[]])
}

/**
 * What a revision writes (architecture §9 D6): each entry's CSS output, through one output transaction, which also removes the
 * outputs the config wrote before and no entry writes now (`OutputOwnership`). A dev host commits the CSS alone and
 * renders the types after (`afterCommit`); a one-shot build publishes the CSS, minified under `build.minify`, and the
 * `.tx/` types in one transaction. A session whose CSS a host serves writes and removes none, and records what its
 * entries load; a check (`tx check`) leaves nothing.
 */
export class RevisionOutputs {
    readonly #root: string
    readonly #use: CssUse
    readonly #ownership: OutputOwnership
    readonly #faults: CommitFaults | undefined
    readonly #types: TypesStage
    readonly #typesRun: TypesRun
    readonly #minifier = new CssMinifier()

    constructor(input: {
        readonly root: string
        readonly css: CssUse
        readonly ownership: OutputOwnership
        readonly faults: CommitFaults | undefined
        readonly types: TypesStage
        readonly typesRun: TypesRun
    }) {
        this.#root = input.root
        this.#use = input.css
        this.#ownership = input.ownership
        this.#faults = input.faults
        this.#types = input.types
        this.#typesRun = input.typesRun
    }

    /** Every entry's CSS output, atomically, as Tailwind printed it. */
    async commit(revision: Revision): Promise<CommitResult> {
        assertPublishable(revision)
        return this.#exclusively(revision, async (hold) => {
            const transaction = new OutputTransaction(this.#root, this.#faults)
            const css = await this.#publication(
                revision,
                false,
                hold.removes ? 'remove' : 'keep'
            )
            css.stage(transaction)
            return transaction.commit()
        })
    }

    /** Removes the former outputs a publication of `revision` kept, in a transaction of their own. */
    async removeFormer(revision: Revision): Promise<CommitResult> {
        assertPublishable(revision)
        return this.#exclusively(revision, async (hold) => {
            const transaction = new OutputTransaction(this.#root, this.#faults)
            const css = await this.#publication(
                revision,
                true,
                hold.removes ? 'remove' : 'keep'
            )
            css.stage(transaction)
            return transaction.commit()
        })
    }

    /**
     * One-shot publication: every entry's CSS output and the revision's types, staged in one output transaction and
     * committed once, so a failure in any phase (the minifier, the types' render, a write) leaves every previous output's
     * bytes and mtime. The TX0009 inclusion check runs after the commit.
     */
    async publish(
        revision: Revision,
        clock: StageClock,
        former: FormerOutputs
    ): Promise<TypesResult> {
        assertPublishable(revision)
        const rendered = await this.#typesRun.layers(
            ...revisionTypes(revision),
            clock
        )
        return clock.stage('commit', () =>
            this.#exclusively(revision, async (hold) =>
                this.#types.commit(
                    rendered,
                    await this.#publication(
                        revision,
                        true,
                        hold.removes ? former : 'keep'
                    )
                )
            )
        )
    }

    /**
     * `work` under the publication lock, which also covers where the files `revision` loads are
     * (`OutputOwnership.exclusively`); a check publishes no CSS and no record, and takes none: it writes nothing there.
     */
    #exclusively<T>(
        revision: Revision,
        work: (hold: PublicationHold) => Promise<T>
    ): Promise<T> {
        return this.#use === 'checked'
            ? work({ removes: false })
            : this.#ownership.exclusively(
                  [...revision.entries.values()].flatMap((entry) => [
                      ...loadedFiles(this.#root, entry),
                  ]),
                  work
              )
    }

    #publication(
        revision: Revision,
        minify: boolean,
        former: FormerOutputs
    ): Promise<CssPublication> {
        const committed = [...revision.entries].map(
            ([id, entry]): CommittedEntry => ({
                entry: id,
                css:
                    this.#use === 'written'
                        ? {
                              file: entry.spec.output,
                              bytes: this.#bytes(id, entry, minify),
                          }
                        : null,
                inputs: [...entry.inputs, ...importedFiles(entry)],
                loads: loadedFiles(this.#root, entry),
                unresolved: unresolvedImports(this.#root, entry),
            })
        )
        return this.#ownership.publication(
            this.#use === 'checked' ? [] : committed,
            former
        )
    }

    #bytes(id: string, entry: EntryRevision, minify: boolean): string {
        return minify && entry.spec.minify === true
            ? this.#minifier.minify(entry.css, id)
            : entry.css
    }
}
