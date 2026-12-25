import fs from 'node:fs/promises'
import path from 'node:path'
import { SourceText } from '@tailwind-x/frontend'
import {
    compareUtf8,
    nearestName,
    ownValue,
    type TailwindHost,
} from '@tailwind-x/model'
import type {
    EntryPipeline,
    EntryRevision,
    EntrySpec,
} from '../pipeline/entry_pipeline.ts'
import { scanText } from '../pipeline/scan_text.ts'
import { StageClock } from '../pipeline/stage_clock.ts'
import { SourceFiles } from '../project/source_files.ts'

/** Why a class is, or is not, in an entry's CSS (integrations guide, `tx check --explain`). */
export type ExplainReason =
    | 'tx-style'
    | 'raw-class'
    | 'source-directive'
    | 'css-entry'
    | 'not-a-class'
    | 'unavailable'
    | 'other-entry'
    | 'not-found'

export interface ClassOrigin {
    /** Project-relative. */
    readonly file: string
    readonly line: number
    readonly column: number
    readonly reason: ExplainReason
}

export interface ClassExplanation {
    readonly entryId: string
    readonly candidate: string
    readonly emitted: boolean
    readonly reason: ExplainReason
    readonly nearest?: string
    readonly otherEntries?: readonly string[]
    readonly origins: readonly ClassOrigin[]
}

/**
 * The answers of `tx check --explain`, decided by the session from a committed revision. A TX style's
 * origins are its evidence rows. A scanned class's origins are the files whose own scan yields it: modules by their
 * scan text (`scanText`: the style expressions the compile owns blanked), other files as Oxide reads them. Files the entry's `include` admits are `raw-class`; those a CSS
 * `@source` adds are `source-directive`. A class the CSS has with no file is `@source inline()`, also
 * `source-directive`. A class Tailwind does not take gets its reason and the nearest class from the host.
 */
export class ClassExplainer {
    readonly #root: string
    readonly #host: TailwindHost
    readonly #pipeline: EntryPipeline
    readonly #files: SourceFiles

    constructor(root: string, host: TailwindHost, pipeline: EntryPipeline) {
        this.#root = root
        this.#host = host
        this.#pipeline = pipeline
        this.#files = new SourceFiles(root)
    }

    async explain(
        entries: readonly { spec: EntrySpec; revision: EntryRevision }[],
        candidates: readonly string[]
    ): Promise<ClassExplanation[]> {
        const out: ClassExplanation[] = []
        for (const { spec, revision } of entries) {
            const clock = new StageClock()
            await this.#pipeline.knowledge(spec, clock)
            const answers = (
                await this.#pipeline.hostFacts([...candidates], clock, {
                    suggest: true,
                })
            ).result.answers
            for (const candidate of candidates) {
                const answer = ownValue(answers, candidate)
                const base = { entryId: spec.id, candidate }
                if (!answer?.ok) {
                    const nearest =
                        answer?.nearest[0]?.candidate ??
                        nearestClass(candidate, revision)
                    out.push({
                        ...base,
                        emitted: false,
                        reason: answer?.unavailable
                            ? 'unavailable'
                            : 'not-a-class',
                        ...(nearest === null ? {} : { nearest }),
                        origins: [],
                    })
                    continue
                }
                out.push(
                    await this.#explainOne(spec, revision, entries, candidate)
                )
            }
        }
        return out
    }

    async #explainOne(
        spec: EntrySpec,
        revision: EntryRevision,
        entries: readonly { spec: EntrySpec; revision: EntryRevision }[],
        candidate: string
    ): Promise<ClassExplanation> {
        const base = { entryId: spec.id, candidate }
        const emitted = revision.candidates.includes(candidate)
        if (revision.program.candidates.includes(candidate))
            return {
                ...base,
                emitted,
                reason: 'tx-style',
                origins: this.#styleOrigins(revision, candidate),
            }
        if (spec.cssCandidates.includes(candidate))
            return { ...base, emitted, reason: 'css-entry', origins: [] }
        if (emitted) {
            const origins = await this.#scanOrigins(spec, revision, candidate)
            const reason = origins.some(
                (origin) => origin.reason === 'raw-class'
            )
                ? 'raw-class'
                : 'source-directive'
            return { ...base, emitted, reason, origins }
        }
        const others = entries
            .filter(
                (other) =>
                    other.spec.id !== spec.id &&
                    other.revision.candidates.includes(candidate)
            )
            .map((other) => other.spec.id)
            .sort(compareUtf8)
        return others.length > 0
            ? {
                  ...base,
                  emitted,
                  reason: 'other-entry',
                  otherEntries: others,
                  origins: [],
              }
            : { ...base, emitted, reason: 'not-found', origins: [] }
    }

    #styleOrigins(revision: EntryRevision, candidate: string): ClassOrigin[] {
        const origins: ClassOrigin[] = []
        for (const program of revision.program.files.values())
            for (const row of program.evidence)
                if (row.candidate === candidate) {
                    const text = revision.texts.get(row.source.module) ?? ''
                    const at = new SourceText(text).position(
                        row.value?.range[0] ?? row.source.range[0]
                    )
                    origins.push({
                        file: this.#relative(row.source.module),
                        line: at.line,
                        column: at.column,
                        reason: 'tx-style',
                    })
                }
        return dedupe(origins)
    }

    /** The entry's files whose own scan yields the class, with the first place its text holds it. */
    async #scanOrigins(
        spec: EntrySpec,
        revision: EntryRevision,
        candidate: string
    ): Promise<ClassOrigin[]> {
        const admitted = new Set(
            spec.files ??
                (await this.#files.match(
                    spec.sources,
                    spec.exclude,
                    `entries.${spec.id}`
                ))
        )
        const origins: ClassOrigin[] = []
        const consider = async (
            file: string,
            text: string,
            scanned: string,
            scan: () => Promise<readonly string[]>
        ) => {
            const offset = scanned.indexOf(candidate)
            if (offset < 0 || !(await scan()).includes(candidate)) return
            const at = new SourceText(text).position(offset)
            origins.push({
                file: this.#relative(file),
                line: at.line,
                column: at.column,
                reason: admitted.has(file) ? 'raw-class' : 'source-directive',
            })
        }
        for (const [file, analysis] of revision.modules) {
            const scanned = scanText(
                analysis,
                revision.texts.get(file),
                revision.program.files.get(file)?.owned
            )
            await consider(
                file,
                revision.texts.get(file) ?? '',
                scanned,
                async () =>
                    (
                        await this.#host.scan(
                            this.#root,
                            [],
                            [
                                {
                                    content: scanned,
                                    extension: path.extname(file).slice(1),
                                },
                            ]
                        )
                    ).result.candidates
            )
        }
        for (const file of revision.others) {
            const text = await fs.readFile(file, 'utf8').catch(() => '')
            await consider(
                file,
                text,
                text,
                async () =>
                    (await this.#host.scan(this.#root, [file], [])).result
                        .candidates
            )
        }
        return origins.sort(
            (left, right) =>
                compareUtf8(left.file, right.file) || left.line - right.line
        )
    }

    #relative(file: string): string {
        return path.relative(this.#root, file).split(path.sep).join('/')
    }
}

/** The catalogue class nearest to a class Tailwind does not take, its variants kept (`md:bgg-red-500` → `md:bg-red-500`). */
function nearestClass(
    candidate: string,
    revision: EntryRevision
): string | null {
    const at = candidate.lastIndexOf(':')
    const variants = candidate.slice(0, at + 1)
    const nearest = nearestName(
        candidate.slice(at + 1),
        revision.summary.classes.map((entry) => entry.name)
    )
    return nearest === undefined ? null : `${variants}${nearest}`
}

function dedupe(origins: ClassOrigin[]): ClassOrigin[] {
    const seen = new Set<string>()
    return origins
        .filter((origin) => {
            const key = `${origin.file}:${origin.line}:${origin.column}`
            if (seen.has(key)) return false
            seen.add(key)
            return true
        })
        .sort(
            (left, right) =>
                compareUtf8(left.file, right.file) ||
                left.line - right.line ||
                left.column - right.column
        )
}
