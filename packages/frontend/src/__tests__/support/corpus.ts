/**
 * The frontend corpus, copied from an earlier version of this repository into `fixtures/corpus` with a `.txt` suffix
 * so no tool formats, lints, type-checks or runs it:
 *
 * - `frontend-js/`: every file of that version's `packages/frontend-js/__test__` (the old frontend's test corpus);
 * - `examples/`: every script source of its `examples/**` (dashboard, design-system, react).
 *
 * Besides each file itself, the source snippets the old tests feed the frontend are extracted from the test files:
 * every string or plain template literal, and every `[...].join("\n")` of string literals, that reads as code.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    child,
    children,
    field,
    forEachChild,
    type AstNode,
} from '../../ast.ts'
import { OxcSourceParser } from '../../parser.ts'
import { SourceText } from '../../source_text.ts'

export interface CorpusSource {
    /** A label: the fixture path, or the fixture path and the snippet's offset. */
    readonly label: string
    /** The file name the source is parsed as (its extension picks the language). */
    readonly fileName: string
    readonly text: string
    readonly kind: 'file' | 'snippet'
}

const CORPUS = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'fixtures',
    'corpus'
)

function walk(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true })
        .flatMap((entry) => {
            const full = path.join(directory, entry.name)
            return entry.isDirectory()
                ? walk(full)
                : entry.name.endsWith('.txt')
                  ? [full]
                  : []
        })
        .toSorted()
}

/** Every corpus file, parsed under its original name. */
export function corpusFiles(): CorpusSource[] {
    return walk(CORPUS).map((file) => {
        const relative = path.relative(CORPUS, file).replace(/\.txt$/u, '')
        return {
            label: relative,
            fileName: `/corpus/${relative}`,
            text: readFileSync(file, 'utf8'),
            kind: 'file',
        }
    })
}

const CODE_MARKERS =
    /\b(?:import|export|const|let|function|class|type|interface|return)\b|=>|\btx\./u

function stringValue(node: AstNode | undefined): string | undefined {
    if (!node) return undefined
    if (node.type === 'Literal' && typeof field(node, 'value') === 'string')
        return field(node, 'value') as string
    if (
        node.type === 'TemplateLiteral' &&
        children(node, 'expressions').length === 0
    ) {
        const quasi = children(node, 'quasis')[0]
        const cooked = quasi
            ? field(field(quasi, 'value') as AstNode, 'cooked')
            : undefined
        return typeof cooked === 'string' ? cooked : undefined
    }
    return undefined
}

/** `[...strings].join(separator)` as one text. */
function joinedArray(node: AstNode): string | undefined {
    if (node.type !== 'CallExpression') return undefined
    const callee = child(node, 'callee')
    if (callee?.type !== 'MemberExpression') return undefined
    const property = child(callee, 'property')
    const array = child(callee, 'object')
    if (
        !property ||
        field(property, 'name') !== 'join' ||
        array?.type !== 'ArrayExpression'
    )
        return undefined
    const separator = stringValue(children(node, 'arguments')[0])
    const parts = children(array, 'elements').map(stringValue)
    if (
        separator === undefined ||
        parts.length === 0 ||
        parts.some((part) => part === undefined)
    )
        return undefined
    return parts.join(separator)
}

/** The code snippets inside one test file. */
export function snippetsOf(file: CorpusSource): CorpusSource[] {
    const parsed = new OxcSourceParser().parse(
        file.fileName,
        new SourceText(file.text)
    )
    if (!parsed.ok) return []
    const found = new Map<string, number>()
    const visit = (node: AstNode): void => {
        const joined = joinedArray(node)
        const value = joined ?? stringValue(node)
        if (
            value !== undefined &&
            value.length >= 12 &&
            CODE_MARKERS.test(value) &&
            !found.has(value)
        ) {
            found.set(value, node.start)
        }
        if (joined === undefined) forEachChild(node, visit)
    }
    visit(parsed.program)
    return [...found].map(([text, start]) => ({
        label: `${file.label}@${start}`,
        fileName: `/snippet/${path.basename(file.label)}-${start}.tsx`,
        text,
        kind: 'snippet' as const,
    }))
}

/** Every file of the corpus and every snippet of its test files. */
export function corpusSources(): CorpusSource[] {
    const files = corpusFiles()
    const snippets = files
        .filter((file) => file.label.startsWith('frontend-js/'))
        .flatMap(snippetsOf)
    return [...files, ...snippets]
}
