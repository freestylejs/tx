import path from 'node:path'
import {
    defineRecord,
    field,
    hashObject,
    sha256,
    type ThemeCss,
    ThemeCssSchema,
} from '@tailwind-x/model'
import type { EntrySpec } from '../pipeline/entry_revision.ts'
import type { KnowledgeStore } from './knowledge_store.ts'

/**
 * The projection hint (architecture §7): an entry's last projection CSS, both halves, `null` for an entry without tokens. It is
 * no knowledge: a cold start loads the state with it, and the theme pass still decides (§3.2).
 */
export const ProjectionHintRecord = defineRecord('tx-projection-hint', {
    theme: field.nullable(ThemeCssSchema),
})

/** What a hint is keyed by: the entry, its configuration and its stylesheet's path and bytes (the store adds TX's code). */
interface HintKey {
    readonly entry: string
    /** The entry's configuration, its paths relative to the project root. */
    readonly config: string
    /** The entry stylesheet, relative to the project root, and the digest of its bytes. */
    readonly css: string
    readonly bytes: string
}

/**
 * Each entry's projection hint through the knowledge store. A hit is very likely the projection the theme pass makes,
 * so a fresh process loads the state once; a wrong or missing one costs only the reload it would cost without a hint,
 * since every path still ends in a state loaded from the entry CSS and its computed projection (I1). A hint is written
 * only when it differs from what the next cold start would load (a miss loads none, so an entry without tokens writes
 * none); the store's mode applies as to any record.
 */
export class ProjectionHints {
    readonly #root: string
    readonly #store: KnowledgeStore
    /** Per entry, the key of its stylesheet as last loaded, and what a cold start would load under it (a miss: none). */
    readonly #held = new Map<
        string,
        { readonly key: HintKey; theme: ThemeCss | null }
    >()

    constructor(root: string, store: KnowledgeStore) {
        this.#root = root
        this.#store = store
    }

    /**
     * Notes the entry's stylesheet bytes as a load reads them (`null`: unreadable, no hint): the key a later `write` uses.
     * With `read`, the hint stored under that key is read and returned (`null` on a miss or for an entry without tokens).
     */
    async loaded(
        spec: EntrySpec,
        css: string | null,
        read: boolean
    ): Promise<ThemeCss | null> {
        if (css === null) {
            this.#held.delete(spec.id)
            return null
        }
        const key = this.#keyOf(spec, css)
        const held = this.#held.get(spec.id)
        if (held !== undefined && sameKey(held.key, key) && !read)
            return held.theme
        // A key not read is taken for a miss: a stale hint under it costs one reload, and the next write replaces it.
        const stored = read
            ? await this.#store.read(ProjectionHintRecord, key)
            : undefined
        const theme = stored?.theme ?? null
        this.#held.set(spec.id, { key, theme })
        return theme
    }

    /** Stores `theme` as the entry's hint when it differs from the one the store holds; nothing before a load. */
    async write(spec: EntrySpec, theme: ThemeCss | null): Promise<void> {
        const held = this.#held.get(spec.id)
        if (held === undefined || sameTheme(held.theme, theme)) return
        await this.#store.write(ProjectionHintRecord, held.key, { theme })
        held.theme = theme
    }

    /** Whether `write` would store something. */
    pending(spec: EntrySpec, theme: ThemeCss | null): boolean {
        const held = this.#held.get(spec.id)
        return (
            this.#store.writable &&
            held !== undefined &&
            !sameTheme(held.theme, theme)
        )
    }

    #keyOf(spec: EntrySpec, css: string): HintKey {
        const relative = (file: string) =>
            path.relative(this.#root, file).split(path.sep).join('/')
        return {
            entry: spec.id,
            config: hashObject({
                sources: spec.sources,
                exclude: spec.exclude,
                files: spec.files?.map(relative) ?? null,
                autoSource: spec.tailwindAutoSource,
                packages: spec.packages ?? null,
                trust: spec.trust ?? null,
            }),
            css: relative(spec.css),
            bytes: sha256(css),
        }
    }
}

const sameKey = (left: HintKey, right: HintKey): boolean =>
    left.entry === right.entry &&
    left.config === right.config &&
    left.css === right.css &&
    left.bytes === right.bytes

const sameTheme = (left: ThemeCss | null, right: ThemeCss | null): boolean =>
    left === null || right === null
        ? left === right
        : left.tailwind === right.tailwind && left.values === right.values
