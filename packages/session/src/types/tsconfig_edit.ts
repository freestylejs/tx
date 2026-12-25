import fs from 'node:fs/promises'
import path from 'node:path'
import {
    type EffectiveSpecs,
    readEffectiveSpecs,
    selects,
} from './tsconfig_file_set.ts'
import { exclusionAdvice } from './tsconfig_inclusion.ts'

/** The tsconfig that owns the app's sources: create-vite's app config first (as TX0009 judges it). */
const OWNER_TSCONFIGS = ['tsconfig.app.json', 'tsconfig.json'] as const

/** What `tx init` did to make the owner tsconfig include the generated `env.d.ts`. */
export type EnvInclusion =
    /** The tsconfig already includes it, or holds nothing init can edit safely. */
    | { readonly kind: 'unchanged' }
    /** The path was added; `tsconfig` is project-relative. */
    | { readonly kind: 'updated'; readonly tsconfig: string }
    /** The tsconfig inherits its `include` or `files`: an own key would replace it, so the advice names the config to edit. */
    | { readonly kind: 'inherited'; readonly advice: string }
    /** An `exclude` spec removes the path from any `include`: nothing is written; the advice names the `files` line (TX0009's). */
    | { readonly kind: 'excluded'; readonly advice: string }
    /** There is no tsconfig yet: the advice names the path to include in the one the project adds. */
    | { readonly kind: 'absent'; readonly advice: string }

/** One JSONC token: a string, a punctuator or a bare literal, with its offsets. */
interface Token {
    readonly text: string
    readonly start: number
    readonly end: number
}

/** The top-level object of a tsconfig, as offsets into its text. */
interface TopLevel {
    readonly open: number
    /** The end of the last property's value, or `null` for an empty object. */
    readonly lastValueEnd: number | null
    /** The indentation of the first property, `null` for an empty object. */
    readonly indent: string | null
    /** Per own key, its value's array: the `[` offset and the end of its last element. */
    readonly arrays: ReadonlyMap<
        string,
        { readonly open: number; readonly lastEnd: number | null } | 'other'
    >
}

/**
 * The tsconfig edit of `tx init` (getting-started, "Prepare authoring types"): the owner tsconfig (the one TX0009
 * judges, or the first config a solution tsconfig references) gets the generated `env.d.ts` as TypeScript selects
 * files (`tsconfig_file_set.ts`):
 * - its own `include`, else its own `files`: the path is appended after the last element, so comments stay;
 * - an `include` or `files` it inherits through `extends`: nothing is written, since an own key replaces the
 *   inherited one; the advice names the declaring config and the path relative to it;
 * - an `exclude` spec that removes the path: nothing is written, since `exclude` filters every `include` line; the
 *   advice is TX0009's `files` line (`exclusionAdvice`);
 * - neither: `"include": ["**\/*", <env>]` as its last property, since the default include skips `.tx/`;
 * - no tsconfig: nothing is written; the advice names the path to include.
 */
export class TsconfigEditor {
    readonly #root: string

    constructor(root: string) {
        this.#root = root
    }

    async include(envFile: string): Promise<EnvInclusion> {
        const owner = await this.#owner()
        if (owner === null)
            return {
                kind: 'absent',
                advice: `No tsconfig.json yet: when you add one (or your framework generates it), add "${this.#name(envFile)}" to its "include"; a wildcard such as "**/*.ts" skips the .tx directory.`,
            }
        const target = await this.#target(owner, envFile)
        if (target === null || selects(target, envFile))
            return { kind: 'unchanged' }
        const exclusion = exclusionAdvice(target, envFile, (file) =>
            this.#name(file)
        )
        if (exclusion !== null)
            return {
                kind: 'excluded',
                advice: `${exclusion.cause}, so tx init left it unchanged: ${exclusion.fix}.`,
            }
        const text = await fs.readFile(target.file, 'utf8')
        const top = topLevel(text)
        if (top === null) return { kind: 'unchanged' }
        const entry = relativeTo(target.file, envFile)
        const own = top.arrays.get('include') ?? top.arrays.get('files')
        if (own === 'other') return { kind: 'unchanged' }
        if (own !== undefined)
            return this.#write(
                target.file,
                own.lastEnd === null
                    ? splice(text, own.open + 1, `"${entry}"`)
                    : splice(text, own.lastEnd, `, "${entry}"`)
            )
        const inherited = target.include ?? target.files
        if (inherited !== null) {
            const key = target.include ? 'include' : 'files'
            const base = this.#name(inherited.config)
            return {
                kind: 'inherited',
                advice: `${this.#name(target.file)} takes its "${key}" from ${base} through extends, so tx init left it unchanged: add "${relativeTo(inherited.config, envFile)}" to the "${key}" of ${base}.`,
            }
        }
        const property = `"include": ["**/*", "${entry}"]`
        const indent = top.indent ?? '    '
        return this.#write(
            target.file,
            top.lastValueEnd === null
                ? splice(text, top.open + 1, `\n${indent}${property}\n`)
                : splice(text, top.lastValueEnd, `,\n${indent}${property}`)
        )
    }

    async #owner(): Promise<string | null> {
        for (const name of OWNER_TSCONFIGS) {
            const file = path.join(this.#root, name)
            if ((await fs.stat(file).catch(() => null))?.isFile()) return file
        }
        return null
    }

    /** The config to edit: the owner, or a solution config's first reference (where TX0009 points). */
    async #target(
        owner: string,
        envFile: string
    ): Promise<EffectiveSpecs | null> {
        const specs = await readEffectiveSpecs(owner)
        if (specs === null) return null
        const solution =
            specs.include === null &&
            specs.files !== null &&
            specs.files.specs.length === 0 &&
            specs.references.length > 0
        if (!solution) return specs
        for (const reference of specs.references) {
            const child = await readEffectiveSpecs(reference)
            if (child === null) return null
            if (selects(child, envFile)) return child
        }
        return readEffectiveSpecs(specs.references[0]!)
    }

    async #write(file: string, text: string): Promise<EnvInclusion> {
        const staged = `${file}.tx-${process.pid}.tmp`
        try {
            await fs.writeFile(staged, text, { flag: 'wx' })
            await fs.rename(staged, file)
        } finally {
            await fs.rm(staged, { force: true })
        }
        return { kind: 'updated', tsconfig: this.#name(file) }
    }

    #name(file: string): string {
        const relative = path.relative(this.#root, file)
        return relative.startsWith('..') || path.isAbsolute(relative)
            ? file
            : relative.split(path.sep).join('/')
    }
}

function relativeTo(config: string, file: string): string {
    return path.relative(path.dirname(config), file).split(path.sep).join('/')
}

function splice(text: string, at: number, insert: string): string {
    return `${text.slice(0, at)}${insert}${text.slice(at)}`
}

/** JSONC tokens: strings, `{ } [ ] : ,` and bare literals; comments and whitespace skipped. */
function tokens(text: string): Token[] {
    const out: Token[] = []
    let index = 0
    while (index < text.length) {
        const character = text[index]!
        if (/\s/u.test(character)) index += 1
        else if (text.startsWith('//', index)) {
            while (index < text.length && text[index] !== '\n') index += 1
        } else if (text.startsWith('/*', index)) {
            const end = text.indexOf('*/', index + 2)
            index = end === -1 ? text.length : end + 2
        } else if (character === '"') {
            let end = index + 1
            while (end < text.length && text[end] !== '"')
                end += text[end] === '\\' ? 2 : 1
            out.push({
                text: text.slice(index, end + 1),
                start: index,
                end: end + 1,
            })
            index = end + 1
        } else if ('{}[]:,'.includes(character)) {
            out.push({ text: character, start: index, end: index + 1 })
            index += 1
        } else {
            let end = index
            while (end < text.length && !/[\s{}[\]:,"/]/u.test(text[end]!))
                end += 1
            end = Math.max(end, index + 1)
            out.push({ text: text.slice(index, end), start: index, end })
            index = end
        }
    }
    return out
}

/** The index after the value starting at `at` (a nested object or array is skipped whole). */
function skipValue(list: readonly Token[], at: number): number {
    const first = list[at]
    if (first === undefined) return at
    if (first.text !== '{' && first.text !== '[') return at + 1
    let depth = 0
    for (let index = at; index < list.length; index += 1) {
        const text = list[index]!.text
        if (text === '{' || text === '[') depth += 1
        else if (text === '}' || text === ']') {
            depth -= 1
            if (depth === 0) return index + 1
        }
    }
    return list.length
}

/** The array starting at token `at`: its `[` and the end of its last element (a trailing comma ignored). */
function arrayOf(
    list: readonly Token[],
    at: number
): { readonly open: number; readonly lastEnd: number | null } {
    const close = skipValue(list, at) - 1
    let lastEnd: number | null = null
    for (let index = at + 1; index < close;) {
        const next = skipValue(list, index)
        lastEnd = list[next - 1]!.end
        index = list[next]?.text === ',' ? next + 1 : next
    }
    return { open: list[at]!.start, lastEnd }
}

/** The top-level object's shape; `null` when the text is not one object. */
function topLevel(text: string): TopLevel | null {
    const list = tokens(text)
    if (list[0]?.text !== '{') return null
    const arrays = new Map<
        string,
        { readonly open: number; readonly lastEnd: number | null } | 'other'
    >()
    let lastValueEnd: number | null = null
    let indent: string | null = null
    let index = 1
    while (index < list.length && list[index]!.text !== '}') {
        const key = list[index]!
        if (!key.text.startsWith('"') || list[index + 1]?.text !== ':')
            return null
        if (indent === null) {
            const line = text.lastIndexOf('\n', key.start)
            const lead = text.slice(line + 1, key.start)
            indent = /^[ \t]+$/u.test(lead) ? lead : null
        }
        const name = keyName(key.text)
        if (name === null) return null
        const valueAt = index + 2
        const after = skipValue(list, valueAt)
        if (after === valueAt) return null
        if (name === 'include' || name === 'files')
            arrays.set(
                name,
                list[valueAt]!.text === '[' ? arrayOf(list, valueAt) : 'other'
            )
        lastValueEnd = list[after - 1]!.end
        index = list[after]?.text === ',' ? after + 1 : after
    }
    if (list[index]?.text !== '}') return null
    return { open: list[0]!.start, lastValueEnd, indent, arrays }
}

function keyName(text: string): string | null {
    try {
        return JSON.parse(text) as string
    } catch {
        return null
    }
}
