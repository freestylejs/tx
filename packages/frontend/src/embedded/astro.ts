/**
 * Astro components: the frontmatter (`---` … `---` at the top) is module code, in TypeScript. The markup's `{…}`
 * expressions and the bodies of `<script>` elements (client scripts Astro bundles separately) are places TX may not
 * appear in. `<style>` is CSS.
 */
import type {
    EmbeddedFormat,
    EmbeddedRegions,
    GuardRegion,
    RegionIssue,
} from './format.ts'
import {
    braceExpressions,
    executableScript,
    type TextRegion,
} from './markup_scanner.ts'

export const ASTRO: EmbeddedFormat = {
    extension: '.astro',
    scriptName: 'frontmatter',
    regions(text: string): EmbeddedRegions {
        const issues: RegionIssue[] = []
        const opening = /^\s*---[^\S\n]*\r?\n/u.exec(text)
        let fence: TextRegion | null = null
        const scripts = []
        if (opening) {
            const start = opening[0].length
            const close = /\r?\n---[^\S\n]*(?:\r?\n|$)/u.exec(
                text.slice(start - 1)
            )
            if (close) {
                const end = start - 1 + close.index
                scripts.push({
                    start,
                    end,
                    language: 'ts' as const,
                    label: 'frontmatter',
                    moduleLevel: true,
                })
                fence = {
                    start: 0,
                    end: start - 1 + close.index + close[0].length,
                }
            } else
                issues.push({
                    range: { start: 0, end: opening[0].length },
                    message:
                        'The frontmatter is not closed: no --- line ends it',
                    suggestedResolution:
                        'End the frontmatter with a line of three dashes (---).',
                })
        }
        const clientScripts: GuardRegion[] = []
        const expressions = braceExpressions(text, fence ? [fence] : [], {
            onRawTag(tag) {
                if (executableScript(tag))
                    clientScripts.push({ ...tag.body, kind: 'statements' })
            },
        })
        return { scripts, guards: [...expressions, ...clientScripts], issues }
    },
    importSite: (_text, region, statement) => ({
        offset: region.end,
        text: `\n${statement}`,
    }),
}
