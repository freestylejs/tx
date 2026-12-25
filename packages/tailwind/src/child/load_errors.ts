/**
 * Where a failed load of an entry's CSS went wrong. Tailwind parses the entry and each stylesheet it imports, and its
 * errors name no file (and, before 4.2, no line). So the load is asked again with less of the project's CSS, until one
 * stylesheet is left to blame. Only a failure pays for it.
 */
import path from 'node:path'
import type { TwLibrary, TwLoadHooks } from './design_system.ts'
import { type Brought, NotLoadedError } from './stylesheets.ts'
import { watchedModule } from './watched_module.ts'

/** A place in a stylesheet; `line` and `column` are `null` when the project's Tailwind names none. */
export interface StylesheetPlace {
    readonly file: string
    readonly line: number | null
    readonly column: number | null
    /** Whether the error is in `file` itself; else `file` is the entry, and the error is in it or in what it imports. */
    readonly exact: boolean
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

const COMMENT = /\/\*[\s\S]*?\*\//gu

/** What a stylesheet shows Tailwind: all of it, only the statements that bring other files in, or only those for stylesheets. */
type Shown = 'all' | 'links' | 'sheets'

/** A statement of `names`, up to its end: its semicolon, its block, or the end of the text. */
const statements = (names: string): RegExp =>
    new RegExp(`@(?:${names})\\b[^;{}]*(?:;|\\{[^}]*\\}|$)`, 'gu')

/** Every at-rule whose name Tailwind resolves as a stylesheet, and those it resolves as a module. */
const SHEETS = statements('import|reference')
const MODULES = statements('plugin|config')
const BRINGING: Readonly<Record<Brought, RegExp>> = {
    stylesheet: SHEETS,
    module: MODULES,
}
const LINKS = statements('import|reference|plugin|config')

/** `css` with its comments blanked out, every other character where it was. */
const withoutComments = (css: string): string =>
    css.replace(COMMENT, (text) => ' '.repeat(text.length))

/** `css` as `shown`. */
const part = (css: string, shown: Shown): string =>
    shown === 'all'
        ? css
        : (withoutComments(css).match(shown === 'links' ? LINKS : SHEETS) ?? [])
              .map((item) => (/[;}]$/u.test(item) ? item : `${item};`))
              .join('\n')

/** The stylesheets one entry's loads read, by file, in the order they were first read: the entry first. */
export class LoadedSheets {
    readonly #library: TwLibrary
    /** The Tailwind package's directory: its own stylesheets are never to blame. */
    readonly #package: string
    readonly #entry: string
    readonly #texts: Map<string, string>

    constructor(
        library: TwLibrary,
        packageDir: string,
        entry: string,
        text: string
    ) {
        this.#library = library
        this.#package = packageDir
        this.#entry = entry
        this.#texts = new Map([[entry, text]])
    }

    read(file: string, text: string): void {
        this.#texts.set(file, text)
    }

    files(): readonly string[] {
        return [...this.#texts.keys()].filter(
            (file) => !this.#isTailwinds(file)
        )
    }

    /** The place `error`, thrown by a load through `hooks`, is about: the entry's own file when no stylesheet shows it. */
    async placeOf(
        error: unknown,
        hooks: TwLoadHooks
    ): Promise<StylesheetPlace> {
        const texts = new Map(
            [...this.#texts].filter(([file]) => !this.#isTailwinds(file))
        )
        if (error instanceof NotLoadedError) return this.#bringing(error, texts)
        const message = messageOf(error)
        return (
            (await this.#alone(message, texts, hooks)) ??
            (await this.#thrown(message, texts, hooks)) ??
            (await this.#blamed(message, texts, hooks)) ?? {
                file: this.#entry,
                line: null,
                column: null,
                exact: false,
            }
        )
    }

    #isTailwinds(file: string): boolean {
        return file.startsWith(this.#package + path.sep)
    }

    /**
     * The stylesheet that brings in what fails: the one Tailwind asks for it alone, and the line that writes it. `load`
     * counts the loads of the same module before the one that fails: of two statements that bring in one file (with
     * other options), the second's.
     */
    async #bringing(
        { kind, id, base }: Pick<NotLoadedError, 'kind' | 'id' | 'base'>,
        texts: ReadonlyMap<string, string>,
        load = 0
    ): Promise<StylesheetPlace> {
        const beside = [...texts].filter(
            ([file]) => path.dirname(file) === base
        )
        const places: StylesheetPlace[] = []
        for (const [file, text] of beside)
            if ((await this.#broughtBy(file, text))[kind].has(id)) {
                const offsets = offsetsOf(text, kind, id)
                if (offsets.length === 0) places.push(inFile(file))
                for (const at of offsets)
                    places.push({ file, ...positionOf(text, at), exact: true })
            }
        const place = places[load] ?? places[0]
        if (place !== undefined) return place
        return {
            file: beside[0]?.[0] ?? this.#entry,
            line: null,
            column: null,
            exact: beside.length === 1,
        }
    }

    /** What Tailwind asks for when it reads `text` alone, as it is written. */
    async #broughtBy(
        file: string,
        text: string
    ): Promise<Readonly<Record<Brought, ReadonlySet<string>>>> {
        const asked = {
            stylesheet: new Set<string>(),
            module: new Set<string>(),
        }
        const alone = aloneAt(file)
        await this.#failure(text, {
            ...alone,
            loadStylesheet(id, base) {
                asked.stylesheet.add(id)
                return alone.loadStylesheet(id, base)
            },
            loadModule(id, base, hint) {
                asked.module.add(id)
                return alone.loadModule(id, base, hint)
            },
        })
        return asked
    }

    /** The first stylesheet that fails with `message` when Tailwind reads it alone, with its line from 4.2 on. */
    async #alone(
        message: string,
        texts: ReadonlyMap<string, string>,
        hooks: TwLoadHooks
    ): Promise<StylesheetPlace | null> {
        for (const [file, text] of texts) {
            const alone = await this.#failure(text, aloneAt(file))
            if (alone === null) continue
            const { text: reason, ...place } = withoutPlace(alone, file)
            if (reason !== withoutPlace(message, file).text) continue
            return place.line === null
                ? this.#moduleIn(file, message, texts, hooks)
                : { file, ...place, exact: true }
        }
        return null
    }

    /** The statement that brings in the module whose own function throws `message` when Tailwind runs it. */
    async #thrown(
        message: string,
        texts: ReadonlyMap<string, string>,
        hooks: TwLoadHooks
    ): Promise<StylesheetPlace | null> {
        const threw: {
            readonly id: string
            readonly base: string
            readonly load: number
        }[] = []
        /** How many times each module was loaded so far, by base and id. */
        const loads = new Map<string, number>()
        const imports = new Map<string, string>()
        const failed = await this.#failure(texts.get(this.#entry) ?? '', {
            ...hooks,
            async loadStylesheet(id, base) {
                const sheet = await hooks.loadStylesheet(id, base)
                imports.set(`${base}\0${id}`, sheet.path)
                return sheet
            },
            async loadModule(id, base, hint) {
                const key = `${base}\0${id}`
                const load = loads.get(key) ?? 0
                loads.set(key, load + 1)
                const loaded = await hooks.loadModule(id, base, hint)
                return {
                    ...loaded,
                    module: watchedModule(loaded.module, () =>
                        threw.push({ id, base, load })
                    ),
                }
            },
        })
        const last = threw.at(-1)
        if (failed !== message || last === undefined) return null
        // Tailwind loads modules after inlining imports, so their load numbers
        // follow the flattened document, not the order stylesheets were read.
        const places = [
            ...modulePlaces(this.#entry, this.#texts, imports, last),
        ]
        const place = places[last.load]
        if (
            places.length === loads.get(`${last.base}\0${last.id}`) &&
            place !== undefined &&
            !this.#isTailwinds(place.file)
        )
            return place
        return this.#bringing(
            { kind: 'module', id: last.id, base: last.base },
            texts,
            last.load
        )
    }

    /**
     * The stylesheet to blame for `message` in the whole entry. When it stays while no stylesheet shows its rules, the
     * one whose modules (`@plugin`, `@config`) show it; else the one whose rules do while every other's are left out, or
     * without whose rules the entry compiles.
     */
    async #blamed(
        message: string,
        texts: ReadonlyMap<string, string>,
        hooks: TwLoadHooks
    ): Promise<StylesheetPlace | null> {
        const files = [...texts.keys()]
        const failure = (shown: (file: string) => Shown) =>
            this.#compiled(texts, hooks, shown)
        if ((await failure(() => 'links')) === message) {
            for (const file of files) {
                const only = await failure((at) =>
                    at === file ? 'links' : 'sheets'
                )
                if (only === message)
                    return this.#moduleIn(file, message, texts, hooks)
            }
            return null
        }
        for (const file of files) {
            const only = await failure((at) => (at === file ? 'all' : 'links'))
            if (only === message) return inFile(file)
        }
        const without: string[] = []
        for (const file of files) {
            const rest = await failure((at) => (at === file ? 'links' : 'all'))
            if (rest === null) without.push(file)
        }
        const [only] = without
        return only !== undefined && without.length === 1 ? inFile(only) : null
    }

    /**
     * The place of `message`, an error in `file`: the statement that brings in the module it is about, when it is about
     * one. Tailwind takes modules as they stand, so it is the first one the error comes with while those after it are left out.
     */
    async #moduleIn(
        file: string,
        message: string,
        texts: ReadonlyMap<string, string>,
        hooks: TwLoadHooks
    ): Promise<StylesheetPlace> {
        const text = withoutComments(texts.get(file) ?? '')
        const modules = [...text.matchAll(MODULES)]
        for (const [at, { index }] of modules.entries()) {
            const next = modules[at + 1]?.index ?? text.length
            const failed = await this.#compiled(
                new Map(texts).set(
                    file,
                    text.slice(0, next) + text.slice(next).replace(MODULES, '')
                ),
                hooks,
                (other) => (other === file ? 'links' : 'sheets')
            )
            if (failed === message)
                return { file, ...positionOf(text, index), exact: true }
        }
        return inFile(file)
    }

    /** The message the whole entry fails with when each stylesheet of the project, of `texts`, is `shown` so. */
    #compiled(
        texts: ReadonlyMap<string, string>,
        hooks: TwLoadHooks,
        shown: (file: string) => Shown
    ): Promise<string | null> {
        const textOf = (file: string, text: string) =>
            this.#isTailwinds(file) ? text : part(text, shown(file))
        return this.#failure(
            textOf(this.#entry, texts.get(this.#entry) ?? ''),
            {
                ...hooks,
                async loadStylesheet(id, base) {
                    const sheet = await hooks.loadStylesheet(id, base)
                    const text = texts.get(sheet.path) ?? sheet.content
                    return { ...sheet, content: textOf(sheet.path, text) }
                },
            }
        )
    }

    /** The message Tailwind fails with on `css`; `null` when it compiles. */
    async #failure(css: string, hooks: TwLoadHooks): Promise<string | null> {
        try {
            await this.#library.compile(css, hooks)
            return null
        } catch (error) {
            return messageOf(error)
        }
    }
}

/** The place of an error in `file` that Tailwind names no line for. */
const inFile = (file: string): StylesheetPlace => ({
    file,
    line: null,
    column: null,
    exact: true,
})

/** The loads of a stylesheet Tailwind reads alone: what it brings in is empty. */
const aloneAt = (file: string): TwLoadHooks => ({
    base: path.dirname(file),
    from: file,
    loadStylesheet: async () => ({
        path: file,
        base: path.dirname(file),
        content: '',
    }),
    loadModule: async (_id, base, hint) => ({
        path: file,
        base,
        module: hint === 'config' ? {} : () => undefined,
    }),
})

/** Where `css` writes each statement that brings in `id`, in order; none when it stands in none as a plain string. */
function offsetsOf(css: string, kind: Brought, id: string): number[] {
    return [...withoutComments(css).matchAll(BRINGING[kind])]
        .filter((statement) =>
            ['"', "'"].some((quote) =>
                statement[0].includes(quote + id + quote)
            )
        )
        .map((statement) => statement.index)
}

/** The matching module statements, with each resolved stylesheet visited at its import's position. */
function* modulePlaces(
    file: string,
    texts: ReadonlyMap<string, string>,
    imports: ReadonlyMap<string, string>,
    module: { readonly id: string; readonly base: string },
    ancestors: ReadonlySet<string> = new Set()
): Iterable<StylesheetPlace> {
    const text = texts.get(file)
    if (text === undefined || ancestors.has(file)) return
    const base = path.dirname(file)
    const chain = new Set(ancestors).add(file)
    for (const statement of withoutComments(text).matchAll(LINKS)) {
        const link =
            /^@(import|reference|plugin|config)\s+(["'])(.*?)\2/su.exec(
                statement[0]
            )
        const id = link?.[3]
        if (id === undefined) continue
        if (link?.[1] === 'import' || link?.[1] === 'reference') {
            const imported = imports.get(`${base}\0${id}`)
            if (imported !== undefined)
                yield* modulePlaces(imported, texts, imports, module, chain)
        } else if (base === module.base && id === module.id) {
            yield { file, ...positionOf(text, statement.index), exact: true }
        }
    }
}

/** The 1-based line and column of `offset`. */
function positionOf(
    text: string,
    offset: number
): { line: number; column: number } {
    const before = text.slice(0, offset)
    return {
        line: before.split('\n').length,
        column: offset - before.lastIndexOf('\n'),
    }
}

/** A message given with `from`: Tailwind 4.2+ starts a syntax error's with `<file>:<line>:<column>: `. */
function withoutPlace(
    message: string,
    file: string
): { text: string; line: number | null; column: number | null } {
    const place = message.startsWith(`${file}:`)
        ? /^(\d+):(\d+): /u.exec(message.slice(file.length + 1))
        : null
    return place === null
        ? { text: message, line: null, column: null }
        : {
              text: message.slice(file.length + 1 + place[0].length),
              line: Number(place[1]),
              column: Number(place[2]),
          }
}
