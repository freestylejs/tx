/**
 * The confluence library: a TX library whose components cover
 * the class forms a linked or precompiled consumer must render as raw Tailwind does (important, arbitrary value,
 * modifier and variant, compound and custom variants, a runtime override, an overlap), with a Token Contract and root
 * family, and an independent module for selection (`src/badge.ts`). The sources live in `fixtures/library/`; `{{p}}`
 * stands for the theme prefix as Tailwind spells it (`tw:`).
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Edge, edgeProject, type ProjectFiles } from './edge_project.ts'

const FIXTURE = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../fixtures/library'
)

/** The library's package name in `package.json` and its index. */
export const LIBRARY_NAME = '@acme/confluence'

export interface LibraryOptions {
    /** The theme prefix (`prefix(tw)` in its CSS, `tw:` on every class), default none. */
    readonly prefix?: string | null
    /** Another package name (two installs of the library side by side), default `LIBRARY_NAME`. */
    readonly name?: string
}

/** The variant the library's CSS declares and its `customVariant` case needs: a consumer's CSS declares it too. */
export const CONFLUENCE_VARIANT =
    '@custom-variant theme-x (&:where([data-theme-x] *));'

/** Each case of `confluenceProps(true)`, by element id, as the raw Tailwind classes that render it (no prefix). */
export const CONFLUENCE_CASES: Readonly<Record<string, string>> = {
    important: 'p-4!',
    arbitraryValue: 'bg-[#123456]',
    arbitraryModifier: 'bg-red-500/[37%]',
    arbitraryVariant: '[&>span]:text-red-600',
    compound: 'md:hover:bg-blue-600',
    customVariant: 'theme-x:underline',
    dynamic: 'text-red-600 p-6',
    overlap: 'rounded-full transition-colors',
}

/** What a confluence page compares: each case's own properties, and its child span's color. */
export const CONFLUENCE_PROPERTIES: readonly string[] = [
    'padding-top',
    'background-color',
    'color',
    'text-decoration-line',
    'border-top-left-radius',
    'transition-property',
]

/** The case whose rule needs the pointer on it (`md:hover:`). */
export const CONFLUENCE_HOVER = 'compound'

/** The library's files, prefixed (`{{p}}` resolved, `prefix()` on its import) and named as asked. */
export function libraryFiles(options: LibraryOptions = {}): ProjectFiles {
    const prefix = options.prefix ?? null
    const files: Record<string, string> = {}
    for (const entry of readdirSync(FIXTURE, { recursive: true })) {
        const file = String(entry)
        const full = path.join(FIXTURE, file)
        if (!file.includes('.')) continue
        let text = readFileSync(full, 'utf8').replaceAll(
            '{{p}}',
            prefix === null ? '' : `${prefix}:`
        )
        if (file.endsWith('.css') && prefix !== null)
            text = text.replace(
                '@import "tailwindcss";',
                `@import "tailwindcss" prefix(${prefix});`
            )
        if (file === 'package.json' && options.name !== undefined)
            text = text.replace(LIBRARY_NAME, options.name)
        files[file.split(path.sep).join('/')] = text
    }
    return files
}

/** The library as a project on `edge`'s Tailwind (removed after the current test). */
export function libraryProject(
    edge: Edge,
    options: LibraryOptions = {}
): string {
    return edgeProject(edge, libraryFiles(options))
}

/** The raw Tailwind classes of each case under `prefix`. */
export function confluenceClasses(
    prefix: string | null = null
): Record<string, string> {
    return Object.fromEntries(
        Object.entries(CONFLUENCE_CASES).map(([id, classes]) => [
            id,
            classes
                .split(' ')
                .map((token) =>
                    prefix === null ? token : `${prefix}:${token}`
                )
                .join(' '),
        ])
    )
}

const escape = (value: string): string =>
    value
        .replaceAll('&', '&amp;')
        .replaceAll('"', '&quot;')
        .replaceAll('<', '&lt;')

/**
 * The confluence DOM for a witness page: every case under a `data-theme-x` wrapper, by id, with `classes[id]` (a
 * library's rendered `className`, or the raw classes) and its inline style; `arbitraryVariant` holds a span
 * (`arbitraryVariant-span`) whose color it sets.
 */
export function confluenceBody(
    classes: Readonly<Record<string, string>>,
    styles: Readonly<
        Record<string, Readonly<Record<string, string | number>> | undefined>
    > = {}
): string {
    const elements = Object.keys(CONFLUENCE_CASES).map((id) => {
        const style = styles[id]
        const inline =
            style === undefined
                ? ''
                : ` style="${escape(
                      Object.entries(style)
                          .map(([name, value]) => `${name}: ${String(value)}`)
                          .join('; ')
                  )}"`
        const content =
            id === 'arbitraryVariant'
                ? `<span id="${id}-span">variant</span>`
                : id
        return `<div id="${id}" class="${escape(classes[id] ?? '')}"${inline}>${content}</div>`
    })
    return `<div data-theme-x="">${elements.join('')}</div>`
}
