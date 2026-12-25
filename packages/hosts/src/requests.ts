import path from 'node:path'

/**
 * Request routing (session reference §14): which bundler requests carry a
 * module's own bytes. TX owns only those. A query-bearing request (`?raw`,
 * `?url`, `?worker`, `?inline`, a framework block) is the host's alone: its
 * bytes are not the file's, and handing them to the session would fail the
 * committed-bytes check.
 */
/** A module the session compiles: TypeScript and JavaScript, and the embedded frontends' files (their own bytes only). */
const MODULE_FILE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx)$/u

/** The path functions of the platform the bundler runs on: `node:path` itself, or `path.win32` in a test. */
export type PlatformPath = Pick<
    typeof path,
    'dirname' | 'isAbsolute' | 'resolve' | 'sep' | 'relative' | 'matchesGlob'
>

/**
 * A file a bundler names, as the session names it. Vite spells every file with `/` (`C:/p/src/a.ts` on Windows); the
 * session, as the platform's `path` resolves it (`C:\p\src\a.ts`). Elsewhere the two spellings are one.
 */
export function sessionFileOf(
    file: string,
    platform: PlatformPath = path
): string {
    return platform.resolve(file)
}

/** A file the session names, as Vite's module graph keys it: with `/` on every platform. */
export function moduleGraphFileOf(
    file: string,
    platform: PlatformPath = path
): string {
    return platform.sep === '\\' ? file.replaceAll('\\', '/') : file
}

/** Whether a request id carries a query (`?raw`, a framework block): its bytes are not the file's. */
export function hasQuery(id: string): boolean {
    return /[?#]/u.test(id)
}

/** The absolute file a request id names with no query, as the session names it, or `null`. */
export function sourceFileOf(
    id: string,
    platform: PlatformPath = path
): string | null {
    if (id.startsWith('\0') || hasQuery(id)) return null
    return platform.isAbsolute(id) && MODULE_FILE.test(id)
        ? sessionFileOf(id, platform)
        : null
}

/** The absolute file a request id names, query dropped, as the session names it, or `null` for a virtual id. */
export function requestFileOf(
    id: string,
    platform: PlatformPath = path
): string | null {
    if (id.startsWith('\0')) return null
    const query = id.search(/[?#]/u)
    const file = query === -1 ? id : id.slice(0, query)
    return platform.isAbsolute(file) ? sessionFileOf(file, platform) : null
}

/** Whether a request names a CSS file with no query: the bytes Vite's CSS pipeline loads. */
export function isPlainCssRequest(id: string): boolean {
    return !id.startsWith('\0') && !/[?#]/u.test(id) && id.endsWith('.css')
}
