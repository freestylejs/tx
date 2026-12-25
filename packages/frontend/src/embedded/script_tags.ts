/**
 * The `<script>` elements of an SFC (Vue, Svelte): each body is module code in the language its `lang` names. A
 * `src` script or a `lang` TX does not parse is TX1504.
 */
import {
    type RegionIssue,
    type ScriptRegion,
    scriptLanguage,
} from './format.ts'
import { attributeOf, type TagMatch } from './markup_scanner.ts'

export interface ScriptTags {
    readonly scripts: readonly ScriptRegion[]
    readonly issues: readonly RegionIssue[]
}

/** `label` and `moduleLevel` of one `<script>` from its attributes. */
export type ScriptKind = (attributes: string) => {
    readonly label: string
    readonly moduleLevel: boolean
}

export function scriptTags(
    framework: string,
    kind: ScriptKind,
    tags: readonly TagMatch[]
): ScriptTags {
    const scripts: ScriptRegion[] = []
    const issues: RegionIssue[] = []
    for (const tag of tags) {
        if (attributeOf(tag.attributes, 'src') !== null) {
            issues.push({
                range: tag.whole,
                message: `A ${framework} <script src> is not analyzed: TX reads only a script written in the file`,
                suggestedResolution:
                    'Move the code into the <script> block, or import the module from it.',
            })
            continue
        }
        const lang = attributeOf(tag.attributes, 'lang')
        const language = scriptLanguage(lang)
        if (language === null) {
            issues.push({
                range: tag.whole,
                message: `A ${framework} <script lang="${String(lang)}"> is not analyzed: TX reads ts, tsx, js and jsx`,
                suggestedResolution:
                    'Write the script in TypeScript or JavaScript (lang="ts").',
            })
            continue
        }
        scripts.push({ ...tag.body, language, ...kind(tag.attributes) })
    }
    return { scripts, issues }
}
