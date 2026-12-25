import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/**
 * The standard and experimental CSS properties of the pinned mdn-data
 * release: every unprefixed one, and every prefixed one whose unprefixed name
 * the release lacks; in UTF-8 order (keys-and-merging §3.5).
 */
export function mdnCssProperties(): readonly string[] {
    const properties = require('mdn-data/css/properties.json') as Record<
        string,
        { readonly status?: string }
    >
    const selected = Object.entries(properties)
        .filter(
            ([property, data]) =>
                !property.startsWith('--') &&
                (data.status === 'standard' || data.status === 'experimental')
        )
        .map(([property]) => property)
    const unprefixed = new Set(
        selected.filter((property) => !property.startsWith('-'))
    )
    return selected
        .filter(
            (property) =>
                !property.startsWith('-') ||
                !unprefixed.has(property.replace(/^-(?:webkit|moz|ms|o)-/u, ''))
        )
        .sort((left, right) =>
            Buffer.compare(Buffer.from(left), Buffer.from(right))
        )
}

/** The release's `status` and `mdn_url` of a property, `null` each where it has none or does not list the property. */
export function mdnPropertyEntry(property: string): {
    readonly status: string | null
    readonly url: string | null
} {
    const properties = require('mdn-data/css/properties.json') as Record<
        string,
        { readonly status?: string; readonly mdn_url?: string }
    >
    const data = properties[property]
    return { status: data?.status ?? null, url: data?.mdn_url ?? null }
}

/** The mdn-data release `mdnCssProperties` reads. */
export function mdnDataVersion(): string {
    return (require('mdn-data/package.json') as { readonly version: string })
        .version
}
