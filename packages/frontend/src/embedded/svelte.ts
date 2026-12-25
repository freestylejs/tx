/**
 * Svelte components: the instance `<script>` and the module script (`context="module"`, Svelte 5's `module`) are
 * module code; every `{…}` of the markup (blocks, attributes, text) is an expression TX may not appear in. `<style>`
 * is CSS.
 */
import {
    beforeClosingTag,
    type EmbeddedFormat,
    type EmbeddedRegions,
} from './format.ts'
import { attributeOf } from './markup_scanner.ts'
import { svelteMarkup } from './svelte_markup.ts'
import { scriptTags } from './script_tags.ts'

export const SVELTE: EmbeddedFormat = {
    extension: '.svelte',
    scriptName: '<script>',
    regions(text: string): EmbeddedRegions {
        const markup = svelteMarkup(text)
        const { scripts, issues } = scriptTags(
            'Svelte',
            (attributes) => {
                const module =
                    attributeOf(attributes, 'module') !== null ||
                    attributeOf(attributes, 'context') === 'module'
                return {
                    label: module ? 'module-script' : 'instance-script',
                    moduleLevel: module,
                }
            },
            markup.scripts
        )
        return { scripts, guards: markup.guards, issues }
    },
    importSite: (_text, region, statement) =>
        beforeClosingTag(region, statement),
}
