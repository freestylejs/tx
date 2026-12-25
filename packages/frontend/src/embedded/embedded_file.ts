/**
 * An embedded file owns its executable regions. Each script is parsed separately at file offsets; the
 * module and instance scopes are related by visibility, not by concatenating their source text.
 */
import path from 'node:path/posix'
import type { AnalysisDiagnostics } from '../analysis/diagnostics.ts'
import { SourceText } from '../source_text.ts'
import type { EmbeddedFormat, EmbeddedRegions, ScriptRegion } from './format.ts'
import { ASTRO } from './astro.ts'
import type { FacadeScan } from '../analysis/facade.ts'
import type { Scope } from '../scope/scope.ts'
import { GuardReader } from './guard_reader.ts'
import { MDX } from './mdx.ts'
import { SVELTE } from './svelte.ts'
import { VUE } from './vue.ts'

const FORMATS: ReadonlyMap<string, EmbeddedFormat> = new Map(
    [VUE, SVELTE, ASTRO, MDX].map((format) => [format.extension, format])
)

/** The extensions of the embedded frontends: `.vue`, `.svelte`, `.astro`, `.mdx`. */
export const EMBEDDED_EXTENSIONS: readonly string[] = [...FORMATS.keys()]

export interface EmbeddedScript {
    readonly region: ScriptRegion
    readonly parseName: string
    readonly source: SourceText
}

export class EmbeddedFile {
    readonly format: EmbeddedFormat
    readonly regions: EmbeddedRegions
    readonly #fileName: string
    readonly #text: string

    private constructor(
        fileName: string,
        text: string,
        format: EmbeddedFormat
    ) {
        this.format = format
        this.#text = text
        this.regions = format.regions(text)
        this.#fileName = fileName
    }

    /** The embedded view of `fileName`, or `null` for a plain module. */
    static of(fileName: string, text: string): EmbeddedFile | null {
        const format = FORMATS.get(path.extname(fileName.replaceAll('\\', '/')))
        return format ? new EmbeddedFile(fileName, text, format) : null
    }

    /** Each region retains its own language and offsets; no script can supply syntax to another. */
    scripts(): readonly EmbeddedScript[] {
        return this.regions.scripts.map((region) => ({
            region,
            parseName: `${this.#fileName}.${region.language}`,
            source: new SourceText(
                this.#text
                    .slice(0, region.start)
                    .replace(/[^\r\n\u2028\u2029]/gu, (character) =>
                        ' '.repeat(character.length)
                    ) + this.#text.slice(region.start, region.end)
            ),
        }))
    }

    /** TX1504 for each form the regions leave out (`<script src>`, a `lang` TX does not parse, an open frontmatter). */
    reportIssues(diagnostics: AnalysisDiagnostics): void {
        for (const issue of this.regions.issues)
            diagnostics.report(
                'TX1504',
                [issue.range.start, issue.range.end],
                issue.message,
                { suggestedResolution: issue.suggestedResolution }
            )
    }

    /**
     * TX1501 for a facade use outside supported script regions, including imports local to excluded programs.
     * With no supported script region, the diagnostic is TX1504.
     */
    reportUses(
        diagnostics: AnalysisDiagnostics,
        scope: Scope,
        facade: FacadeScan
    ): void {
        const scripted = this.regions.scripts.length > 0
        const guardExpressions = !scripted || facade.locals.length > 0
        const where = this.format.scriptName
        const reader = new GuardReader(
            this.#text,
            scope,
            (symbol) => facade.hasBinding(symbol),
            scripted
        )
        for (const guard of this.regions.guards) {
            if (!guardExpressions && guard.kind !== 'statements') continue
            for (const { start: at, end } of reader.uses(guard)) {
                const name = this.#text.slice(at, end)
                diagnostics.report(
                    scripted ? 'TX1501' : 'TX1504',
                    [at, end],
                    scripted
                        ? `${name} is used outside the ${where} of ${path.basename(this.#fileName)}: TX compiles and blanks only the ${where}`
                        : `${name} is used in a file with no ${where}: TX compiles only code in a ${where}`,
                    {
                        suggestedResolution: `Compute the value in the ${where} (const card = tx.className(styles.card)) and use that binding here.`,
                    }
                )
            }
        }
    }

    /**
     * Where a module-level import statement joins the file: in the region whose code runs once per module (Vue
     * `<script>`, Svelte's module script) when there is one, else the first; `null` with no script region.
     */
    importSite(statement: string): { offset: number; text: string } | null {
        const scripts = this.regions.scripts
        const region = scripts.find((item) => item.moduleLevel) ?? scripts[0]
        return region
            ? this.format.importSite(this.#text, region, statement)
            : null
    }
}

/** The import site of `fileName` for `statement`, or `null` for a plain module (whose imports go at its end). */
export function embeddedImportSite(
    fileName: string,
    text: string,
    statement: string
): { offset: number; text: string } | null {
    return EmbeddedFile.of(fileName, text)?.importSite(statement) ?? null
}
