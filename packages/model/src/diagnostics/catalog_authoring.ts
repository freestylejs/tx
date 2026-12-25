import type { TxDiagnosticCatalogEntry } from './entry.ts'

/** TX10xx static authoring rules; TX11xx variants and conditions. */
export const AUTHORING_DIAGNOSTICS = {
    TX1001: {
        code: 'TX1001',
        title: 'Dynamic utility value',
        summary:
            'A compile-time TX declaration received a runtime expression, an empty array, or an invalid argument shape instead of a static value.',
        causes: [
            'A style property or utilities array uses a function parameter, runtime variable, or template string interpolation.',
            "A key's value names a const that holds classes (const ring = ['ring-2'] as const, then boxShadow: ring): a key's value is written in place; share classes through a style spread into the others.",
            'A property candidate array or utilities array is empty.',
            'A leaf in tx.defineTokens({...}) holds a string or number value instead of tx.token().',
            'A dynamic variable binding (variable.set(...)) was passed to tx.compose() or tx.className() instead of tx.props().',
            'tx.defineStyleContract, tx.css.variable, tx.css.raw, or tx.member was called with missing or non-static arguments.',
        ],
        fix: 'Use static string literals in style and token declarations. For runtime values such as percentages or coordinates, declare a variable with tx.css.variable() and bind it in tx.props().',
        example: {
            wrong: `const styles = tx.create({\n  bar: { width: \`w-[\${percent}%]\` },\n})`,
            right: `const progress = tx.css.variable('width', { name: 'progress' })\nconst styles = tx.create({\n  bar: { width: progress.ref },\n})\n// <div {...tx.props(styles.bar, progress.set(\`\${percent}%\`))} />`,
        },
        guide: 'docs/guides/styling.md#dynamic-values',
    },

    TX1002: {
        code: 'TX1002',
        title: 'Unsupported spread',
        summary:
            'A style object spread a value that is not a style written as an object (tx.style, a tx.create member, contract.style) of this project, or a TX call received a spread argument.',
        causes: [
            'A style object spread a tx.compose() result, a recipe call, a whole tx.create() result, or a style of a linked package ({ ...tx.compose(a, b) }).',
            'A style object spread a plain object, `as const` or not, or a run-time value: only a style written with tx.style({...}), a tx.create member or contract.style({...}) is read at build time.',
            'A spread argument (...args) was passed to a compile-time TX method call, or tx.create() spread a value among its named styles.',
        ],
        fix: "To share fields, write them once with tx.style({...}) (or a tx.create member, or contract.style) and spread that style where they belong, at any path: tx.style({ ...base, color: '…' }) or { $hover: { ...base } }; a key written after the spread replaces the spread one. To combine finished styles, or a linked package's styles, pass them to tx.props(a, b), tx.className(a, b) or tx.compose(a, b).",
        example: {
            wrong: `const base = { padding: 'p-4' } as const\nconst card = tx.style({ ...base, color: 'text-gray-900' })`,
            right: `const base = tx.style({ padding: 'p-4' })\nconst card = tx.style({ ...base, color: 'text-gray-900' })`,
        },
        guide: 'docs/guides/styling.md#sharing-styles',
    },

    TX1003: {
        code: 'TX1003',
        title: 'Non-module-scope TX marker',
        summary:
            'A compile-time TX declaration (such as tx.create, tx.style, tx.recipe, tx.defineTokens, tx.createTheme, or contract.style) was not declared as a top-level named const, or ran in a file no entry compiles.',
        causes: [
            'tx.create(), tx.style(), tx.recipe(), tx.defineTokens(), tx.createTheme(), or contract.style() was called inside a component, function, or JSX expression.',
            'A TX declaration was default-exported (export default tx.create(...)) or destructured (const { a } = tx.create(...)) instead of bound to a top-level const.',
            'A Style Contract was passed around as a runtime value, accessed through a namespace import, or called inline inside tx.props(contract.style({...})).',
            "tx.css.raw() or tx.member() was written outside a key's value (export const brand = tx.css.raw('bg-[#123]')), or tx.token() or a theme helper outside a token tree or theme values.",
            'A file that imports and calls tailwind-x is not matched by any entry include pattern in tx.config.ts.',
        ],
        fix: 'Bind every compile-time TX declaration to a top-level const (and use named exports), and ensure the file is matched by your entry include patterns in tx.config.ts.',
        example: {
            wrong: `export function Button() {\n  const button = tx.style({ padding: 'p-4' })\n  return <button {...tx.props(button)} />\n}`,
            right: `const button = tx.style({ padding: 'p-4' })\n\nexport function Button() {\n  return <button {...tx.props(button)} />\n}`,
        },
        guide: 'docs/guides/styling.md#what-a-contract-allows',
    },

    TX1004: {
        code: 'TX1004',
        title: 'Unsupported computed property or unknown key',
        summary:
            'A style, token, or theme object used an unsupported computed property key, or accessed a property or token path that does not exist.',
        causes: [
            'A computed property key [expr] in a style object is not a tx.condition(...) marker.',
            'A style or theme referenced a token path or namespace that does not exist on the Token Contract (such as tokens.color.missing).',
            'Code accessed a style handle name that does not exist on a tx.create() sheet.',
            't.native.<namespace>["name"] bracket lookup was used instead of the function call form t.native.<namespace>("name").',
        ],
        fix: 'Use static property names for style, token, and theme keys, use tx.condition("...") for custom variant keys, and check that referenced token and style names exist.',
        example: {
            wrong: `const styles = tx.create({\n  card: {\n    ['&:hover']: { opacity: 'opacity-80' },\n  },\n})`,
            right: `const onHover = tx.condition('[&:hover]')\nconst styles = tx.create({\n  card: {\n    [onHover]: { opacity: 'opacity-80' },\n  },\n})`,
        },
        guide: 'docs/guides/styling.md#variants',
    },

    TX1005: {
        code: 'TX1005',
        title: 'Cyclic static dependency',
        summary:
            'Two or more static declarations, enums, or source modules that TX evaluates at build time depend on each other in a cycle.',
        causes: [
            'Module A imports a TX declaration from module B while module B imports a TX declaration from module A.',
            'A top-level const or enum used inside a TX declaration references itself directly or through another const.',
            'A style spreads itself, directly or through another style it spreads (const a = tx.style({ ...b }) with const b = tx.style({ ...a })).',
        ],
        fix: 'Break the cycle by moving shared tokens or styles into a separate module that neither side imports back, and by spreading a shared style into the others, never back.',
        guide: 'docs/guides/styling.md#passing-styles-around',
    },

    TX1006: {
        code: 'TX1006',
        title: 'Unsupported TX binding or argument',
        summary:
            'The tx facade or a Style Contract was imported or called in an unsupported way, or a recipe or tx.compose() call received a plain object instead of a style handle.',
        causes: [
            'A recipe variant or base was written as a plain style object ({ color: "text-white" }) instead of wrapped in tx.style({ color: "text-white" }).',
            'tx was imported as a default or namespace import, re-exported, or had a method extracted (const { style } = tx) instead of called as tx.style(...).',
            'An unknown method was called on tx or on a Style Contract (which only exposes .style()).',
            'A module imported TX values from two different entries, or tried to compose an uncertified value imported from a linked package.',
        ],
        fix: 'Import { tx } by name from "@tailwind-x/core" (or "@tailwind-x/core/entries/<id>"), call tx.<method>(...) directly, and wrap inline recipe styles in tx.style({...}).',
        example: {
            wrong: `const badge = tx.recipe({\n  variants: {\n    tone: {\n      info: { backgroundColor: 'bg-blue-600' },\n    },\n  },\n})`,
            right: `const badge = tx.recipe({\n  variants: {\n    tone: {\n      info: tx.style({ backgroundColor: 'bg-blue-600' }),\n    },\n  },\n})`,
        },
        guide: 'docs/guides/styling.md#recipes-and-slots',
    },

    TX1007: {
        code: 'TX1007',
        title: 'Arbitrary function call',
        summary:
            'A compile-time TX declaration called a JavaScript function or tagged template that cannot be evaluated at build time.',
        causes: [
            'A helper function call was placed inside tx.create(), tx.style(), tx.defineTokens(), or tx.createTheme().',
            'A tagged template other than tx.css.cssValue`...` was used inside a TX declaration.',
            'The second argument to tx.createTheme(tokens, (t) => ({...})) is not a synchronous single-parameter arrow function returning an object literal.',
        ],
        fix: 'Keep compile-time TX declarations free of runtime function calls. Compute dynamic values outside TX declarations and pass them through tx.css.variable() or recipe arguments.',
        example: {
            wrong: `const styles = tx.create({\n  box: { padding: getPadding() },\n})`,
            right: `const styles = tx.create({\n  box: { padding: 'p-4' },\n})`,
        },
        guide: 'docs/guides/styling.md#typed-styles',
    },

    TX1101: {
        code: 'TX1101',
        title: 'Unknown variant',
        summary:
            'A variant key (such as $hover) or tx.condition() segment is not recognized by your project Tailwind installation or conflicts with an existing variant.',
        causes: [
            'A variant key in a style object has a typo (for example $hovr instead of $hover) or is not defined in your CSS entry.',
            'A selector or variant segment passed to tx.condition("...") is not valid in your installed Tailwind version.',
        ],
        fix: 'Use a generated variant key such as $hover, $focusVisible, $md, or $dark, pass a valid single Tailwind variant segment to tx.condition("..."), or declare the custom variant in your CSS entry.',
        example: {
            wrong: `const box = tx.style({\n  $hovr: { opacity: 'opacity-80' },\n})`,
            right: `const box = tx.style({\n  $hover: { opacity: 'opacity-80' },\n})`,
        },
        guide: 'docs/guides/styling.md#variants',
    },

    TX1102: {
        code: 'TX1102',
        title: 'Multiple segments passed to tx.condition',
        summary:
            'tx.condition() was called with an empty string, multiple arguments, or a compound variant containing a top-level colon.',
        causes: [
            'A compound variant path such as "md:hover" was passed to a single tx.condition("md:hover") call.',
            'tx.condition() was called with an empty string "" or with zero or more than one argument.',
        ],
        fix: 'Pass a single non-empty variant segment to each tx.condition() call, and nest objects when combining multiple conditions.',
        example: {
            wrong: `const cond = tx.condition('md:hover')\nconst box = tx.style({ [cond]: { opacity: 'opacity-80' } })`,
            right: `const box = tx.style({\n  $md: {\n    $hover: { opacity: 'opacity-80' },\n  },\n})`,
        },
        guide: 'docs/guides/styling.md#variants',
    },

    TX1103: {
        code: 'TX1103',
        title: 'Invalid variant composition',
        summary:
            'A nested combination of variants cannot be composed into a valid Tailwind rule.',
        causes: [
            'Variants were nested in an order or combination that Tailwind rejects when building the composed candidate.',
        ],
        fix: 'Nest variants in the order Tailwind expects (for example breakpoint outside state: $md: { $hover: ... }).',
        guide: 'docs/guides/styling.md#variants',
        reserved:
            'Reserved in the TX110x variant range; variant and candidate rejections report TX1101 or TX1201',
    },

    TX1104: {
        code: 'TX1104',
        title: 'Missing target capability metadata',
        summary:
            'A variant has no target-element metadata to prove which element it styles.',
        causes: [
            'A custom variant was used in a context that requires knowing whether the variant styles the element itself or another element.',
        ],
        fix: 'Use a built-in Tailwind variant or one your CSS entry declares with @custom-variant.',
        guide: 'docs/guides/styling.md#variants',
        reserved:
            'Reserved in the TX110x variant range; uncertified contract variants report TX1105',
    },

    TX1105: {
        code: 'TX1105',
        title: 'Opaque variant rejected by contract',
        summary:
            'A Style Contract value used a variant whose target element cannot be verified by the compiler.',
        causes: [
            'A contract.style({...}) call used a custom or arbitrary variant whose selector effect is opaque or global.',
        ],
        fix: 'Use standard state, responsive, media, container, or theme variants ($hover, $focusVisible, $md, $dark) in contract.style({...}), or move the custom selector into the component implementation.',
        guide: 'docs/guides/styling.md#what-a-contract-allows',
    },

    TX1106: {
        code: 'TX1106',
        title: 'Generated dark condition mismatch',
        summary:
            'The dark-mode variant condition in the compiled entry does not match the condition generated for its root Theme Family.',
        causes: [
            'The entry dark variant selector drifted from the root Theme Family mode selector.',
        ],
        fix: 'Run tx prepare or rebuild the entry so the theme projection and dark variant condition are generated together.',
        guide: 'docs/guides/tokens-and-themes.md#generated-projection',
        reserved:
            'Reserved in the TX110x variant range; dark-condition drift is reported as TX1268 or TX1706',
    },

    TX1107: {
        code: 'TX1107',
        title: 'Whitespace in tx.condition segment',
        summary:
            'tx.condition() received a variant segment containing whitespace, which splits the emitted HTML class attribute into separate tokens so the rule never matches.',
        causes: [
            'An arbitrary variant passed to tx.condition("...") used a literal space inside brackets (for example "[& .child::after]") instead of Tailwind underscore spacing.',
            'A condition segment had leading, trailing, or embedded whitespace characters.',
        ],
        fix: 'Write Tailwind underscore spacing (_) for spaces inside arbitrary variants (for example "[&_.child::after]") and remove leading or trailing whitespace.',
        example: {
            wrong: `const after = tx.condition('[& .prop-token::after]')\nconst box = tx.style({ [after]: { opacity: 'opacity-80' } })`,
            right: `const after = tx.condition('[&_.prop-token::after]')\nconst box = tx.style({ [after]: { opacity: 'opacity-80' } })`,
        },
        guide: 'docs/guides/styling.md#variants',
    },
} as const satisfies Readonly<Record<string, TxDiagnosticCatalogEntry>>
