import type {
    ClassLiteral,
    Range,
    ThemeScalar,
    ThemeValue,
    ThemeValues,
    TokenGroup,
    TokenLeaf,
} from '@tailwind-x/frontend'
import type {
    PortableThemeScalar,
    PortableThemeValue,
    PortableThemeValues,
    PortableTokenGroup,
    PortableTokenLeaf,
} from '@tailwind-x/model'

/**
 * Portable definitions read back as the frontend's IR: a package's token tree and theme values become
 * the `tx.defineTokens()` tree and `tx.createTheme()` values the theme pass already checks, with no source range. A
 * token path stays a builder path (`t.color.brand`), read in the family's own contract.
 */
const NOWHERE: Range = [0, 0]

const literal = (value: string): ClassLiteral => ({ value, range: NOWHERE })

export function tokenGroupIR(group: PortableTokenGroup): TokenGroup {
    return {
        kind: 'group',
        range: NOWHERE,
        entries: group.entries.map((entry) => ({
            name: literal(entry.name),
            value: tokenNodeIR(entry.value),
            range: NOWHERE,
        })),
    }
}

function tokenNodeIR(
    node: PortableTokenGroup | PortableTokenLeaf
): TokenGroup | TokenLeaf {
    return node.kind === 'group'
        ? tokenGroupIR(node)
        : { kind: 'token', override: node.override, range: NOWHERE }
}

export function themeValuesIR(values: PortableThemeValues): ThemeValues {
    return {
        kind: 'values',
        range: NOWHERE,
        entries: values.entries.map((entry) => ({
            name: literal(entry.name),
            value: themeValueIR(entry.value),
            range: NOWHERE,
        })),
    }
}

function themeValueIR(value: PortableThemeValue): ThemeValue {
    switch (value.kind) {
        case 'values':
            return themeValuesIR(value)
        case 'pair':
            return {
                kind: 'pair',
                light: scalarIR(value.light),
                dark: scalarIR(value.dark),
                range: NOWHERE,
            }
        default:
            return scalarIR(value)
    }
}

function scalarIR(scalar: PortableThemeScalar): ThemeScalar {
    switch (scalar.kind) {
        case 'literal':
            return { kind: 'literal', value: scalar.value, range: NOWHERE }
        case 'token':
            return { kind: 'token', path: scalar.path, range: NOWHERE }
        case 'native':
            return {
                kind: 'native',
                namespace: literal(scalar.namespace),
                name: literal(scalar.name),
                range: NOWHERE,
            }
        case 'cssValue':
            return {
                kind: 'cssValue',
                quasis: scalar.quasis,
                refs: scalar.refs.map(scalarIR),
                range: NOWHERE,
            }
        case 'shadow':
            return {
                kind: 'shadow',
                layers: scalar.layers.map(literal),
                range: NOWHERE,
            }
        case 'cubicBezier':
            return { kind: 'cubicBezier', args: scalar.args, range: NOWHERE }
        case 'family':
            return {
                kind: 'family',
                fonts: scalar.fonts.map(literal),
                range: NOWHERE,
            }
        case 'animation':
            return {
                kind: 'animation',
                value: literal(scalar.value),
                keyframes: scalar.keyframes.map((step) => ({
                    selector: literal(step.selector),
                    declarations: step.declarations.map((declaration) => ({
                        property: literal(declaration.property),
                        value: literal(declaration.value),
                    })),
                })),
                range: NOWHERE,
            }
    }
}
