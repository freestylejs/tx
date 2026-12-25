import type { TxDiagnosticCatalogEntry } from './entry.ts'

/** TX13xx Style Contracts and dynamic variables; TX15xx source ownership and syntax. */
export const CONTRACTS_DIAGNOSTICS = {
    TX1301: {
        code: 'TX1301',
        title: 'Key not allowed by Style Contract',
        summary:
            "A contract.style({...}) value set a property outside the keys its Style Contract allows, or a module declared two Style Contracts with one name. A class is admitted when every property it sets lies in what the contract's keys can write.",
        causes: [
            'A contract value was written under a key the contract does not list, such as padding: "p-8" under tx.defineStyleContract(name, { keys: ["color"] }).',
            'A class also sets a property outside the allowed keys: "text-sm/6" also sets line-height, so a contract that allows fontSize alone rejects it, and "place-items-center" also sets justify-items, so allowing alignItems alone rejects it.',
            'Two tx.defineStyleContract() calls in the same module used the same public contract name.',
        ],
        fix: 'Add the key the message names to the contract\'s keys if callers may set it ("text-sm/6 also sets line-height; allow lineHeight"), or write a class that sets only allowed properties. Allowing width and height admits size-4, and allowing padding admits pt-2.',
        example: {
            wrong: `const badgeXstyle = tx.defineStyleContract('Badge.xstyle', {\n  keys: ['color', 'fontSize'],\n})\nexport const dense = badgeXstyle.style({ fontSize: 'text-sm/6' })`,
            right: `const badgeXstyle = tx.defineStyleContract('Badge.xstyle', {\n  keys: ['color', 'fontSize', 'lineHeight'],\n})\nexport const dense = badgeXstyle.style({ fontSize: 'text-sm/6' })`,
        },
        guide: 'docs/guides/styling.md#style-contracts',
    },

    TX1302: {
        code: 'TX1302',
        title: 'Contract value targets another element',
        summary:
            'A Style Contract value styles a descendant, sibling or pseudo-element instead of the element itself, under any contract.',
        causes: [
            'contract.style({...}) used a pseudo-element variant ($before, $after, $placeholder) or a condition that targets children or siblings (tx.condition("[&>svg]")).',
            'contract.style({...}) used a class that styles other elements, such as margin: "space-x-4", borderWidth: "divide-y" or color: "placeholder-gray-400".',
        ],
        fix: 'Style child elements and pseudo-elements inside the component, or give that element a style or contract of its own.',
        example: {
            wrong: `export const withIcon = buttonXstyle.style({\n  [tx.condition('[&>svg]')]: { color: 'text-white' },\n})`,
            right: `export const withColor = buttonXstyle.style({\n  $hover: { color: 'text-white' },\n})`,
        },
        guide: 'docs/guides/styling.md#what-a-contract-allows',
    },

    TX1304: {
        code: 'TX1304',
        title: 'Utilities class rejected',
        summary:
            'A Style Contract value included a class under utilities: a group/peer marker or another class whose key is utilities. A contract allows keys, and utilities is none.',
        causes: [
            'contract.style({...}) used utilities: "group" or utilities: "peer".',
            'contract.style({...}) used another utilities class, such as utilities: "[--card-gap:12px]".',
        ],
        fix: "Use only classes whose properties lie in the contract's keys inside contract.style({...}), and keep utilities classes and group/peer markers on the component's own style.",
        guide: 'docs/guides/styling.md#what-a-contract-allows',
    },

    TX1305: {
        code: 'TX1305',
        title: 'Dynamic variable rejected',
        summary:
            'A dynamic CSS variable was used inside a Style Contract, while dynamicValues.mode is "forbid", or with an invalid namespace or .set() call.',
        causes: [
            'contract.style({...}) referenced a tx.css.variable() ref.',
            'dynamicValues.mode is set to "forbid" in tx.config.ts and the entry declared a tx.css.variable().',
            'dynamicValues.namespace in tx.config.ts was set to a value other than "tx", or variable.set() was called without a single value argument.',
        ],
        fix: 'Use static utilities or design tokens in contract.style({...}), keep dynamicValues.mode: "css-variable" and dynamicValues.namespace: "tx" when using tx.css.variable(), and pass one argument to variable.set(value).',
        guide: 'docs/guides/styling.md#dynamic-values',
    },

    TX1306: {
        code: 'TX1306',
        title: 'Unresolved style handle or contract',
        summary:
            'A style handle, recipe, or Style Contract referenced in a module could not be resolved to its compile-time declaration.',
        causes: [
            'A contract.style(...) receiver or handle reference could not be traced back to a valid top-level declaration.',
        ],
        fix: 'Declare the style or Style Contract as a top-level named const and import it directly by name.',
        guide: 'docs/guides/styling.md#what-a-contract-allows',
    },

    TX1501: {
        code: 'TX1501',
        title: 'TX source scanned without projection',
        summary:
            'TX authoring syntax appeared in a raw file or outside the <script> block of a single-file component where TX cannot blank it before raw scanning.',
        causes: [
            'tx.create() or another TX call was written inside the template or markup section of a Vue, Svelte, Astro, or MDX file instead of its <script> block.',
            'A file with an unsupported extension containing TX calls was added as a raw source.',
        ],
        fix: 'Move all tx.create(), tx.style(), and other compile-time TX declarations into a .ts/.tsx module or inside a supported <script> block.',
    },

    TX1502: {
        code: 'TX1502',
        title: 'Mixed TX/raw ownership',
        summary:
            'A TX style handle was passed directly to a raw className consumer instead of resolved through tx.props() or tx.className().',
        causes: [
            'A style handle (such as styles.button) was passed directly to JSX className={styles.button}, clsx(styles.button), classnames(...), cx(...), cva(...), twMerge(...), or a template string.',
            'A helper function returned a style handle that the caller passed to className without calling tx.className(...) or {...tx.props(...)}.',
        ],
        fix: 'Spread {...tx.props(style)} onto the element, or pass tx.className(style) when you need a className string.',
        example: {
            wrong: `<button className={styles.button}>Save</button>`,
            right: `<button {...tx.props(styles.button)}>Save</button>`,
        },
        guide: 'docs/guides/styling.md#passing-styles-around',
    },

    TX1503: {
        code: 'TX1503',
        title: 'Projection/source map mismatch',
        summary:
            'Source projection altered byte length or line breaks while blanking TX-owned expressions for the Tailwind scanner.',
        causes: [
            'An invalid source span was recorded during frontend analysis or custom source projection verification.',
        ],
        fix: 'Ensure source files are valid UTF-8 and report the reproducing syntax if triggered by standard TypeScript/JavaScript source.',
    },

    TX1504: {
        code: 'TX1504',
        title: 'Unsupported frontend syntax',
        summary:
            'A source file has a TypeScript syntax error, passed a whole tx.create() or tx.slotRecipe() container where a single style handle is expected, or used unsupported object/script syntax.',
        causes: [
            'A whole tx.create({...}) sheet or tx.slotRecipe({...}) result was passed to tx.props(styles) instead of one of its handles (tx.props(styles.button)).',
            'A source file or tx.config.ts contains a TypeScript syntax error.',
            'A TX static object used a getter, setter, or method shorthand, or a Vue/Svelte component used an external <script src="..."> tag.',
        ],
        fix: 'Pass a specific handle member (such as styles.root or slots.root) to tx.props() / tx.className() / tx.compose(), and fix any TypeScript syntax errors in the file.',
        example: {
            wrong: `const styles = tx.create({ button: { padding: 'p-4' } })\nexport const Btn = () => <button {...tx.props(styles)} />`,
            right: `const styles = tx.create({ button: { padding: 'p-4' } })\nexport const Btn = () => <button {...tx.props(styles.button)} />`,
        },
        guide: 'docs/guides/styling.md#passing-styles-around',
    },

    TX1505: {
        code: 'TX1505',
        title: 'Unknown ownership due to dynamic dataflow',
        summary:
            'A compiler-owned TX declaration flowed into a dynamic expression whose consumer cannot be verified statically.',
        causes: [
            'A TX declaration (such as a Token Contract or Style Contract) was stored in a dynamic structure or passed to an unknown runtime function.',
        ],
        fix: 'Pass only style handles (tx.style, tx.create members, tx.compose, recipe results) through runtime variables and props; keep Token Contracts, Themes, and Style Contracts as direct module-scope bindings.',
        guide: 'docs/guides/styling.md#passing-styles-around',
    },
} as const satisfies Readonly<Record<string, TxDiagnosticCatalogEntry>>
