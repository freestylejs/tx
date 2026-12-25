import { realpathSync } from 'node:fs'
import path from 'node:path'
import type { TxDiagnostic } from '@tailwind-x/model'

/**
 * What a report may carry about a machine (integrations guide, "Output formats"): project-relative POSIX paths, no
 * absolute path and no stack trace.
 */

/** A project-relative POSIX path; the root itself is `.`. */
export function relativeFile(root: string, file: string): string {
    const relative = path.relative(root, path.resolve(root, file))
    return relative === '' ? '.' : relative.split(path.sep).join('/')
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/**
 * `text` with every absolute path inside the project written relative to it, under both spellings of the root (as
 * given and resolved). The root itself becomes `./`.
 */
export function portableText(text: string, root: string): string {
    const spellings = new Set([path.resolve(root)])
    try {
        spellings.add(realpathSync(root))
    } catch {
        // A root that does not exist has only the spelling it was given.
    }
    let result = text
    // Longer spellings first, so a root inside another is not cut short.
    for (const spelling of [...spellings].sort((a, b) => b.length - a.length))
        result = result.replace(
            new RegExp(
                `${escape(spelling)}(?:[\\\\/]([^\\s'"\`,;:)]*)|(?=$|[\\s'"\`,;:).]))`,
                'gu'
            ),
            (_all, rest: string | undefined) =>
                rest ? rest.split(path.sep).join('/') : './'
        )
    return result
}

const isAbsoluteLike = (value: string) =>
    path.isAbsolute(value) || /^[A-Za-z]:[\\/]/u.test(value)

/** The diagnostic fields a JSON report carries in `details`, each a string or a list of strings. */
const FIELDS = [
    'propertyPath',
    'variantPath',
    'candidate',
    'key',
    'tokenPath',
    'namespace',
    'themeId',
] as const

/** Fields of `details` a report keeps: names, never ranges, stacks or paths. */
const DETAIL_KEYS = ['variable', 'root', 'cssOwner'] as const

const portable = (value: unknown): value is string | readonly string[] =>
    (typeof value === 'string' && !isAbsoluteLike(value)) ||
    (Array.isArray(value) &&
        value.every(
            (item) => typeof item === 'string' && !isAbsoluteLike(item)
        ))

/** A diagnostic's structured details for a report, or `undefined` when it has none to give. */
export function portableDetails(
    diagnostic: TxDiagnostic
): Readonly<Record<string, string | readonly string[]>> | undefined {
    const out: Record<string, string | readonly string[]> = {}
    for (const field of FIELDS) {
        const value = diagnostic[field]
        if (portable(value)) out[field] = value
    }
    for (const key of DETAIL_KEYS) {
        const value = diagnostic.details?.[key]
        if (portable(value)) out[key] = value
    }
    return Object.keys(out).length > 0 ? out : undefined
}
