import fs from 'node:fs/promises'
import path from 'node:path'
import {
    type CatalogueSummary,
    compareUtf8,
    type TxConfig,
    type TxDiagnostic,
} from '@tailwind-x/model'
import type {
    CatalogueTypes,
    PackageTokenTypes,
    ThemeTypesInput,
    TypegenFile,
} from '@tailwind-x/typegen'
import type { StagedAlongside } from '../commit/output_ownership.ts'
import {
    type CommitFaults,
    OutputTransaction,
} from '../commit/output_transaction.ts'
import type { KnowledgeStore } from '../store/knowledge_store.ts'
import {
    type AheadSource,
    CatalogueCache,
    type CatalogueSource,
    type ProbeAsker,
} from './catalogue_cache.ts'
import { GeneratedRoot } from './generated_root.ts'
import { TsconfigInclusion } from './tsconfig_inclusion.ts'

/** The `.tx/` files a render committed (architecture §5 typegen, §9 D6). */
export interface TypesResult {
    /** The generated root, absolute. */
    readonly directory: string
    /** The entries `env.d.ts` types, in UTF-8 order. */
    readonly entries: readonly string[]
    readonly written: readonly string[]
    readonly unchanged: readonly string[]
    readonly removed: readonly string[]
    /** Every file the render produced (`written` ∪ `unchanged`), project-relative path → content. */
    readonly files: ReadonlyMap<string, string>
    /** Information that stops nothing: TX0009 when the project's tsconfig does not include `env.d.ts`. */
    readonly diagnostics: readonly TxDiagnostic[]
}

/** One entry's rendered types: its catalogue layer, and the names `tx.packageTokens()` accepts there. */
export interface RenderedEntryTypes {
    readonly catalogue: CatalogueTypes
    readonly packageTokens: readonly PackageTokenTypes[]
}

const CONFIG_KEY = 'typegen.output'

/** The catalogue a schema file imports: `../catalogue/<id>/properties.js`. */
const SCHEMA_CATALOGUE = /"\.\.\/catalogue\/([0-9a-f]{16})\/properties\.js"/u

/**
 * Renders the project's types (architecture §3.2 "render types → commit"): the
 * catalogue layer of each entry's state, then the entry layer, committed
 * through one output transaction. A configured entry that this render does
 * not cover (an `--entry` selection) keeps the types it was prepared with;
 * every other generated file the render no longer produces is removed in the
 * same commit, and only within the generated root.
 */
export class TypesStage {
    readonly #root: string
    readonly #config: TxConfig
    readonly #generated: GeneratedRoot
    readonly #cache: CatalogueCache
    readonly #faults: CommitFaults | undefined

    constructor(input: {
        readonly root: string
        readonly config: TxConfig
        readonly store: KnowledgeStore
        readonly faults?: CommitFaults
    }) {
        this.#root = input.root
        this.#config = input.config
        const typegen = input.config.typegen ?? {}
        this.#generated = new GeneratedRoot(input.root, typegen.output ?? '.tx')
        const strict = input.config.strict
        this.#cache = new CatalogueCache(
            {
                output: this.#generated.output,
                splitByDomain: typegen.splitByDomain ?? false,
                documentation: typegen.documentation ?? true,
                arbitrary: !(
                    typeof strict === 'object' &&
                    strict.disableArbitraryLiteral === true
                ),
                // `dynamicValues.mode: "forbid"`: no key takes a variable, as the compiler admits none (TX1305).
                ...(input.config.dynamicValues?.mode === 'forbid'
                    ? { variables: false }
                    : {}),
            },
            input.store
        )
        this.#faults = input.faults
    }

    /**
     * The catalogue layer of a state with an entry's theme input (its projection's tokens, the state's surface); `ask`
     * answers probes while that state is loaded in the host.
     */
    catalogue(
        summary: CatalogueSummary,
        theme: ThemeTypesInput,
        ask: ProbeAsker
    ): Promise<{ catalogue: CatalogueTypes; source: CatalogueSource }> {
        return this.#cache.catalogue(summary, theme, ask)
    }

    /**
     * The same layer, read or rendered now, while that state is loaded, for a later `catalogue()` that takes it at its own
     * turn (`CatalogueCache.ahead`); `forgetAhead()` drops what no call took.
     */
    ahead(
        summary: CatalogueSummary,
        theme: ThemeTypesInput,
        ask: ProbeAsker
    ): Promise<AheadSource> {
        return this.#cache.ahead(summary, theme, ask)
    }

    forgetAhead(): void {
        this.#cache.forgetAhead()
    }

    /**
     * Commits the entry layer of `rendered` (entry id → its rendered types) and every catalogue file it imports, with
     * `alongside` (a one-shot build's CSS publication) in the same transaction: a failure in any phase, the types' own included,
     * leaves every previous output's bytes and mtime. The result names only the generated files.
     */
    async commit(
        rendered: ReadonlyMap<string, RenderedEntryTypes>,
        alongside: StagedAlongside | null = null
    ): Promise<TypesResult> {
        const { entries, files, existing } = await this.#produce(rendered)
        const transaction = new OutputTransaction(this.#root, this.#faults)
        alongside?.stage(transaction)
        const generated = new Set<string>()
        for (const [file, content] of files) {
            transaction.stage(file, content, CONFIG_KEY)
            generated.add(path.resolve(this.#root, file))
        }
        for (const file of existing)
            if (!files.has(file)) {
                transaction.remove(file, CONFIG_KEY)
                generated.add(path.resolve(this.#root, file))
            }
        const committed = await transaction.commit()
        const own = (list: readonly string[]) =>
            list.filter((file) => generated.has(file))
        const result = {
            written: own(committed.written),
            unchanged: own(committed.unchanged),
            removed: own(committed.removed),
        }
        const inclusion = await new TsconfigInclusion(this.#root).check(
            path.join(this.#generated.directory, 'env.d.ts')
        )
        return {
            directory: this.#generated.directory,
            entries,
            ...result,
            files,
            diagnostics: inclusion === null ? [] : [inclusion],
        }
    }

    /**
     * The files a commit of `rendered` would leave in the generated root, project-relative path → content, written
     * nowhere: a proposal's types (session reference C3).
     */
    async files(
        rendered: ReadonlyMap<string, RenderedEntryTypes>
    ): Promise<ReadonlyMap<string, string>> {
        return (await this.#produce(rendered)).files
    }

    async #produce(rendered: ReadonlyMap<string, RenderedEntryTypes>): Promise<{
        entries: string[]
        files: Map<string, string>
        existing: readonly string[]
    }> {
        const existing = await this.#generated.files()
        const produced = new Map<string, string>()
        const add = (files: readonly TypegenFile[]) => {
            for (const file of files) produced.set(file.path, file.content)
        }
        // A kept entry (not rendered this run) keeps its schema and catalogue files as they are: `catalogue: null`.
        const entries: {
            id: string
            catalogue: CatalogueTypes | null
            packageTokens?: readonly PackageTokenTypes[]
        }[] = []
        for (const [id, { catalogue, packageTokens }] of rendered) {
            entries.push({ id, catalogue, packageTokens })
            add(catalogue.files)
        }
        for (const id of Object.keys(this.#config.entries)) {
            if (rendered.has(id)) continue
            const kept = await this.#prepared(id, existing)
            if (kept === null) continue
            entries.push({ id, catalogue: null })
            add(kept.files)
        }
        const origin = await projectOrigin(this.#root)
        add(
            this.#cache.typegen.entries({
                defaultEntry: this.#config.defaultEntry,
                ...(origin === undefined ? {} : { origin }),
                entries,
            })
        )
        return {
            entries: entries.map((entry) => entry.id).sort(compareUtf8),
            files: produced,
            existing,
        }
    }

    /** The files an entry was prepared with before: its schema and the catalogue it imports, when both are there. */
    async #prepared(
        id: string,
        existing: readonly string[]
    ): Promise<{ catalogue: string; files: TypegenFile[] } | null> {
        const schema = `${this.#generated.output}/types/${id}/schema.d.ts`
        if (!existing.includes(schema)) return null
        const text = await this.#generated.read(schema)
        const catalogue = text === null ? null : SCHEMA_CATALOGUE.exec(text)
        if (text === null || catalogue === null) return null
        const prefix = `${this.#generated.output}/types/catalogue/${catalogue[1]}/`
        const files: TypegenFile[] = [{ path: schema, content: text }]
        for (const file of existing.filter((item) => item.startsWith(prefix))) {
            const content = await this.#generated.read(file)
            if (content !== null) files.push({ path: file, content })
        }
        return files.length > 1 ? { catalogue: catalogue[1]!, files } : null
    }
}

/** The package that owns the project's Style Contracts: `name@version` from the root `package.json`, else none. */
async function projectOrigin(root: string): Promise<string | undefined> {
    try {
        const parsed = JSON.parse(
            await fs.readFile(path.join(root, 'package.json'), 'utf8')
        ) as { name?: unknown; version?: unknown }
        if (typeof parsed.name !== 'string' || parsed.name.length === 0)
            return undefined
        return typeof parsed.version === 'string' && parsed.version.length > 0
            ? `${parsed.name}@${parsed.version}`
            : parsed.name
    } catch {
        return undefined
    }
}
