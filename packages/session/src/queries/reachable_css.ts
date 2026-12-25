import path from 'node:path'
import { compareUtf8 } from '@tailwind-x/model'
import type {
    EntryPipeline,
    EntryRevision,
    EntrySpec,
} from '../pipeline/entry_pipeline.ts'
import { StageClock } from '../pipeline/stage_clock.ts'

/**
 * An entry's CSS when only some modules ship (architecture §10, the session's `reachableCss`): the entry built over
 * the import closure of those modules, as a session given only those files (`sourceFiles`) builds it, with the entry's
 * `@source` files and `cssCandidates` as always. It commits nothing and writes nothing. The pipeline forgets its state
 * afterwards, so the next run of the full entry reloads it rather than reusing anything this build settled.
 */
export class ReachableCss {
    readonly #root: string
    readonly #pipeline: EntryPipeline
    readonly #now: (() => number) | undefined

    constructor(root: string, pipeline: EntryPipeline, now?: () => number) {
        this.#root = root
        this.#pipeline = pipeline
        this.#now = now
    }

    async css(
        spec: EntrySpec,
        committed: EntryRevision,
        modules: readonly string[]
    ): Promise<string> {
        const files = importClosure(
            committed,
            modules.map((module) => path.resolve(this.#root, module))
        )
        try {
            const revision = await this.#pipeline.run(
                { ...spec, files },
                new StageClock(this.#now)
            )
            return revision.css
        } finally {
            this.#pipeline.reset()
        }
    }
}

/** `modules` and every project module they import, through the committed revision's resolved imports, UTF-8 order. */
export function importClosure(
    committed: EntryRevision,
    modules: readonly string[]
): string[] {
    const seen = new Set<string>()
    const pending = [...modules]
    for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
        if (seen.has(file)) continue
        seen.add(file)
        for (const target of committed.links.get(file)?.values() ?? [])
            if (
                target !== null &&
                committed.texts.has(target) &&
                !seen.has(target)
            )
                pending.push(target)
    }
    return [...seen].sort(compareUtf8)
}
