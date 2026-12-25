/**
 * One installed Tailwind, loaded as Tailwind loads a project's stylesheet: the design system of an entry CSS, with the
 * plugins, configs and stylesheets it names. This is the oracle's only source of facts. Nothing here comes from another
 * package of the workspace, and nothing asks Tailwind for its completion lists.
 */
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** The entry stylesheet a design system is loaded from. */
export interface OracleSheet {
    /** The directory its relative imports, plugins and configs resolve from. */
    readonly base: string
    readonly css: string
}

/** A registered utility: its kind, and the function Tailwind compiles a candidate with. */
export interface Registration {
    readonly kind: string
    readonly compileFn: (candidate: unknown) => unknown
}

export type VariantKind = 'static' | 'functional' | 'compound' | 'arbitrary'

/** What the oracle uses of Tailwind's design system. */
export interface OracleDesignSystem {
    readonly utilities: {
        keys(kind: 'static' | 'functional'): Iterable<string>
        get(name: string): readonly Registration[]
    }
    readonly variants: {
        keys(): Iterable<string>
        kind(name: string): VariantKind
        /** The registration, when the release shows it: the function that applies the variant to a rule. */
        get?(name: string):
            | {
                  readonly applyFn?: (
                      rule: unknown,
                      variant: unknown
                  ) => unknown
              }
            | undefined
    }
    readonly theme: {
        readonly prefix: string | null
        entries(): Iterable<
            readonly [string, { readonly value: unknown; options: number }]
        >
        keysInNamespaces(namespaces: readonly string[]): readonly string[]
    }
    candidatesToCss(candidates: readonly string[]): readonly (string | null)[]
    parseVariant(segment: string): unknown
    /** The parsed readings of a candidate, when the release shows them. */
    parseCandidate?(candidate: string): Iterable<unknown>
}

type Loader = (
    css: string,
    options: Readonly<Record<string, unknown>>
) => Promise<unknown>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
    (typeof value === 'object' && value !== null) || typeof value === 'function'

const hasMethods = (value: unknown, names: readonly string[]): boolean =>
    isRecord(value) && names.every((name) => typeof value[name] === 'function')

const isDesignSystem = (value: unknown): value is OracleDesignSystem =>
    isRecord(value) &&
    hasMethods(value, ['candidatesToCss', 'parseVariant']) &&
    hasMethods(value['utilities'], ['keys', 'get']) &&
    hasMethods(value['variants'], ['keys', 'kind']) &&
    hasMethods(value['theme'], ['entries', 'keysInNamespaces'])

const isLoader = (value: unknown): value is Loader =>
    typeof value === 'function'

interface Manifest {
    readonly version: string
    readonly exports: Readonly<Record<string, unknown>>
}

function manifestOf(directory: string): Manifest {
    const value: unknown = JSON.parse(
        readFileSync(path.join(directory, 'package.json'), 'utf8')
    )
    if (
        !isRecord(value) ||
        typeof value['version'] !== 'string' ||
        !isRecord(value['exports'])
    )
        throw new Error(`${directory} is not a Tailwind package`)
    return { version: value['version'], exports: value['exports'] }
}

/** The file an export target names under `condition` (or its default). */
function targetOf(target: unknown, condition: string): string | null {
    if (typeof target === 'string') return target
    if (!isRecord(target)) return null
    return (
        targetOf(target[condition] ?? null, condition) ??
        targetOf(target['default'] ?? null, condition)
    )
}

export class InstalledTailwind {
    /** The `tailwindcss` package directory. */
    readonly directory: string
    readonly version: string
    readonly #manifest: Manifest

    constructor(directory: string) {
        this.directory = directory
        this.#manifest = manifestOf(directory)
        this.version = this.#manifest.version
    }

    /** The directory of the JavaScript the package ships. */
    get bundle(): string {
        return path.dirname(this.#file('.', 'import'))
    }

    /** A design system freshly loaded from `sheet`; nothing is shared between two calls but Node's module cache. */
    async load(sheet: OracleSheet): Promise<OracleDesignSystem> {
        const module: unknown = await import(
            pathToFileURL(this.#file('.', 'import')).href
        )
        const loader = isRecord(module)
            ? module['__unstable__loadDesignSystem']
            : null
        if (!isLoader(loader))
            throw new Error(
                `tailwindcss ${this.version} exports no __unstable__loadDesignSystem`
            )
        const system = await loader(sheet.css, {
            base: sheet.base,
            loadStylesheet: async (id: string, base: string) =>
                this.#stylesheet(id, base),
            loadModule: async (id: string, base: string) => {
                const file = this.#module(id, base)
                const loaded: unknown = await import(pathToFileURL(file).href)
                return {
                    path: file,
                    base: path.dirname(file),
                    module:
                        isRecord(loaded) && 'default' in loaded
                            ? loaded['default']
                            : loaded,
                }
            },
        })
        if (!isDesignSystem(system))
            throw new Error(
                `tailwindcss ${this.version}: the design system lacks a member the oracle reads`
            )
        return system
    }

    #file(subpath: string, condition: string): string {
        const target = targetOf(this.#manifest.exports[subpath], condition)
        if (target === null)
            throw new Error(
                `tailwindcss ${this.version} has no export ${subpath} (${condition})`
            )
        return path.resolve(this.directory, target)
    }

    #stylesheet(id: string, base: string) {
        const file = id.startsWith('.')
            ? path.resolve(base, id)
            : id === 'tailwindcss' || id.startsWith('tailwindcss/')
              ? this.#file(`.${id.slice('tailwindcss'.length)}`, 'style')
              : createRequire(path.join(base, 'entry.js')).resolve(id)
        return {
            path: file,
            base: path.dirname(file),
            content: readFileSync(file, 'utf8'),
        }
    }

    #module(id: string, base: string): string {
        const local = path.resolve(base, id)
        return existsSync(local)
            ? local
            : createRequire(path.join(base, 'entry.js')).resolve(id)
    }
}
