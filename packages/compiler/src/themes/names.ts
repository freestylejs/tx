import { sha256 } from '@tailwind-x/model'

/**
 * The names a Token Contract makes (tokens-and-themes guide "Token Contracts"): a leaf's normalized name,
 * its theme namespace, its entry-scoped backing variable, and the ids of declarations. Pure text rules, shared by the
 * theme pass, the token references in styles and the post-load checks.
 */

/**
 * A token path segment as Tailwind's theme spells it: camelCase split, separators to `-`, lowercase
 * (`controlX` → `control-x`, `500` → `500`); `null` when nothing safe remains (TX1256).
 */
export function normalizeSegment(segment: string): string | null {
    const normalized = segment
        .normalize('NFKC')
        .replaceAll(/([A-Z]+)([A-Z][a-z])/gu, '$1-$2')
        .replaceAll(/([a-z0-9])([A-Z])/gu, '$1-$2')
        .replaceAll(/[\s_.]+/gu, '-')
        .replaceAll(/[^a-zA-Z0-9-]+/gu, '-')
        .replaceAll(/-+/gu, '-')
        .replaceAll(/^-|-$/gu, '')
        .toLowerCase()
    return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(normalized)
        ? normalized
        : null
}

/** The theme namespace of a group as written: `color` → `--color`, `textShadow` → `--text-shadow`. */
export function groupNamespace(group: string): string {
    return `--${group.replaceAll(/([a-z0-9])([A-Z])/gu, '$1-$2').toLowerCase()}`
}

/** `DEFAULT` names its group's own token (`color.brand.DEFAULT` → `brand`). */
export const DEFAULT_SEGMENT = 'DEFAULT'

/** The normalized name of a leaf path below its group, or `null` with the segment that fails (TX1256). */
export function leafName(
    path: readonly string[]
):
    | { readonly ok: true; readonly name: string }
    | { readonly ok: false; readonly segment: string } {
    const parts: string[] = []
    for (const segment of path) {
        if (segment === DEFAULT_SEGMENT) continue
        const normalized = normalizeSegment(segment)
        if (normalized === null) return { ok: false, segment }
        parts.push(normalized)
    }
    return { ok: true, name: parts.join('-') }
}

/** The theme variable Tailwind knows a token by: `--color` + `brand-500` → `--color-brand-500`. */
export function themeVariable(namespace: string, name: string): string {
    return `${namespace}-${name}`
}

/** The entry-scoped backing variable of a runtime token: `--tx-<scope>-<namespace without -->-<name>`. */
export function backingVariable(
    scope: string,
    namespace: string,
    name: string
): string {
    return `--tx-${scope}-${namespace.slice(2)}-${name}`
}

/**
 * A declaration's id, `<module relative to the root, '/'-separated>#<const name>` (`ProjectedToken.contract`).
 * A call that initializes no module-scope `const` is named by its index among the module's calls.
 */
export function declarationId(
    root: string,
    module: string,
    declaration: string | null,
    call: number
): string {
    const base = root.replaceAll('\\', '/').replace(/\/+$/u, '')
    const file = module.replaceAll('\\', '/')
    const relative = file.startsWith(`${base}/`)
        ? file.slice(base.length + 1)
        : file
    return `${relative}#${declaration ?? `call-${call}`}`
}

/** `txo_<10 hex of sha256(id)>`: an override is named by its declaration, never by its values. */
export function overrideId(declaration: string): string {
    return `txo_${sha256(declaration).slice('sha256:'.length, 'sha256:'.length + 10)}`
}

/** The keyframes of an animation token: `tx-kf-<14 hex>` of the token and its resource. */
export function keyframesName(token: string, resource: string): string {
    return `tx-kf-${sha256(`${token}\u0000${resource}`).slice('sha256:'.length, 'sha256:'.length + 14)}`
}
