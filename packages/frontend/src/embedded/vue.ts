/**
 * Vue single-file components: module script and setup script have distinct lexical environments.
 * Only template directives and interpolations are executable markup expressions.
 */
import {
    beforeClosingTag,
    type EmbeddedFormat,
    type EmbeddedRegions,
} from './format.ts'
import { attributeOf } from './markup_scanner.ts'
import { scriptTags } from './script_tags.ts'
import { vueMarkup } from './vue_markup.ts'

export const VUE: EmbeddedFormat = {
    extension: '.vue',
    scriptName: '<script>',
    regions(text: string): EmbeddedRegions {
        const markup = vueMarkup(text)
        const { scripts, issues } = scriptTags(
            'Vue',
            (attributes) => {
                const setup = attributeOf(attributes, 'setup') !== null
                return {
                    label: setup ? 'script-setup' : 'script',
                    moduleLevel: !setup,
                }
            },
            markup.scripts
        )
        return { scripts, guards: markup.guards, issues }
    },
    importSite: (_text, region, statement) =>
        beforeClosingTag(region, statement),
}
