/**
 * Spellings through the real compiler: generated modules with one style per line, so a diagnostic's line names the pair
 * it rejects, and the classes the built entry's CSS holds.
 */
import fs from 'node:fs'
import path from 'node:path'
import { isBlocking, type TxDiagnostic } from '@tailwind-x/model'
import type { Session } from '../../../session.ts'
import { pairId } from './comparison.ts'

export interface Pair {
    readonly key: string
    readonly spelling: string
}

export interface CompiledModules {
    /** `pairId` of each pair the compiler rejected → its first diagnostic. */
    readonly rejected: ReadonlyMap<string, string>
    /** Each rejected alias → its first diagnostic. */
    readonly rejectedAliases: ReadonlyMap<string, string>
    /** Each alias → the variant segment its class has in the CSS. */
    readonly segments: ReadonlyMap<string, string>
    /** Every class the entry's CSS has a rule for. */
    readonly emitted: ReadonlySet<string>
}

const HEADER = `import { tx } from '@tailwind-x/core'\n`

const moduleOf = (styles: readonly string[]): string =>
    HEADER +
    styles
        .map((style, at) => `export const s${at} = tx.style({ ${style} })\n`)
        .join('')

const q = (text: string) => JSON.stringify(text)

/** The classes a stylesheet selects, unescaped. */
export function classesOf(css: string): Set<string> {
    const classes = new Set<string>()
    for (const [, escaped = ''] of css.matchAll(
        /\.((?:\\[0-9a-fA-F]{1,6}\s?|\\.|[\w-]|[\u{80}-\u{10ffff}])+)/gu
    ))
        classes.add(
            escaped.replace(
                /\\(?:([0-9a-fA-F]{1,6})\s?|(.))/gu,
                (
                    _all,
                    hex: string | undefined,
                    character: string | undefined
                ) =>
                    hex === undefined
                        ? (character ?? '')
                        : String.fromCodePoint(Number.parseInt(hex, 16))
            )
        )
    return classes
}

const aliasClass = (prefix: string, at: number) => `${prefix}[order:${at + 1}]`

/** Compiles every pair and every alias in `root`, the session's project. */
export async function compileModules(
    session: Session,
    entry: string,
    prefix: string,
    pairs: readonly Pair[],
    aliases: readonly string[]
): Promise<CompiledModules> {
    const files = {
        pairs: path.join(session.root, 'src/offered_pairs.ts'),
        aliases: path.join(session.root, 'src/offered_aliases.ts'),
    }
    fs.writeFileSync(
        files.pairs,
        moduleOf(pairs.map(({ key, spelling }) => `${q(key)}: ${q(spelling)}`))
    )
    fs.writeFileSync(
        files.aliases,
        moduleOf(
            aliases.map(
                (alias, at) =>
                    `${q(alias)}: { order: ${q(aliasClass(prefix, at))} }`
            )
        )
    )
    const revision = await session.build()
    const blocking = revision.diagnostics.filter(isBlocking)
    const rejected = new Map<string, string>()
    const rejectedAliases = new Map<string, string>()
    const stray: TxDiagnostic[] = []
    const textOf = (diagnostic: TxDiagnostic) =>
        `${diagnostic.code} ${diagnostic.message}`
    for (const diagnostic of blocking) {
        // Line 1 is the import; each style is one line.
        const at = (diagnostic.location?.line ?? 0) - 2
        const pair = pairs[at]
        const alias = aliases[at]
        if (diagnostic.location?.file === files.pairs && pair !== undefined) {
            const id = pairId(pair.key, pair.spelling)
            if (!rejected.has(id)) rejected.set(id, textOf(diagnostic))
        } else if (
            diagnostic.location?.file === files.aliases &&
            alias !== undefined
        ) {
            if (!rejectedAliases.has(alias))
                rejectedAliases.set(alias, textOf(diagnostic))
        } else stray.push(diagnostic)
    }
    if (stray.length > 0)
        throw new Error(
            `the fixture itself does not build: ${stray.map(textOf).join('; ')}`
        )
    const emitted = classesOf(revision.entries.get(entry)?.css ?? '')
    return {
        rejected,
        rejectedAliases,
        segments: aliasSegments(emitted, prefix, aliases),
        emitted,
    }
}

/** `hover:[order:3]` in the CSS: the third alias's segment is `hover`. */
function aliasSegments(
    emitted: ReadonlySet<string>,
    prefix: string,
    aliases: readonly string[]
): Map<string, string> {
    const segments = new Map<string, string>()
    for (const name of emitted) {
        const match = /^(.+):\[order:(\d+)\]$/u.exec(
            name.startsWith(prefix) ? name.slice(prefix.length) : name
        )
        const alias = match === null ? undefined : aliases[Number(match[2]) - 1]
        if (match?.[1] !== undefined && alias !== undefined)
            segments.set(alias, match[1])
    }
    return segments
}
