import { tx } from '@tailwind-x/core'
import { cases } from './confluence_cases.js'
import { libTheme } from './design.js'

// The library's rendered output for every confluence case; `loud` selects the dynamic override at run time.
export function confluenceProps(loud: boolean) {
    return {
        important: tx.props(cases.important),
        arbitraryValue: tx.props(cases.arbitraryValue),
        arbitraryModifier: tx.props(cases.arbitraryModifier),
        arbitraryVariant: tx.props(cases.arbitraryVariant),
        compound: tx.props(cases.compound),
        customVariant: tx.props(cases.customVariant),
        dynamic: tx.props(cases.dynamicBase, loud && cases.dynamicOverride),
        overlap: tx.props(cases.overlap),
    }
}

export { brandProps } from './brand_view.js'

/** The library root's own precompiled attributes for `mode`. */
export function libThemeAttrs(mode: 'light' | 'dark' | 'system') {
    return libTheme.attrs(mode)
}
