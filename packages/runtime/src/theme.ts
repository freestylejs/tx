/**
 * The run-time half of themes (tokens-and-themes guide "Theme application"): a Theme Family applies a mode, a
 * Theme Override its id, both as attributes the generated projection's selectors read. Everything else about a theme
 * is compiled into CSS.
 */

export type ResidualThemeMode = 'light' | 'dark' | 'system'

export interface ResidualThemeFamily {
    readonly defaultMode: ResidualThemeMode
    /** `{ "data-tx-mode": mode }` (the default mode when omitted); an unknown mode throws TX1261. */
    attrs(mode?: string): { readonly 'data-tx-mode': ResidualThemeMode }
}

export interface ResidualThemeOverride {
    /** `{ "data-tx-theme-override": id }`. */
    attrs(): { readonly 'data-tx-theme-override': string }
}

/** A Theme Family's residual: `tx.createTheme(...)` becomes `themeFamily(defaultMode)`. */
export function themeFamily(
    defaultMode: ResidualThemeMode
): ResidualThemeFamily {
    return {
        defaultMode,
        attrs(mode: string = defaultMode) {
            if (mode !== 'light' && mode !== 'dark' && mode !== 'system')
                throw new Error(
                    `TX1261: theme mode is "light", "dark" or "system", not ${JSON.stringify(mode)}`
                )
            return { 'data-tx-mode': mode }
        },
    }
}

/** A Theme Override's residual: `tx.createThemeOverride(...)` becomes `themeOverride(id)`. */
export function themeOverride(id: string): ResidualThemeOverride {
    const attributes = { 'data-tx-theme-override': id } as const
    return { attrs: () => attributes }
}
