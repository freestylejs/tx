import type { TxDiagnosticCatalogEntry } from './entry.ts'

/** TX12xx utilities, authoring keys, tokens and themes. */
export const KEYS_DIAGNOSTICS = {
    TX1201: {
        code: 'TX1201',
        title: 'Unknown utility',
        summary:
            'A style value contains multiple space-separated classes in one string, is empty, or is not a valid Tailwind utility.',
        causes: [
            'Multiple classes were written in one string with spaces (such as padding: "px-4 py-2" or display: "flex items-center").',
            'tx.css.raw("") was called with an empty string.',
            'A candidate in utilities or tx.css.raw() was rejected by the Tailwind parser.',
            'A plain CSS value such as "1rem" was used instead of a class, or a class omitted the prefix configured in the CSS entry.',
        ],
        fix: 'Write Tailwind utilities instead of plain CSS values (padding: "p-4" or "p-[1rem]"). Include the configured prefix, such as "tw:p-4" for prefix(tw). Put each utility under its key, or pass an array of single utilities: padding: ["px-4", "py-2"].',
        example: {
            wrong: `const box = tx.style({\n  padding: 'px-4 py-2',\n})`,
            right: `const box = tx.style({\n  padding: ['px-4', 'py-2'],\n})`,
        },
        guide: 'docs/guides/styling.md#property-candidate-bundles',
    },

    TX1202: {
        code: 'TX1202',
        title: 'Utility unavailable in entry',
        summary:
            'A utility has a valid Tailwind class shape, but your entry Tailwind configuration and theme emit no CSS for it.',
        causes: [
            'The utility has a typo in its scale or theme name (such as "p-banana" or "bg-nonexistent").',
            'The utility references a custom token or @theme variable that is defined in another entry or not yet declared.',
            'tx.css.variable() was called with an empty variable name.',
        ],
        fix: 'Use a utility name from your entry Tailwind catalog (check the suggested nearest class), or declare the missing token in tx.defineTokens() or @theme in the entry CSS.',
        example: {
            wrong: `const box = tx.style({\n  backgroundColor: 'bg-brand-999',\n})`,
            right: `const box = tx.style({\n  backgroundColor: 'bg-blue-600',\n})`,
        },
        guide: 'docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities',
    },

    TX1203: {
        code: 'TX1203',
        title: 'Class written under the wrong key',
        summary:
            'A Tailwind class, token, tx.css.variable() or tx.member() value was written under a key it does not belong to. Every class has exactly one key: a native CSS property in CSS-in-JS spelling, with any direction kept in the class. A class that sets one property has that key; one that sets several has the shorthand that covers them, or else its first property (the first one its value sets, for a class with a value).',
        causes: [
            'A class was written under the key of another property: "border-2" sets border-width and belongs to borderWidth, not border; "items-center" belongs to alignItems, not placeItems; "ring-2" sets box-shadow and belongs to boxShadow.',
            'A class that sets several properties was written under one that is not its key: "size-4" sets width and height and belongs to width, its first property, not height.',
            'A class that styles another element was written under another key: "placeholder-gray-400" sets color on ::placeholder and belongs to color; "space-x-4" sets the children\'s margin and belongs to margin; "divide-y" belongs to borderWidth.',
            'A token, tx.css.variable() or tx.member() value materialized a class that lands in another key.',
            'tx.member(property, value) named a property that is not a directional property of the key it is written under (such as paddingTop under margin), or named the key itself.',
        ],
        fix: 'Write the class under the key the message names: "size-4 sets width and height; its key is its first property: write it under width", "ring-2 sets box-shadow; write it under boxShadow", "placeholder-gray-400 sets color on ::placeholder; write it under color", "border-2 sets border-width; write it under borderWidth". Aim tx.member() at a directional property of the enclosing key, such as paddingInline under padding.',
        example: {
            wrong: `const icon = tx.style({\n  height: 'size-4',\n  border: 'border-2',\n})`,
            right: `const icon = tx.style({\n  width: 'size-4',\n  borderWidth: 'border-2',\n})`,
        },
        guide: 'docs/guides/styling.md#keys',
    },

    TX1204: {
        code: 'TX1204',
        title: 'Class belongs to a key, or key has no variable template',
        summary:
            'A class whose key is not utilities was written under utilities, or a tx.css.variable() was written under a key no root of which takes a dynamic value. The utilities field holds only the group and peer markers and the classes that set no CSS property, such as [--card-gap:12px] where nothing reads --card-gap.',
        causes: [
            'A class with a key was written in utilities: "p-4" belongs to padding, "size-4" to width, "truncate" to overflow, "sr-only" to position, "antialiased" to WebkitFontSmoothing, and "space-x-4" to margin.',
            'tx.css.variable() was written under a key whose utility has no dynamic template, so no class can carry the variable.',
        ],
        fix: 'Write the class under the key the message names (padding: "p-4", width: "size-4", overflow: "truncate", WebkitFontSmoothing: "antialiased"), and keep utilities for group and peer markers and classes that set no CSS property. Give tx.css.variable() a key one of whose utility roots takes a value.',
        example: {
            wrong: `const box = tx.style({\n  utilities: ['p-4', 'truncate'],\n})`,
            right: `const box = tx.style({\n  padding: 'p-4',\n  overflow: 'truncate',\n})`,
        },
        guide: 'docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities',
    },

    TX1205: {
        code: 'TX1205',
        title: 'Group or peer marker under a variant',
        summary:
            'A group or peer marker ("group", "peer", "group/name", "peer/name") was placed inside a variant block or given a variant prefix.',
        causes: [
            'A marker such as "group" or "peer" was written inside $hover, $md, or another variant object.',
            'A variant prefix was attached to a marker string (such as "hover:group").',
        ],
        fix: 'Place "group" and "peer" markers in utilities at the top level of the parent style, and use $groupHover or $peerFocus on the target element.',
        example: {
            wrong: `const parent = tx.style({\n  $hover: { utilities: 'group' },\n})`,
            right: `const parent = tx.style({\n  utilities: 'group',\n})`,
        },
        guide: 'docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities',
    },

    TX1206: {
        code: 'TX1206',
        title: 'Inconsistent key metadata from the Tailwind install',
        summary:
            'The knowledge TX derived from the resolved Tailwind install is inconsistent: a class it lists has no key, or a key names a property the class does not set. TX derives this knowledge itself, so the install changed while TX was reading it.',
        causes: [
            'tailwindcss, a plugin or a file it reads changed in node_modules while TX was reading it.',
        ],
        fix: 'Run the command again: TX reloads Tailwind when its files change. If it persists, run tx build --no-cache and report it with the Tailwind version.',
    },

    TX1208: {
        code: 'TX1208',
        title: 'Direct arbitrary literal disabled',
        summary:
            'An arbitrary Tailwind value, property, or modifier (such as "p-[1rem]" or "bg-[#fff]") was used while strict.disableArbitraryLiteral is enabled.',
        causes: [
            'strict.disableArbitraryLiteral is set to true in tx.config.ts and a style used a bracketed arbitrary utility directly.',
        ],
        fix: 'Replace the arbitrary literal with a design token or catalog utility, wrap intentional one-off escapes in tx.css.raw("..."), or set strict.disableArbitraryLiteral: false in tx.config.ts.',
        example: {
            wrong: `const box = tx.style({\n  backgroundColor: 'bg-[#123456]',\n})`,
            right: `const box = tx.style({\n  backgroundColor: tx.css.raw('bg-[#123456]'),\n})`,
        },
        guide: 'docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities',
    },

    TX1209: {
        code: 'TX1209',
        title: 'Not an authoring key',
        summary:
            "A property name in a style object or in a Style Contract's keys is not a key. The keys are the native CSS properties in CSS-in-JS spelling, with each directional property folded into its direction group, and utilities. There are no Tailwind-made keys.",
        causes: [
            'A directional property was used as a key, such as paddingTop, top or borderTop. Direction stays in the class, under the direction group: padding: "pt-2", inset: "top-0", border for the side shorthands.',
            'A name that is no CSS property was used as a key, such as marginX (write margin: "mx-4"), or a name of no CSS property such as shadow, ring, size, space, divideWidth, placeholderColor or fontSmoothing (write boxShadow: "shadow-sm", width: "size-4", margin: "space-x-4", borderWidth: "divide-y", color: "placeholder-gray-400", WebkitFontSmoothing: "antialiased").',
            'A key name has a typo (such as paddng instead of padding), or a variant name was written without its leading $.',
        ],
        fix: 'For a directional property, use the key the message names ("paddingTop" is not a key: write its classes under padding). For a name of no CSS property, use the property the class sets. The class keeps its direction: padding: "pt-2", margin: "mx-4", inset: "top-0".',
        example: {
            wrong: `const box = tx.style({\n  paddingTop: 'pt-2',\n  marginX: 'mx-4',\n})`,
            right: `const box = tx.style({\n  padding: 'pt-2',\n  margin: 'mx-4',\n})`,
        },
        guide: 'docs/guides/styling.md#keys',
    },

    TX1211: {
        code: 'TX1211',
        title: 'Bundle sets a longhand twice',
        summary:
            'Two classes of one array value (a bundle) set the same CSS longhand to different values. A bundle is one unordered write, so its result would depend on an order it does not have. Only a bundle is checked: the fields of one style apply in the order they are written and never collide.',
        causes: [
            'A bundle holds two classes that compete on one longhand, such as padding: ["p-4", "p-2"] or padding: ["ps-4", "pl-2"].',
            'A bundle refines a shorthand with a narrower class that cannot win the cascade, such as padding: ["p-4!", "pt-2"].',
            'A utilities array holds two classes that set one longhand to different values.',
        ],
        fix: 'Keep one of the two classes, or refine a shorthand with a narrower class that wins the cascade, such as padding: ["p-4", "pt-2"]. To let one class replace another, write it in a later style: a later write wins (tx.props(base, override)).',
        example: {
            wrong: `const box = tx.style({\n  padding: ['p-4', 'p-2'],\n})`,
            right: `const box = tx.style({\n  padding: ['p-4', 'pt-2'],\n})`,
        },
        guide: 'docs/guides/styling.md#property-candidate-bundles',
    },

    TX1212: {
        code: 'TX1212',
        title: 'Field has no effect',
        summary:
            'A field written in a style object is removed entirely by a later field of the same object: the fields of one style apply in the order they are written, and the later one sets everything the earlier one sets. This is an information note; it never fails a build.',
        causes: [
            'A field is followed by a field whose class also sets every property it sets, such as alignItems: "items-start" followed by placeItems: "place-items-center", or height: "h-2" followed by width: "size-4".',
            'A field is followed by fields that together remove everything it sets, such as width: "size-4" followed by height: "h-2" and width: "w-8".',
        ],
        fix: 'Remove the field the message names, or write it after the later field it names if it should win there. Fields of a spread style are overridden silently and never reported: a style is spread to be overridden.',
        example: {
            wrong: `const row = tx.style({\n  alignItems: 'items-start',\n  placeItems: 'place-items-center',\n})`,
            right: `const row = tx.style({\n  placeItems: 'place-items-center',\n  alignItems: 'items-start',\n})`,
        },
        guide: 'docs/guides/styling.md#composition',
    },

    TX1213: {
        code: 'TX1213',
        title: 'Narrowing not certified',
        summary:
            "A later class only narrows an earlier one, but the installed Tailwind's stylesheet order is not certified to let the later class win for that pair, so the earlier class is removed whole instead of kept beside it. The message names both classes. This is an information note; it never fails a build.",
        causes: [
            "The installed Tailwind's order does not place the later class after every catalog class of another key that covers it, or does not place the earlier class before every catalog class of another key that it covers, as can happen with a project @utility or a plugin utility.",
        ],
        fix: 'Nothing is required: the later class applies and the earlier one is removed, as for any shared write. To keep what the earlier class set beside the later class, write those properties under their own keys instead, such as justifyItems: "justify-items-center" with alignItems: "items-start" in place of placeItems: "place-items-center".',
        guide: 'docs/guides/styling.md#composition',
    },

    TX1214: {
        code: 'TX1214',
        title: 'Class not in the generated types',
        summary:
            'A class written as a plain string compiles under its key, but it cannot be listed from your Tailwind, so it is in no generated type: editors do not complete it and TypeScript rejects the string. The message names the class and the key. This is a warning; it never fails a build.',
        causes: [
            'A plugin or config registers the class in a way that cannot be listed, such as a matchUtilities() value that is not an enumerable property.',
        ],
        fix: 'Write the class as tx.css.raw("..."): it has the same type under every key, and the compiler still checks the class, its key and any Style Contract. Or register the value so that it can be listed (an enumerable property), and run tx prepare.',
        example: {
            wrong: `const card = tx.style({\n  filter: 'filter-haze',\n})`,
            right: `const card = tx.style({\n  filter: tx.css.raw('filter-haze'),\n})`,
        },
        guide: 'docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities',
    },

    TX1251: {
        code: 'TX1251',
        title: 'Unsupported Tailwind theme namespace',
        summary:
            'tx.defineTokens() or a linked package used a top-level token namespace that your installed Tailwind version does not expose, or a namespace group is not an object.',
        causes: [
            'A top-level key in tx.defineTokens() is plural or misspelled (such as colors instead of color, or space instead of spacing).',
            'A token namespace branch in tx.defineTokens() was assigned a primitive instead of a nested token object.',
        ],
        fix: 'Use a Tailwind v4 theme namespace supported by your installation (such as color, spacing, radius, font, text, fontWeight, tracking, leading, shadow, insetShadow, dropShadow, blur, ease, animate, breakpoint, container).',
        example: {
            wrong: `export const tokens = tx.defineTokens({\n  colors: { surface: tx.token() },\n})`,
            right: `export const tokens = tx.defineTokens({\n  color: { surface: tx.token() },\n})`,
        },
        guide: 'docs/guides/tokens-and-themes.md#token-contracts-define-shape-not-values',
    },

    TX1252: {
        code: 'TX1252',
        title: 'Incomplete theme',
        summary:
            'A Theme Family created with tx.createTheme() is missing one or more tokens from its Token Contract, or a token/theme declaration is empty or missing required arguments.',
        causes: [
            'A token added to tx.defineTokens() was not given a value in tx.createTheme().',
            'A Token Contract exists in the entry with no complete tx.createTheme() implementation.',
            'tx.defineTokens(), a nested token group, or tx.createThemeOverride() was given an empty object {}.',
            "tx.createThemeOverride() was given a Token Contract instead of the Theme Family tx.createTheme() returned (or tx.packageTokens(...) for a library's tokens).",
        ],
        fix: 'Provide a value for every token leaf of the Token Contract in tx.createTheme(), or use tx.createThemeOverride() when intentionally overriding only a subset of tokens.',
        example: {
            wrong: `const tokens = tx.defineTokens({\n  color: { surface: tx.token(), text: tx.token() },\n})\nexport const theme = tx.createTheme(tokens, {\n  color: { surface: '#ffffff' },\n})`,
            right: `const tokens = tx.defineTokens({\n  color: { surface: tx.token(), text: tx.token() },\n})\nexport const theme = tx.createTheme(tokens, {\n  color: { surface: '#ffffff', text: '#111827' },\n})`,
        },
        guide: 'docs/guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector',
    },

    TX1253: {
        code: 'TX1253',
        title: 'Unknown theme token',
        summary:
            'tx.createTheme() or tx.createThemeOverride() assigned a token key or namespace that is not declared in its Token Contract.',
        causes: [
            'A key in the theme values object has a typo (such as color.forground instead of color.foreground).',
            'A token was added to tx.createTheme() without first declaring it with tx.token() in tx.defineTokens().',
        ],
        fix: 'Rename the key to match the Token Contract (check the suggested nearest token name) or declare the new token in tx.defineTokens().',
        example: {
            wrong: `export const theme = tx.createTheme(tokens, {\n  color: { surface: '#ffffff', forground: '#111827' },\n})`,
            right: `export const theme = tx.createTheme(tokens, {\n  color: { surface: '#ffffff', foreground: '#111827' },\n})`,
        },
        guide: 'docs/guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector',
    },

    TX1254: {
        code: 'TX1254',
        title: 'Build-static token cannot depend on color mode',
        summary:
            'A token in a build-static or resource namespace (such as breakpoint, container, or animate) was assigned a [light, dark] mode tuple or derived from a mode-dependent token.',
        causes: [
            'A breakpoint, container, or animate token was given a [light, dark] array in tx.createTheme().',
            'A build-static token referenced another token whose value changes between light and dark modes.',
        ],
        fix: 'Assign a single mode-independent scalar value to breakpoint, container, and animate tokens.',
        example: {
            wrong: `export const theme = tx.createTheme(tokens, {\n  breakpoint: { md: ['48rem', '52rem'] },\n})`,
            right: `export const theme = tx.createTheme(tokens, {\n  breakpoint: { md: '48rem' },\n})`,
        },
        guide: 'docs/guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector',
    },

    TX1255: {
        code: 'TX1255',
        title: 'Invalid light/dark tuple',
        summary:
            'A token value array in tx.createTheme() or tx.createThemeOverride() does not have exactly two elements [light, dark].',
        causes: [
            'An array with one element or three or more elements was assigned to a token.',
            'An array of font families or shadow layers was passed directly instead of wrapped in { family: [...] } or tx.css.shadow([...]).',
        ],
        fix: 'Pass either a single shared value or a two-element [light, dark] tuple. For multi-layer shadows or font stacks, wrap them in tx.css.shadow([...]) or { family: [...] }.',
        example: {
            wrong: `export const theme = tx.createTheme(tokens, {\n  color: { surface: ['#ffffff'] },\n})`,
            right: `export const theme = tx.createTheme(tokens, {\n  color: { surface: ['#ffffff', '#111827'] },\n})`,
        },
        guide: 'docs/guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector',
    },

    TX1256: {
        code: 'TX1256',
        title: 'Token path normalization collision',
        summary:
            'Two token keys normalize to the same Tailwind CSS variable name, a token path starts with DEFAULT, or two Token Contracts share the same declaration identity.',
        causes: [
            'CamelCase and kebab-case sibling keys (such as controlX and control-x) normalize to the same --<namespace>-control-x variable.',
            'DEFAULT was used at the top level of a namespace (such as color.DEFAULT) instead of under a group (color.brand.DEFAULT).',
            'A token key contains only punctuation or characters that strip to an empty segment.',
        ],
        fix: 'Give each token a distinct normalized name (for example keep controlX and remove control-x) and use DEFAULT only inside a nested token group.',
        example: {
            wrong: `export const tokens = tx.defineTokens({\n  spacing: {\n    controlX: tx.token(),\n    'control-x': tx.token(),\n  },\n})`,
            right: `export const tokens = tx.defineTokens({\n  spacing: {\n    controlX: tx.token(),\n  },\n})`,
        },
        guide: 'docs/guides/tokens-and-themes.md#token-contracts-define-shape-not-values',
    },

    TX1257: {
        code: 'TX1257',
        title: 'Duplicate token authority',
        summary:
            'A CSS variable defined in your CSS @theme block has the same name as a token declared in tx.defineTokens().',
        causes: [
            'Both src/styles.css (@theme { --color-surface: ... }) and tx.defineTokens({ color: { surface: tx.token() } }) define the same --color-surface variable.',
        ],
        fix: 'Keep each design token in one place: remove the duplicate variable from the CSS @theme block and assign its value in tx.createTheme(), or remove it from tx.defineTokens().',
        guide: 'docs/guides/tokens-and-themes.md#generated-projection',
    },

    TX1258: {
        code: 'TX1258',
        title: 'Cyclic token dependency',
        summary:
            'Two or more derived tokens in tx.createTheme(tokens, (t) => ...) reference each other in a cycle in light or dark mode.',
        causes: [
            'Token A references t.<namespace>.B while token B references t.<namespace>.A in the same color mode.',
        ],
        fix: 'Break the cycle by giving one of the tokens a concrete CSS value or native primitive reference.',
        example: {
            wrong: `export const theme = tx.createTheme(tokens, (t) => ({\n  color: {\n    surface: t.color.panel,\n    panel: t.color.surface,\n  },\n}))`,
            right: `export const theme = tx.createTheme(tokens, (t) => ({\n  color: {\n    surface: '#ffffff',\n    panel: t.color.surface,\n  },\n}))`,
        },
        guide: 'docs/guides/tokens-and-themes.md#derived-tokens',
    },

    TX1259: {
        code: 'TX1259',
        title: 'Missing token reference',
        summary:
            'A style, derived theme value, theme override, or CLI inspection command referenced a token, Token Contract, or Theme Family that does not exist in the entry.',
        causes: [
            'A derived token or tx.css.cssValue`...` template referenced a token that is not part of the entry Token Contract.',
            'tx.createThemeOverride() or tx inspect-theme / tx inspect-token named a Theme Family or token path that does not exist in the entry.',
            'An entry defines a Theme Family or Theme Override whose Token Contract is not included in the entry.',
        ],
        fix: 'Reference a token declared in the entry Token Contract, ensure both the Token Contract and Theme Family are included in the entry, or check the token/theme name passed to tx inspect-token / tx inspect-theme.',
        guide: 'docs/guides/tokens-and-themes.md#derived-tokens',
    },

    TX1260: {
        code: 'TX1260',
        title: 'Missing or multiple root Theme Families',
        summary:
            'An entry that defines a Token Contract does not have a single unambiguous root Theme Family.',
        causes: [
            'tx.defineTokens() was declared in the entry, but no tx.createTheme() call creates a root Theme Family for it.',
            'More than one complete root Theme Family exists in the entry without a theme locator in tx.config.ts, or two complete Theme Families target the same Token Contract.',
        ],
        fix: 'Create one root Theme Family with tx.createTheme(tokens, ...). If an entry intentionally has a second complete family for another contract, pass { root: false } on the non-root family or set theme: "./path/to/theme.ts#exportName" in tx.config.ts.',
        example: {
            wrong: `export const first = tx.createTheme(tokens, { color: { surface: '#fff' } })\nexport const second = tx.createTheme(tokens, { color: { surface: '#000' } })`,
            right: `export const rootTheme = tx.createTheme(tokens, { color: { surface: ['#fff', '#000'] } })\nexport const altTheme = tx.createThemeOverride(rootTheme, { color: { surface: '#f5f5f5' } })`,
        },
        guide: 'docs/guides/tokens-and-themes.md#complete-theme-families-and-one-root-selector',
    },

    TX1261: {
        code: 'TX1261',
        title: 'Theme value type mismatch',
        summary:
            'A token value in tx.createTheme() or tx.createThemeOverride(), a structured CSS helper, or a theme mode argument has an invalid type or format.',
        causes: [
            'A token value is empty, contains CSS declaration delimiters (; or {}), or does not match its namespace type (for example a negative line-height, a font weight outside 1..1000, or cubic-bezier x coordinates outside 0..1).',
            'tx.css.shadow() was called with an empty array, or tx.css.cubicBezier() was not given four finite numbers.',
            'appTheme.attrs(mode), defaultMode, or tx inspect-theme --mode was passed a string other than "light", "dark", or "system".',
            'tx.createThemeOverride() attempted to override a build-static token namespace such as breakpoint or container.',
        ],
        fix: 'Provide a valid CSS value for the token namespace (use tx.css.shadow([...]) for multi-layer shadows, tx.css.cubicBezier(x1, y1, x2, y2) with x in 0..1, and "light" | "dark" | "system" for theme modes).',
        example: {
            wrong: `export const theme = tx.createTheme(tokens, {\n  ease: { snappy: tx.css.cubicBezier(1.4, 0, 0.2, 1) },\n})`,
            right: `export const theme = tx.createTheme(tokens, {\n  ease: { snappy: tx.css.cubicBezier(0.4, 0, 0.2, 1) },\n})`,
        },
        guide: 'docs/guides/tokens-and-themes.md#structured-values',
    },

    TX1262: {
        code: 'TX1262',
        title: 'Invalid animation resource',
        summary:
            'An animate token in tx.createTheme() did not use tx.css.animation({ value, keyframes }) or has invalid keyframe rules.',
        causes: [
            'An animate token was assigned a plain string instead of tx.css.animation({ value, keyframes }).',
            'keyframes in tx.css.animation() is empty, uses an invalid selector (not from, to, or a percentage), or has empty/invalid CSS declarations.',
        ],
        fix: 'Define animate tokens with tx.css.animation({ value: "<shorthand>", keyframes: { from: {...}, to: {...} } }) using valid keyframe selectors and static property values.',
        example: {
            wrong: `export const theme = tx.createTheme(tokens, {\n  animate: { fadeIn: 'fade-in 200ms ease-out' },\n})`,
            right: `export const theme = tx.createTheme(tokens, {\n  animate: {\n    fadeIn: tx.css.animation({\n      value: 'fade-in 200ms ease-out',\n      keyframes: { from: { opacity: '0' }, to: { opacity: '1' } },\n    }),\n  },\n})`,
        },
        guide: 'docs/guides/tokens-and-themes.md#structured-values',
    },

    TX1263: {
        code: 'TX1263',
        title: 'Token namespace cannot be used in this key',
        summary:
            "A token reference was used under a key with no single utility root to carry it. A root carries a token when Tailwind's CSS shows it takes the token's namespace, its class is of that key on the element, and it sets nothing outside the key; among those, the one whose class covers every other's is chosen. The message lists the roots tried.",
        causes: [
            'A token from one namespace (such as tokens.color.surface) was assigned to a key no root of which takes it (such as padding), or one whose root ignores it (flex: tokens.spacing.4; flex-4 does not read the spacing scale).',
            'Several roots of the key take the namespace and each sets something different, such as a color token under boxShadow (shadow-*, inset-shadow-*, ring-*, inset-ring-* and ring-offset-* each color a different layer).',
            'tx.member() was needed: under a direction group, a token aimed at one direction goes through tx.member("paddingInline", token).',
        ],
        fix: 'Write the class directly (boxShadow: "ring-blue-500"), assign the token to a key one of whose roots takes it, or wrap it in tx.member("<directional property>", token) to aim it at one direction.',
        example: {
            wrong: `const box = tx.style({\n  padding: tokens.color.surface,\n})`,
            right: `const box = tx.style({\n  backgroundColor: tokens.color.surface,\n})`,
        },
        guide: 'docs/guides/styling.md#typed-styles',
    },

    TX1264: {
        code: 'TX1264',
        title: 'Tailwind default override not declared',
        summary:
            'tx.defineTokens() declared a token name that replaces a built-in Tailwind default theme variable without { override: "tailwind-default" }, or passed an invalid override value.',
        causes: [
            'A token such as color.red.500, spacing.4, or breakpoint.md collides with Tailwind default theme variables and was declared as tx.token() without override metadata.',
            'tx.token({ override: ... }) was passed a value other than "tailwind-default".',
        ],
        fix: 'Pass { override: "tailwind-default" } to tx.token() when intentionally replacing a built-in Tailwind variable, or choose a project-specific token name.',
        example: {
            wrong: `export const tokens = tx.defineTokens({\n  breakpoint: { md: tx.token() },\n})`,
            right: `export const tokens = tx.defineTokens({\n  breakpoint: { md: tx.token({ override: 'tailwind-default' }) },\n})`,
        },
        guide: 'docs/guides/tokens-and-themes.md#token-contracts-define-shape-not-values',
    },

    TX1265: {
        code: 'TX1265',
        title: 'Theme projection failure',
        summary:
            "TX projected a token namespace as runtime values, var() references to the theme's backing variables, but a variant of the entry resolves values in that namespace, and a media query or selector cannot read var().",
        causes: [
            "A project @custom-variant or a plugin's variant reads a theme namespace that tx.defineTokens() also fills, such as a custom breakpoint namespace; Tailwind's own variants read only --breakpoint and --container, which TX projects as build-static values.",
        ],
        fix: 'Put those tokens in a namespace no variant reads, or define the variant over the breakpoint or container namespace, whose tokens TX projects as plain @theme values.',
        guide: 'docs/guides/tokens-and-themes.md#generated-projection',
    },

    TX1266: {
        code: 'TX1266',
        title: 'Unknown native theme primitive',
        summary:
            't.native.<namespace>("<name>") in tx.createTheme() referenced a primitive that does not exist or whose value and dependencies cannot be certified from your installed Tailwind default theme.',
        causes: [
            'The primitive name has a typo or includes the namespace prefix (such as t.native.color("color-red-500") or t.native.color("red-999")).',
            'An installed default depends on an unavailable or cyclic custom property, or contains an expression whose stable value TX cannot certify.',
        ],
        fix: 'Use an unprefixed, certifiable primitive name from your installed Tailwind default theme (such as t.native.color("red-500") or t.native.radius("lg")), or provide a literal CSS value.',
        example: {
            wrong: `export const theme = tx.createTheme(tokens, (t) => ({\n  color: { danger: t.native.color('color-red-500') },\n}))`,
            right: `export const theme = tx.createTheme(tokens, (t) => ({\n  color: { danger: t.native.color('red-500') },\n}))`,
        },
        guide: 'docs/guides/tokens-and-themes.md#native-tailwind-theme-primitives',
    },

    TX1267: {
        code: 'TX1267',
        title: 'Namespace cannot host native theme primitives',
        summary:
            't.native.<namespace>(...) was called on a build-static or resource namespace (such as animate, breakpoint, or container) that cannot be referenced as a runtime CSS variable.',
        causes: [
            'A theme builder attempted to read t.native.breakpoint(...), t.native.container(...), or t.native.animate(...).',
        ],
        fix: 'Write literal CSS values for breakpoint, container, and animate tokens instead of calling t.native on those namespaces.',
        example: {
            wrong: `export const theme = tx.createTheme(tokens, (t) => ({\n  breakpoint: { md: t.native.breakpoint('md') },\n}))`,
            right: `export const theme = tx.createTheme(tokens, () => ({\n  breakpoint: { md: '48rem' },\n}))`,
        },
        guide: 'docs/guides/tokens-and-themes.md#native-tailwind-theme-primitives',
    },

    TX1268: {
        code: 'TX1268',
        title: 'User dark variant replaced by the theme mode condition',
        summary:
            'An entry defines a Token Contract and its CSS also declares @custom-variant dark, which TX replaces with the root theme mode selector.',
        causes: [
            'The entry CSS file contains a @custom-variant dark rule while the entry also uses tx.defineTokens() and tx.createTheme().',
        ],
        fix: 'Remove @custom-variant dark from the entry CSS when using TX tokens and themes, and control dark mode with appTheme.attrs("dark" | "light" | "system") (data-tx-mode).',
        guide: 'docs/guides/tokens-and-themes.md#theme-application',
    },
} as const satisfies Readonly<Record<string, TxDiagnosticCatalogEntry>>
