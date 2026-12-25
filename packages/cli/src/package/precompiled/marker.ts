import type { PackageIdentity } from '@tailwind-x/session'

/**
 * The first line of every precompiled CSS file: it names the package, so a TX app's host recognizes a
 * library's CSS and replaces it. `authored` names the foundation's authored companion, when there is one.
 */
export function precompiledMarker(
    identity: PackageIdentity,
    authored?: string
): string {
    return `/*! tx-precompiled ${identity.name}@${identity.version}${authored ? ` authored=${authored}` : ''} */\n`
}

/** A precompiled CSS file: the marker, then the CSS. */
export function markedCss(
    identity: PackageIdentity,
    css: string,
    authored?: string
): string {
    return `${precompiledMarker(identity, authored)}${css.trimEnd()}\n`
}
