// The bench app, in two forms that render the same classes: TX's (`tx.create` sheets, static `tx.className` and a
// dynamic compose) and plain Tailwind's (the class strings TX's residual holds, written by hand). 30 sheets, 60
// components, 10 raw-class modules, a token card and a main module, a local `@plugin`, and a theme (TX: a token
// contract and `tx.createTheme`; plain: the same values as CSS variables). Deterministic; nothing is random.
import fs from 'node:fs'
import path from 'node:path'
import { edgePackage, REPO } from './env.mjs'

const SHEETS = 30
const COMPONENTS = 60
const RAWS = 10

// emerald, lime, fuchsia and rose are left out: the edits write them, so a served edit is never an old class.
const COLORS = [
    'sky',
    'amber',
    'indigo',
    'slate',
    'violet',
    'orange',
    'cyan',
    'pink',
    'teal',
    'stone',
    'red',
    'green',
    'blue',
    'yellow',
    'purple',
    'zinc',
]
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
const RADII = [
    'rounded',
    'rounded-md',
    'rounded-lg',
    'rounded-xl',
    'rounded-2xl',
]
const FONT_SIZES = [
    'text-xs',
    'text-sm',
    'text-base',
    'text-lg',
    'text-xl',
    'text-2xl',
]
const FONT_WEIGHTS = [
    'font-normal',
    'font-medium',
    'font-semibold',
    'font-bold',
]
const SHADOWS = ['shadow-sm', 'shadow', 'shadow-md', 'shadow-lg']
export const EDIT_SHADES = SHADES

const color = (prefix, a, b) =>
    `${prefix}-${COLORS[a % COLORS.length]}-${SHADES[b % SHADES.length]}`
const pad = (n) => String(n).padStart(2, '0')

/** Sheet i: three styles; `$hover` and `$md` blocks become `hover:` and `md:` classes. */
function sheet(i) {
    return {
        base: {
            display: i % 2 === 0 ? 'grid' : 'flex',
            padding: `p-${1 + (i % 12)}`,
            gap: `gap-${1 + ((i * 3) % 10)}`,
            backgroundColor: i === 0 ? 'bg-brand' : color('bg', i, i * 2),
            borderRadius: RADII[i % RADII.length],
        },
        alt: {
            backgroundColor: color('bg', i + 5, i * 3 + 1),
            color: color('text', i + 7, i + 4),
        },
        head: {
            fontSize: FONT_SIZES[i % FONT_SIZES.length],
            fontWeight: FONT_WEIGHTS[i % FONT_WEIGHTS.length],
            color: color('text', i + 3, i * 5),
            $hover: { color: color('text', i + 9, i + 2) },
            $md: { fontSize: FONT_SIZES[(i + 2) % FONT_SIZES.length] },
        },
    }
}

/** The classes of a style, as TX's residual writes them. */
function classesOf(style) {
    const out = []
    for (const [key, value] of Object.entries(style))
        if (key.startsWith('$'))
            for (const inner of Object.values(value))
                out.push(`${key.slice(1)}:${inner}`)
        else out.push(value)
    return out.join(' ')
}

/** `tx.className(a, b)`: b's keys replace a's, and its new keys follow. */
const merged = (a, b) => classesOf({ ...a, ...b })

function txSource(value, depth = 1) {
    const indent = '    '.repeat(depth)
    const lines = Object.entries(value).map(([key, inner]) =>
        typeof inner === 'string'
            ? `${indent}${key}: '${inner}',`
            : `${indent}${key}: ${txSource(inner, depth + 1)},`
    )
    return `{\n${lines.join('\n')}\n${'    '.repeat(depth - 1)}}`
}

// Raw module 4 also uses the local plugin's utility, so a plugin edit changes a served class.
const rawClasses = (r) =>
    [
        'card-frame',
        color('border', r + 2, r + 6),
        SHADOWS[r % SHADOWS.length],
        color('text', r + 8, r + 3),
        `px-${1 + r}`,
        `py-${1 + ((r * 2) % 6)}`,
        ...(r === 4 ? ['plugin-mark'] : []),
    ].join(' ')

export const CSS = (brand, frame) =>
    `@import "tailwindcss";\n@plugin "./plugin.mjs";\n\n@theme {\n    --color-brand: ${brand};\n}\n\n@utility card-frame {\n    border-width: ${frame};\n}\n`
export const BRAND = '#1a6b3c'
export const FRAME = '2px'

/** The local plugin (`@plugin "./plugin.mjs"`): one utility, `plugin-mark`, whose width a plugin edit changes. */
export const PLUGIN = (width) =>
    `export default function ({ addUtilities }) {\n    addUtilities({ '.plugin-mark': { 'outline-width': '${width}' } })\n}\n`
export const MARK = '3px'

/** TX's token contract and theme (a token edit changes a `tx.createTheme` value), and a component using the tokens. */
export const TOKENS = `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({ color: { canvas: tx.token(), ink: tx.token() } })
`
export const THEME = (canvas) => `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

export const appTheme = tx.createTheme(tokens, { color: { canvas: ['${canvas}', '#101010'], ink: '#123456' } })
`
export const TOKEN_CARD = `import { tx } from '@tailwind-x/core'
import { tokens } from '../theme/tokens.js'

const card = tx.style({ backgroundColor: tokens.color.canvas, color: tokens.color.ink, padding: 'p-4' })
export const tokenCard = tx.className(card)
`
/** Plain Tailwind's way to the same theme: the values as CSS variables in a stylesheet, read by arbitrary values. */
export const PLAIN_THEME = (canvas) =>
    `:root {\n    --color-canvas: ${canvas};\n    --color-ink: #123456;\n}\n\n@media (prefers-color-scheme: dark) {\n    :root {\n        --color-canvas: #101010;\n    }\n}\n`
const PLAIN_TOKEN_CARD =
    "export const tokenCard = 'bg-[var(--color-canvas)] text-[var(--color-ink)] p-4'\n"
export const CANVAS = '#fafafa'

/** The edit targets: the sheet a text edit changes, its consumers (TX inlines their strings), a raw module. */
export const TARGETS = {
    css: 'src/app.css',
    sheet: 'src/styles/s07.ts',
    sheetClass: classesOf(sheet(7).base)
        .split(' ')
        .find((name) => name.startsWith('bg-')),
    consumers: ['src/ui/c07.ts', 'src/ui/c37.ts'],
    raw: 'src/raw/r03.ts',
    rawClass: rawClasses(3)
        .split(' ')
        .find((name) => name.startsWith('text-')),
    plugin: 'src/plugin.mjs',
    /** The file a token edit writes: TX's `tx.createTheme` module, or plain's theme stylesheet. */
    theme: (kind) =>
        kind === 'tx' ? 'src/theme/theme.ts' : 'src/theme/theme.css',
}

/** Every file of the app, as `{ path: text }`. */
export function appFiles(kind) {
    const files = {
        'index.html':
            '<!doctype html>\n<html>\n<body>\n<script type="module" src="/src/main.ts"></script>\n</body>\n</html>\n',
        'src/app.css': CSS(BRAND, FRAME),
        [TARGETS.plugin]: PLUGIN(MARK),
        'src/ui/token_card.ts': kind === 'tx' ? TOKEN_CARD : PLAIN_TOKEN_CARD,
        [TARGETS.theme(kind)]:
            kind === 'tx' ? THEME(CANVAS) : PLAIN_THEME(CANVAS),
    }
    if (kind === 'tx') {
        files['tx.config.ts'] =
            "export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n"
        files['src/theme/tokens.ts'] = TOKENS
    }
    for (let i = 0; i < SHEETS; i++) {
        const styles = sheet(i)
        files[`src/styles/s${pad(i)}.ts`] =
            kind === 'tx'
                ? `import { tx } from '@tailwind-x/core'\n\nexport const s${pad(i)} = tx.create(${txSource(styles)})\n`
                : `export const s${pad(i)} = {\n${Object.entries(styles)
                      .map(
                          ([name, style]) =>
                              `    ${name}: '${classesOf(style)}',`
                      )
                      .join('\n')}\n}\n`
    }
    for (let j = 0; j < COMPONENTS; j++) {
        const k = j % SHEETS
        const s = `s${pad(k)}`
        const styles = sheet(k)
        const dynamic = j % 3 === 0
        files[`src/ui/c${pad(j)}.ts`] =
            kind === 'tx'
                ? `import { tx } from '@tailwind-x/core'\nimport { ${s} } from '../styles/${s}.js'\n\nexport const box = tx.className(${s}.base)\nexport const title = tx.className(${s}.head)\n${dynamic ? `export const choose = (on: boolean) => tx.className(${s}.base, on && ${s}.alt)\n` : ''}`
                : `import { ${s} } from '../styles/${s}.js'\n\nexport const box = ${s}.base\nexport const title = ${s}.head\n${dynamic ? `export const choose = (on: boolean) => (on ? '${merged(styles.base, styles.alt)}' : ${s}.base)\n` : ''}`
    }
    for (let r = 0; r < RAWS; r++)
        files[`src/raw/r${pad(r)}.ts`] =
            `export const r${pad(r)} = '${rawClasses(r)}'\n`
    const modules = [
        ...Array.from({ length: COMPONENTS }, (_, j) => `ui/c${pad(j)}`),
        ...Array.from({ length: RAWS }, (_, r) => `raw/r${pad(r)}`),
        'ui/token_card',
    ]
    files['src/main.ts'] =
        `import './app.css'\n${kind === 'tx' ? '' : "import './theme/theme.css'\n"}${modules.map((name, n) => `import * as m${n} from './${name}.js'`).join('\n')}\n\nObject.assign(globalThis, { bench: [${modules.map((_, n) => `m${n}`).join(', ')}] })\n`
    return files
}

/** Writes the app into `root` and installs the edge: Tailwind and Oxide, `@tailwindcss/vite` or TX's runtime. */
export function writeApp(root, kind, edge) {
    for (const [name, text] of Object.entries(appFiles(kind))) {
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
        fs.writeFileSync(path.join(root, name), text)
    }
    const links = {
        tailwindcss: edgePackage(edge, 'tailwindcss'),
        '@tailwindcss/oxide': edgePackage(edge, '@tailwindcss/oxide'),
    }
    if (kind === 'tx')
        links['@tailwind-x/runtime'] = path.join(REPO, 'packages/runtime')
    else links['@tailwindcss/vite'] = edgePackage(edge, '@tailwindcss/vite')
    for (const [name, target] of Object.entries(links)) {
        const link = path.join(root, 'node_modules', name)
        fs.mkdirSync(path.dirname(link), { recursive: true })
        fs.symlinkSync(target, link, 'dir')
    }
}

/** The class names a stylesheet defines (selectors only; escapes undone). */
export function classNamesOf(css) {
    const names = new Set()
    const body = css.replace(/\{[^{}]*\}/gu, '{}')
    for (const match of body.matchAll(/\.((?:\\.|[\w-])+)/gu)) {
        const name = match[1].replace(/\\(.)/gu, '$1')
        if (/^-?[a-z]/u.test(name)) names.add(name)
    }
    return names
}
