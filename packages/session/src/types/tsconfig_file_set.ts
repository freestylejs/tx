import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * The effective `include`, `files` and `exclude` of a tsconfig as TypeScript
 * settles them (JSONC, `extends` as a path, a package or a list), and whether
 * a file is in the set they select. Only what deciding "is this file part of
 * the program" needs: no compiler options, no file system walk.
 */

/** One of the three keys, as the config that declares it wrote it. */
export interface DeclaredSpecs {
    readonly specs: readonly string[]
    /** The declaring config, absolute; its directory is the specs' base. */
    readonly config: string
}

export interface EffectiveSpecs {
    readonly file: string
    readonly include: DeclaredSpecs | null
    readonly files: DeclaredSpecs | null
    readonly exclude: DeclaredSpecs | null
    /** The configs `references` names, absolute. */
    readonly references: readonly string[]
}

type Key = 'include' | 'files' | 'exclude'

/** TypeScript's exclude when none is written (the `outDir` is not modelled). */
const DEFAULT_EXCLUDE = ['node_modules', 'bower_components', 'jspm_packages']

/** Reads `file`'s effective specs; `null` when it, or a config it extends, cannot be read. */
export async function readEffectiveSpecs(
    file: string
): Promise<EffectiveSpecs | null> {
    const own = await readConfig(file)
    if (own === null) return null
    const merged = await mergedSpecs(file, own, new Set())
    if (merged === null) return null
    const references = Array.isArray(own.references)
        ? own.references.flatMap((reference: unknown) => {
              const target = (reference as { path?: unknown } | null)?.path
              if (typeof target !== 'string') return []
              const resolved = path.resolve(path.dirname(file), target)
              return [
                  resolved.endsWith('.json')
                      ? resolved
                      : path.join(resolved, 'tsconfig.json'),
              ]
          })
        : []
    return { file, ...merged, references }
}

/** Whether `target` (absolute) is in the program the specs select. */
export function selects(specs: EffectiveSpecs, target: string): boolean {
    const listed = (specs.files?.specs ?? []).some(
        (spec) =>
            path.resolve(path.dirname(specs.files!.config), spec) === target
    )
    if (listed) return true
    const include =
        specs.include ??
        (specs.files === null ? { specs: ['**/*'], config: specs.file } : null)
    if (include === null) return false
    if (!include.specs.some((spec) => matches(include.config, spec, target)))
        return false
    const exclude = specs.exclude ?? {
        specs: DEFAULT_EXCLUDE,
        config: specs.file,
    }
    return !exclude.specs.some((spec) =>
        matches(exclude.config, spec, target, true)
    )
}

/**
 * The written `exclude` spec that removes `target` from what `include` selects, with the config that declares it;
 * `null` when none matches. TypeScript filters `include` by `exclude` but never `files`, so a path such a spec
 * matches is selected only through `files`.
 */
export function excludingSpec(
    specs: EffectiveSpecs,
    target: string
): { readonly spec: string; readonly config: string } | null {
    const exclude = specs.exclude
    if (exclude === null) return null
    const spec = exclude.specs.find((written) =>
        matches(exclude.config, written, target, true)
    )
    return spec === undefined ? null : { spec, config: exclude.config }
}

/** The config's own keys over its bases' (the last `extends` entry wins), each with its declaring config. */
async function mergedSpecs(
    file: string,
    own: Record<string, unknown>,
    seen: ReadonlySet<string>
): Promise<Record<Key, DeclaredSpecs | null> | null> {
    if (seen.has(file)) return null
    const next = new Set(seen).add(file)
    const merged: Record<Key, DeclaredSpecs | null> = {
        include: null,
        files: null,
        exclude: null,
    }
    const bases =
        typeof own.extends === 'string'
            ? [own.extends]
            : Array.isArray(own.extends)
              ? own.extends.filter(
                    (item): item is string => typeof item === 'string'
                )
              : []
    for (const specifier of bases) {
        const base = await resolveExtends(path.dirname(file), specifier)
        const config = base === null ? null : await readConfig(base)
        if (base === null || config === null) return null
        const inherited = await mergedSpecs(base, config, next)
        if (inherited === null) return null
        for (const key of ['include', 'files', 'exclude'] as const)
            merged[key] = inherited[key] ?? merged[key]
    }
    for (const key of ['include', 'files', 'exclude'] as const) {
        const value = own[key]
        if (Array.isArray(value))
            merged[key] = {
                specs: value.filter(
                    (item): item is string => typeof item === 'string'
                ),
                config: file,
            }
    }
    return merged
}

/** An `extends` entry: a path (`.json` optional), or a package's config (its `tsconfig` field, else `tsconfig.json`). */
async function resolveExtends(
    directory: string,
    specifier: string
): Promise<string | null> {
    if (specifier.startsWith('.') || path.isAbsolute(specifier))
        return existingJson(path.resolve(directory, specifier))
    for (let current = directory; ; current = path.dirname(current)) {
        const candidate = path.join(current, 'node_modules', specifier)
        const found = await packageConfig(candidate, specifier)
        if (found !== null) return found
        if (path.dirname(current) === current) return null
    }
}

async function packageConfig(
    candidate: string,
    specifier: string
): Promise<string | null> {
    const parts = specifier.split('/')
    const isPackage = parts.length === (specifier.startsWith('@') ? 2 : 1)
    if (!isPackage) return existingJson(candidate)
    const manifest = await readJson(path.join(candidate, 'package.json'))
    const field = (manifest as { tsconfig?: unknown } | null)?.tsconfig
    return existingJson(
        path.join(
            candidate,
            typeof field === 'string' ? field : 'tsconfig.json'
        )
    )
}

async function existingJson(file: string): Promise<string | null> {
    for (const name of file.endsWith('.json') ? [file] : [file, `${file}.json`])
        if ((await fs.stat(name).catch(() => null))?.isFile())
            return fs.realpath(name)
    return null
}

async function readConfig(
    file: string
): Promise<Record<string, unknown> | null> {
    const value = await readJson(file)
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

/** JSONC as tsconfig files are written: comments and trailing commas allowed. */
async function readJson(file: string): Promise<unknown> {
    const text = await fs.readFile(file, 'utf8').catch(() => null)
    if (text === null) return null
    try {
        return JSON.parse(stripJsonc(text))
    } catch {
        return null
    }
}

export function stripJsonc(text: string): string {
    let out = ''
    let index = 0
    while (index < text.length) {
        const character = text[index]!
        if (character === '"') {
            let end = index + 1
            while (end < text.length && text[end] !== '"')
                end += text[end] === '\\' ? 2 : 1
            out += text.slice(index, end + 1)
            index = end + 1
        } else if (text.startsWith('//', index)) {
            while (index < text.length && text[index] !== '\n') index += 1
        } else if (text.startsWith('/*', index)) {
            const end = text.indexOf('*/', index + 2)
            index = end === -1 ? text.length : end + 2
        } else {
            out += character
            index += 1
        }
    }
    return out.replaceAll(/,(\s*[}\]])/gu, '$1')
}

/**
 * TypeScript's spec matching: a last segment with no `.`, `*` or `?` names a
 * directory (`src` is `src/**\/*`); `*` and `?` stay in one segment; `**` is
 * any number of directories. In `include`, a wildcard never reaches a name
 * that starts with `.` (so `**\/*` skips `.tx/`); in `exclude` it does, and a
 * spec also excludes everything under it.
 */
function matches(
    config: string,
    spec: string,
    target: string,
    exclude = false
): boolean {
    const base = path.dirname(config)
    const absolute = path.resolve(base, spec).split(path.sep).join('/')
    const segments = absolute.split('/')
    if (!/[.*?]/u.test(segments.at(-1)!)) segments.push('**', '*')
    const parts = segments.map((segment) =>
        segment === '**' ? null : segmentPattern(segment, exclude)
    )
    const names = target.split(path.sep).join('/').split('/')
    return walk(parts, 0, names, 0, exclude)
}

function walk(
    parts: readonly (RegExp | null)[],
    part: number,
    names: readonly string[],
    name: number,
    prefix: boolean
): boolean {
    if (part === parts.length) return name === names.length || prefix
    const pattern = parts[part]!
    if (pattern === null) {
        if (walk(parts, part + 1, names, name, prefix)) return true
        for (let skip = name; skip < names.length - 1; skip += 1) {
            if (!prefix && names[skip]!.startsWith('.')) return false
            if (walk(parts, part + 1, names, skip + 1, prefix)) return true
        }
        return false
    }
    return (
        name < names.length &&
        pattern.test(names[name]!) &&
        walk(parts, part + 1, names, name + 1, prefix)
    )
}

function segmentPattern(segment: string, exclude: boolean): RegExp {
    const body = [...segment]
        .map((character) =>
            character === '*'
                ? '[^/]*'
                : character === '?'
                  ? '[^/]'
                  : character.replaceAll(/[.+^${}()|[\]\\]/gu, '\\$&')
        )
        .join('')
    const hidden = !exclude && /^[*?]/u.test(segment) ? '(?!\\.)' : ''
    return new RegExp(`^${hidden}${body}$`, 'u')
}
