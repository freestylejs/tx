import type { ClassExplanation, ExplainReason } from '@tailwind-x/session'
import { relativeFile } from './portable.ts'

export type { ClassExplanation, ExplainReason }

/**
 * `tx check --explain <class>` (integrations guide, "Why is (or isn't) my class in the CSS?"): the CLI renders the
 * session's answers; the session decides them.
 */

/** The reasons that put a class in an entry's CSS: an origin has one of these. */
export type OriginReason = Extract<
    ExplainReason,
    'tx-style' | 'raw-class' | 'source-directive' | 'css-entry'
>

/** At most this many origins per entry are listed; `originCount` counts them all. */
export const ORIGIN_LIMIT = 20

export interface ExplainOrigin {
    readonly kind: OriginReason
    readonly location: {
        readonly file: string
        readonly line?: number
        readonly column?: number
    }
}

/** One entry's answer as the report carries it (the schema's `explain[].entries[]`). */
export interface ExplainEntryAnswer {
    readonly id: string
    readonly emitted: boolean
    readonly reason: ExplainReason
    readonly hostScope: 'superset'
    readonly origins: readonly ExplainOrigin[]
    readonly originCount: number
    readonly nearest: string | null
    readonly otherEntries?: readonly string[]
}

/** One class, every entry's answer (the schema's `explain[]`). */
export interface ExplainAnswer {
    readonly class: string
    readonly canonical: string | null
    readonly entries: readonly ExplainEntryAnswer[]
}

const ORIGIN_KINDS: ReadonlySet<string> = new Set<OriginReason>([
    'tx-style',
    'raw-class',
    'source-directive',
    'css-entry',
])

/** The session's answers, per asked class in the order asked, then per entry in the session's order. */
export function explainAnswers(
    classes: readonly string[],
    explanations: readonly ClassExplanation[],
    root: string
): ExplainAnswer[] {
    return [...new Set(classes)].map((name) => ({
        class: name,
        canonical:
            explanations.find((item) => item.candidate === name)?.candidate ??
            null,
        entries: explanations
            .filter((item) => item.candidate === name)
            .map((item) => entryAnswer(item, root)),
    }))
}

function entryAnswer(item: ClassExplanation, root: string): ExplainEntryAnswer {
    const origins = item.origins
        .filter((origin) => ORIGIN_KINDS.has(origin.reason))
        .map((origin): ExplainOrigin => ({
            kind: origin.reason as OriginReason,
            location:
                origin.line > 0
                    ? {
                          file: relativeFile(root, origin.file),
                          line: origin.line,
                          column: Math.max(1, origin.column),
                      }
                    : { file: relativeFile(root, origin.file) },
        }))
    return {
        id: item.entryId,
        emitted: item.emitted,
        reason: item.reason,
        hostScope: 'superset',
        origins: origins.slice(0, ORIGIN_LIMIT),
        originCount: origins.length,
        nearest: item.nearest ?? null,
        ...(item.reason === 'other-entry'
            ? { otherEntries: item.otherEntries ?? [] }
            : {}),
    }
}

/** `emitted (raw-class, superset)`, `not emitted (not-a-class; nearest bg-blue-500)`, … */
export function explainSummary(entry: ExplainEntryAnswer): string {
    if (entry.emitted) return `emitted (${entry.reason}, ${entry.hostScope})`
    if (entry.reason === 'not-a-class' || entry.reason === 'unavailable')
        return `not emitted (${entry.reason}${entry.nearest ? `; nearest ${entry.nearest}` : ''})`
    if (entry.reason === 'other-entry')
        return `not emitted (other-entry: ${(entry.otherEntries ?? []).join(', ')})`
    return `not emitted (${entry.reason})`
}

/** The line grammar: one note per class and entry, then one note per origin at its place. */
export function explainLines(answers: readonly ExplainAnswer[]): string[] {
    const lines: string[] = []
    for (const answer of answers)
        for (const entry of answer.entries) {
            lines.push(
                `tx: note: explain ${answer.class} in ${entry.id}: ${explainSummary(entry)}`
            )
            for (const origin of entry.origins) {
                const { file, line, column } = origin.location
                const at =
                    line === undefined ? file : `${file}:${line}:${column}`
                lines.push(`${at}: note: ${answer.class} ${origin.kind}`)
            }
            if (entry.originCount > entry.origins.length)
                lines.push(
                    `tx: note: ${entry.originCount - entry.origins.length} more`
                )
        }
    return lines
}

/** The note when `--explain` has no answer because the check has errors. */
export function explainSkippedNote(entries: readonly string[]): string {
    const reason =
        entries.length === 0
            ? 'the check failed'
            : entries.length === 1
              ? `entry ${entries[0]} has errors`
              : `entries ${entries.join(', ')} have errors`
    return `explain skipped: ${reason}`
}
