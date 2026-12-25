import { isBuiltin } from 'node:module'

/**
 * The package a bare import specifier names (`@acme/ui/button` → `@acme/ui`, `lodash/fp` → `lodash`), or `null` for
 * a relative or absolute path, a URL, a Node builtin or a malformed scope (library reference G: names are package-wide, so a
 * subpath counts as its package).
 */
export function packageNameOf(specifier: string): string | null {
    if (
        specifier === '' ||
        specifier.startsWith('.') ||
        specifier.startsWith('/') ||
        specifier.startsWith('#') ||
        /^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(specifier) ||
        isBuiltin(specifier)
    )
        return null
    const parts = specifier.split('/')
    if (specifier.startsWith('@'))
        return parts.length >= 2 && parts[0]!.length > 1 && parts[1] !== ''
            ? `${parts[0]}/${parts[1]}`
            : null
    return parts[0]!
}
