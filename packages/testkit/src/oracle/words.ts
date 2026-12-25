/**
 * The oracle's vocabulary: which texts can be one value of a finite class, and the words the installed bundle and the
 * theme hold. A word is proposed wherever it stands; Tailwind's printed CSS alone decides what it is a class of.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { isRecord } from './guards.ts'

/** The workspace's JavaScript parser (Oxc, through its Vite); named at run time, so the kit's own bundle leaves it out. */
const PARSER_MODULE = 'vite'

export type Parse = (source: string) => unknown

export async function loadParser(): Promise<Parse> {
    const module: unknown = await import(PARSER_MODULE)
    const parse = isRecord(module) ? module['parseAst'] : null
    if (!isParse(parse)) throw new Error(`${PARSER_MODULE} exports no parseAst`)
    return parse
}

const isParse = (value: unknown): value is Parse => typeof value === 'function'

/** Numbers and percentages, which the finite obligation leaves out. */
const NUMERIC = /^[+-]?(?:\d+\.?\d*|\.\d+)%?$/u

/** What no value of a finite class holds: space, quotes, brackets, and the modifier, variant and important marks. */
export const NEVER = /[\s"'`()[\]{}:;,/!|\\]/u

/** Whether `word` can be the value of a class within the finite obligation. */
export const isFiniteWord = (word: string): boolean =>
    word !== '' && !NUMERIC.test(word) && !NEVER.test(word)

/** A text as written, its parts between separators, and each without the dashes that join it to a root. */
function* partsOf(text: string): Iterable<string> {
    for (const part of [text, ...text.split(/[\s,;|]+/u)]) {
        yield part
        yield part.replace(/^-+|-+$/gu, '')
    }
}

/** The texts a syntax tree holds: decoded string literals, template parts, and the keys of objects and classes. */
export function* textsOf(node: unknown): Iterable<string> {
    if (Array.isArray(node)) {
        for (const item of node) yield* textsOf(item)
        return
    }
    if (!isRecord(node)) return
    switch (node['type']) {
        case 'Literal':
            if (typeof node['value'] === 'string') yield node['value']
            return
        case 'TemplateElement': {
            const value = node['value']
            if (isRecord(value) && typeof value['cooked'] === 'string')
                yield value['cooked']
            return
        }
        case 'Property':
        case 'PropertyDefinition':
        case 'MethodDefinition': {
            const key = node['key']
            if (
                node['computed'] !== true &&
                isRecord(key) &&
                typeof key['name'] === 'string'
            )
                yield key['name']
        }
    }
    for (const value of Object.values(node)) yield* textsOf(value)
}

/** Every run of a word's dash-joined parts: what is left of it when a lookup joins a value to a beginning or an end. */
function* runsOf(word: string): Iterable<string> {
    const parts = word.split('-')
    for (let start = 0; start < parts.length; start++)
        for (let end = parts.length; end > start; end--)
            yield parts.slice(start, end).join('-')
}

/** The finite words of texts: each text whole, its parts between separators, and the runs of each. */
export function finiteWords(texts: Iterable<string>): Set<string> {
    const words = new Set<string>()
    for (const text of texts)
        for (const part of partsOf(text))
            if (isFiniteWord(part))
                for (const word of runsOf(part))
                    if (isFiniteWord(word)) words.add(word)
    return words
}

/** The finite words of JavaScript sources. */
export async function wordsOfSources(
    sources: Iterable<string>
): Promise<Set<string>> {
    const parse = await loadParser()
    const texts = new Set<string>()
    for (const source of sources)
        for (const text of textsOf(parse(source))) texts.add(text)
    return finiteWords(texts)
}

/** The finite words of every JavaScript file an installed package ships in `directory`. */
export const bundleWords = (directory: string): Promise<Set<string>> =>
    wordsOfSources(
        readdirSync(directory, { recursive: true, encoding: 'utf8' })
            .filter((file) => /\.[cm]?js$/u.test(file))
            .map((file) => readFileSync(path.join(directory, file), 'utf8'))
    )

/** Every suffix of a raw theme key, the whole name included; `_` also as the decimal point Tailwind reads it as. */
export function themeSuffixes(key: string): Set<string> {
    const parts = key.replace(/^--/u, '').split('-')
    const words = new Set<string>()
    for (let at = 0; at < parts.length; at++) {
        const suffix = parts.slice(at).join('-')
        for (const word of [suffix, suffix.replaceAll('_', '.')])
            if (isFiniteWord(word)) words.add(word)
    }
    return words
}
