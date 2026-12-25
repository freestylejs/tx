import path from 'node:path'

const posix = path.posix

/** The emitted file of a module: `.ts`, `.mts` and `.cts` become `.js`, `.tsx` becomes `.jsx`. */
export function emittedPathOf(moduleId: string): string {
    if (/\.[cm]?ts$/u.test(moduleId) && !moduleId.endsWith('.d.ts'))
        return moduleId.replace(/\.[cm]?ts$/u, '.js')
    if (moduleId.endsWith('.tsx')) return moduleId.replace(/\.tsx$/u, '.jsx')
    return moduleId
}

/** The module's CSS file: its path without its extension, `.css`. */
export function cssPathOf(moduleId: string): string {
    return moduleId.replace(/\.[^./]+$/u, '') + '.css'
}

/** A relative specifier from one emitted file to another, `./`-prefixed. */
export function relativeSpecifier(from: string, to: string): string {
    const relative = posix.relative(posix.dirname(from), to)
    return relative.startsWith('.') ? relative : `./${relative}`
}
