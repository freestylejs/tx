/**
 * An embedded frontend (architecture §10.3: Vue, Svelte, Astro, MDX): a file whose module code lives in regions of a
 * framework's markup. A format names the script regions (each parsed at file offsets),
 * the regions that are expressions TX may not appear in, and how a module-level import joins its code.
 */
import type { TextRegion } from './markup_scanner.ts'

export type ScriptLanguage = 'ts' | 'tsx' | 'js' | 'jsx'

/** Module code of the file: a `<script>` body, Astro's frontmatter, MDX's ESM prelude. */
export interface ScriptRegion extends TextRegion {
    readonly language: ScriptLanguage
    /** `script`, `script-setup`, `module-script`, `instance-script`, `frontmatter`, `esm-prelude`. */
    readonly label: string
    /** Whether its code runs once per module (Vue `<script>`, Svelte `module`): the first place for an import. */
    readonly moduleLevel: boolean
}

/** A form TX does not read (`<script src>`, an unknown `lang`, an unclosed frontmatter): TX1504 at `range`. */
export interface RegionIssue {
    readonly range: TextRegion
    readonly message: string
    readonly suggestedResolution: string
}

/** A render scope and its binding patterns, in file coordinates. */
export interface TemplateScope {
    readonly parent: TemplateScope | undefined
    readonly parameters: readonly TextRegion[]
}

/** An expression inherits the script scope through its own template environment. */
export interface GuardRegion extends TextRegion {
    readonly scope?: TemplateScope | undefined
    readonly kind?: 'parameters' | 'statements'
}

export interface EmbeddedRegions {
    readonly scripts: readonly ScriptRegion[]
    /** Template and markup expressions: a `tx` use there is TX1501. */
    readonly guards: readonly GuardRegion[]
    readonly issues: readonly RegionIssue[]
}

export interface EmbeddedFormat {
    /** `.vue`, `.svelte`, `.astro`, `.mdx`. */
    readonly extension: string
    /** How the diagnostics name the module code: `<script>`, `frontmatter`, `ESM block`. */
    readonly scriptName: string
    regions(text: string): EmbeddedRegions
    /** Where and how a module-level `statement` joins `region`, the region chosen for it. */
    importSite(
        text: string,
        region: ScriptRegion,
        statement: string
    ): { readonly offset: number; readonly text: string }
}

/** The language of a `lang` attribute, `null` for one TX does not parse. */
export function scriptLanguage(
    lang: string | true | null
): ScriptLanguage | null {
    if (lang === null || lang === true) return 'js'
    switch (lang.toLowerCase()) {
        case 'ts':
        case 'typescript':
            return 'ts'
        case 'tsx':
            return 'tsx'
        case 'js':
        case 'javascript':
            return 'js'
        case 'jsx':
            return 'jsx'
        default:
            return null
    }
}

/** Before a `</script>`: the statement on its own line. */
export function beforeClosingTag(
    region: ScriptRegion,
    statement: string
): { offset: number; text: string } {
    return { offset: region.end, text: `\n${statement}\n` }
}
