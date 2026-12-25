/**
 * Compiler ⇔ types case tables (I8): per authoring form, modules of accepted writes and one module per rejection. A
 * rejection module the types can express holds exactly one `// @ts-expect-error` line, on the write the compiler
 * reports, and names the compiler's codes; one they cannot (`buildOnly`, with the reason) holds none. A write only the
 * types can reject (a run-time value's type) names no code and gives its reason in `typesOnly`. The recorded-types
 * test checks the types; the live test checks the same modules through the real session (its diagnostics) and the
 * real prepared types (TypeScript).
 */
export interface Rejection {
    /** The module, under `src/`. */
    readonly file: string
    /** The compiler's codes for it, all on one line. */
    readonly codes: readonly string[]
    readonly source: string
    /** The line the compiler reports, when it is not the one after the directive: a text on that line. */
    readonly reportedAt?: string
    /** A text on the reported line whose first character the diagnostic's column names (1-based), when the range matters. */
    readonly columnAt?: string
    /** Why the types accept this write; the build alone rejects it. */
    readonly buildOnly?: string
    /** Why only the types reject this write (its `codes` are empty): the compiler cannot see it. */
    readonly typesOnly?: string
    /**
     * The documented rejection the compiler does not make yet: the request to the compiler's owner. Until it lands the
     * module compiles clean and only the types reject it; the live test fails once the compiler rejects it, so the
     * field is removed then.
     */
    readonly pending?: string
    /** The Tailwind edges whose compiler rejects it; on the others it compiles clean. Default: every edge. */
    readonly onlyOn?: readonly string[]
    /** Other modules the case needs (one outside the entry's `include`, say), by project path. */
    readonly extra?: Readonly<Record<string, string>>
}

export interface FormCases {
    readonly accepted: Readonly<Record<string, string>>
    readonly rejected: readonly Rejection[]
    /** The modules declare the token entry (`token_entry.ts`): the recorded test reads the token entry's types. */
    readonly tokens?: boolean
}

export const IMPORT = "import { tx } from '@tailwind-x/core'\n"

/** The 1-based line of `source` the compiler reports for `rejection`. */
export function reportedLine(rejection: Rejection): number {
    const lines = rejection.source.split('\n')
    const marker = rejection.reportedAt
    if (marker !== undefined)
        return lines.findIndex((text) => text.includes(marker)) + 1
    return lines.findIndex((text) => text.includes('@ts-expect-error')) + 2
}

/** The 1-based column `rejection.columnAt` names on its reported line, or `undefined`. */
export function reportedColumn(rejection: Rejection): number | undefined {
    if (rejection.columnAt === undefined) return undefined
    const text = rejection.source.split('\n')[reportedLine(rejection) - 1]!
    return text.indexOf(rejection.columnAt) + 1
}

/** A rejection the types express: `prelude`, then the directive and `write` as `export const out = …`. */
export function typed(
    file: string,
    codes: readonly string[],
    prelude: string,
    write: string,
    reportedAt?: string
): Rejection {
    return {
        file,
        codes,
        source: `${prelude}// @ts-expect-error ${codes.length > 0 ? codes.join(', ') : 'types only'}\nexport const out = ${write}\n`,
        ...(reportedAt === undefined ? {} : { reportedAt }),
    }
}

/** Every module of `cases`, as `{ path: text }`, with `@tailwind-x/core` replaced by `specifier`. */
export function formFiles(
    cases: FormCases,
    specifier = '@tailwind-x/core'
): Record<string, string> {
    const files: Record<string, string> = { ...cases.accepted }
    for (const rejected of cases.rejected) {
        Object.assign(files, rejected.extra)
        files[rejected.file] = rejected.source
    }
    for (const [file, text] of Object.entries(files))
        files[file] = text.replaceAll(
            "from '@tailwind-x/core'",
            `from '${specifier}'`
        )
    return files
}
