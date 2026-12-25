import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { UnresolvedImport } from '../commit/output_record.ts'
import { InstalledPackages } from './installed_packages.ts'

/** What a bundler imports as a stylesheet, whatever language it is written in. */
export const STYLESHEET =
    /\.(?:css|pcss|postcss|sss|scss|sass|less|styl|stylus)$/iu

/** A page or a component whose `<style>` and `<link>` a bundler reads: it is no module of TX's, but its stylesheets load. */
const MARKUP = /\.(?:html?|vue|svelte|astro)$/iu

/**
 * `@import "x"`, `@import url(x)`, Less's `@import (css) "x"`, Tailwind's `@reference`, Sass's `@use` and `@forward`: the
 * specifier, as written.
 */
const AT_IMPORT =
    /@(?:import|use|forward|reference)\s+(?:\([^)]*\)\s*)?(?:url\(\s*)?(["']?)([^"'()\s;]+)\1/giu

/** `<link … href="x">` of a stylesheet, in either order of its attributes. */
const LINK = /<link\b[^>]*>/giu
const HREF = /\bhref\s*=\s*(["']?)([^"'\s>]+)\1/iu
const STYLESHEET_REL = /\brel\s*=\s*(["']?)[^"'>]*\bstylesheet\b/iu

/** `<style src="x">` of a component (Vue's): the stylesheet its block is read from. */
const STYLE = /<style\b[^>]*>/giu
const SRC = /\bsrc\s*=\s*(["']?)([^"'\s>]+)\1/iu

/** A page a bundler reads at the project root, whether or not an entry scans it: Vite's `index.html`. */
const PAGE = /\.html?$/iu

/** A specifier a bundler fetches or inlines, not a file: `https://…`, `//cdn…`, `data:…`. */
const NOT_A_FILE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu

/** What the stylesheets a bundler reads load in turn. */
export interface FollowedStylesheets {
    /** The files they import, absolute, every one that is there. */
    readonly files: readonly string[]
    /** The imports whose file the bundler's config decides: an alias, the project root, or a name TX finds no file for. */
    readonly unresolved: readonly UnresolvedImport[]
}

/**
 * The stylesheets a bundler reads beyond the modules: through each `@import` of a stylesheet a module imports
 * (`import "./global.css"` that imports another config's output), and through the `<link>`s and `<style>`s of the pages
 * and components an entry scans and of the pages at the project root (Vite's `index.html`). A relative import names its file; a registry package's name names the files of its
 * manifest; anything else (an alias, the project root, a name found nowhere) is the bundler's to decide.
 */
export class StylesheetImports {
    readonly #root: string
    readonly #packages = new InstalledPackages()

    constructor(root: string) {
        this.#root = root
    }

    /** Follows the stylesheets `stylesheets`, the markup among `scanned` and the pages at the project root, each file once. */
    follow(
        stylesheets: Iterable<string>,
        scanned: Iterable<string>
    ): FollowedStylesheets {
        const files = new Set<string>()
        const unresolved = new Map<string, UnresolvedImport>()
        const queue: string[] = []
        const seen = new Set<string>()
        const visit = (file: string) => {
            if (seen.has(file) || isInstalled(file)) return
            seen.add(file)
            queue.push(file)
        }
        for (const file of stylesheets) visit(file)
        for (const file of scanned) if (MARKUP.test(file)) visit(file)
        for (const file of pagesIn(this.#root)) visit(file)
        for (let file = queue.shift(); file !== undefined; file = queue.shift())
            for (const specifier of specifiersOf(file)) {
                const found = this.#resolve(file, specifier)
                for (const target of found.files) {
                    files.add(target)
                    if (STYLESHEET.test(target)) visit(target)
                }
                if (found.uncertain)
                    unresolved.set(`${file}\0${specifier}`, {
                        from: file,
                        specifier,
                    })
            }
        return { files: [...files], unresolved: [...unresolved.values()] }
    }

    #resolve(
        from: string,
        specifier: string
    ): { readonly files: readonly string[]; readonly uncertain: boolean } {
        const bare = specifier.replace(/[?#][\s\S]*$/u, '')
        if (bare === '' || NOT_A_FILE.test(bare))
            return { files: [], uncertain: false }
        if (bare.startsWith('/')) {
            // Vite reads it from its root, or from its public directory: the config decides.
            const file = path.join(this.#root, bare)
            return { files: existsSync(file) ? [file] : [], uncertain: true }
        }
        // A stylesheet's import and a page's link read their neighbour first (Vite's `preferRelative`), also when bare.
        const neighbour = nearby(from, bare)
        if (neighbour !== null) return { files: [neighbour], uncertain: false }
        if (
            !bare.startsWith('./') &&
            !bare.startsWith('../') &&
            this.#packages.installed(from, bare)
        )
            return {
                files: this.#packages
                    .targets(from, bare)
                    .filter((file) => STYLESHEET.test(file)),
                uncertain: false,
            }
        return { files: [], uncertain: true }
    }
}

/**
 * The file `bare` names beside `from`, as its language finds it: the name itself, or, for a preprocessor's import, with the
 * language's extensions, as a partial (`_name.scss`) or as a directory's index. `null` when none is there.
 */
function nearby(from: string, bare: string): string | null {
    const file = path.resolve(path.dirname(from), bare)
    const language = /\.(scss|sass|less|styl|stylus)$/iu.exec(from)?.[1]
    if (language === undefined)
        return STYLESHEET.test(file) && existsSync(file) ? file : null
    const extensions = [`.${language}`, '.css']
    const directory = path.dirname(file)
    const name = path.basename(file)
    const candidates = [
        file,
        ...extensions.flatMap((extension) => [
            `${file}${extension}`,
            path.join(directory, `_${name}${extension}`),
            path.join(file, `index${extension}`),
            path.join(file, `_index${extension}`),
        ]),
    ]
    return (
        candidates.find(
            (candidate) => STYLESHEET.test(candidate) && existsSync(candidate)
        ) ?? null
    )
}

/** The specifiers a stylesheet's or a page's text imports or links, as written. */
function specifiersOf(file: string): string[] {
    let text: string
    try {
        text = readFileSync(file, 'utf8')
    } catch {
        return []
    }
    const found = [...text.matchAll(AT_IMPORT)].map((match) => match[2] ?? '')
    if (MARKUP.test(file))
        for (const [tag] of text.matchAll(LINK))
            if (STYLESHEET_REL.test(tag)) {
                const href = HREF.exec(tag)?.[2]
                if (href !== undefined) found.push(href)
            }
    if (MARKUP.test(file))
        for (const [tag] of text.matchAll(STYLE)) {
            const src = SRC.exec(tag)?.[2]
            if (src !== undefined) found.push(src)
        }
    return found.filter((specifier) => specifier !== '')
}

/** The pages directly in `root`. */
function pagesIn(root: string): string[] {
    try {
        return readdirSync(root, { withFileTypes: true })
            .filter((item) => item.isFile() && PAGE.test(item.name))
            .map((item) => path.join(root, item.name))
    } catch {
        return []
    }
}

/** A file inside a `node_modules`: an installed package's, which no publication removes and no project edits. */
function isInstalled(file: string): boolean {
    return file
        .split(path.sep)
        .some((part) => part.toLowerCase() === 'node_modules')
}
