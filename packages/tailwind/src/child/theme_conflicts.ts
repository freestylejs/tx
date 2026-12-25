/**
 * What the project's own stylesheets do against the entry's theme projection, found where their bytes are:
 * an `@theme` variable a token also declares (TX1257: the projection, appended last, would win silently), and a
 * `@custom-variant dark`, which the projection's mode condition replaces (TX1268). Tailwind's own stylesheets are not
 * the project's: a token that replaces a Tailwind default (`override: "tailwind-default"`) is no duplicate.
 */
import type { ThemeConflicts, ThemeCss } from '@tailwind-x/model'
import { cssOutline } from './css_outline.ts'

/** One stylesheet of the project, absolute path and text. */
export interface UserStylesheet {
    readonly file: string
    readonly text: string
}

export function themeConflicts(
    theme: ThemeCss,
    stylesheets: readonly UserStylesheet[]
): ThemeConflicts {
    const projection = cssOutline(theme.tailwind)
    const tokens = new Set(projection.themeVariables.map(({ name }) => name))
    const replacesDark = projection.customVariants.some(
        ({ name }) => name === 'dark'
    )
    const duplicates: ThemeConflicts['duplicates'][number][] = []
    let darkVariant: ThemeConflicts['darkVariant'] = null
    for (const { file, text } of stylesheets) {
        const outline = cssOutline(text)
        for (const { name, line, column } of outline.themeVariables)
            if (tokens.has(name))
                duplicates.push({ variable: name, file, line, column })
        if (replacesDark && darkVariant === null) {
            const dark = outline.customVariants.find(
                ({ name }) => name === 'dark'
            )
            if (dark)
                darkVariant = { file, line: dark.line, column: dark.column }
        }
    }
    return { duplicates, darkVariant }
}

/** No conflicts: an entry loaded without a projection. */
export const NO_THEME_CONFLICTS: ThemeConflicts = {
    duplicates: [],
    darkVariant: null,
}
