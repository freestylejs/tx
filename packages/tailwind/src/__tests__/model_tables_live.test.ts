/**
 * I4 (architecture §11): TX owns no Tailwind facts, so `model` holds no class-name tables. Every string literal and template
 * text in model's sources is checked against the class list and the functional utility roots of each edge's own
 * Tailwind. A literal Tailwind takes as a class or a root is a table entry, unless it is a CSS property name (model's
 * key set: a utility may share a property's name) or one of the words of model's own records below.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { TX_CSS_PROPERTIES } from '@tailwind-x/model'
import { parseSync } from 'oxc-parser'
import { describe, test } from 'vitest'
import { EDGES, loadEdgeDesignSystem } from './edges.ts'

const MODEL_SRC = path.resolve(import.meta.dirname, '../../../model/src')

/** Words of model's own records that Tailwind also names, each with what it is in model. */
const RECORD_WORDS = new Map([
    ['inline', 'a `@theme` option (knowledge/evidence.ts ThemeOptionSchema)'],
    [
        'static',
        'a `@theme` option and a candidate kind (knowledge/evidence.ts)',
    ],
    ['object', 'a record field kind (records/define_record.ts)'],
    ['shadow', 'a portable theme value kind (packages/portable_themes.ts)'],
    ['ms', 'a vendor prefix (keys/properties.ts)'],
])

/** Each string a source spells: string literals and template text, with the files that spell it. */
function literalsOf(
    files: readonly { file: string; text: string }[]
): Map<string, string[]> {
    const literals = new Map<string, string[]>()
    const add = (value: string, file: string) =>
        literals.set(value, [...(literals.get(value) ?? []), file])
    const visit = (node: unknown, file: string): void => {
        if (node === null || typeof node !== 'object') return
        if (Array.isArray(node)) {
            for (const child of node) visit(child, file)
            return
        }
        const record = node as Record<string, unknown>
        if (record.type === 'Literal' && typeof record.value === 'string')
            add(record.value, file)
        const cooked = (record.value as { cooked?: unknown } | null)?.cooked
        if (record.type === 'TemplateElement' && typeof cooked === 'string')
            add(cooked, file)
        for (const [key, child] of Object.entries(record))
            if (key !== 'parent') visit(child, file)
    }
    for (const { file, text } of files)
        visit(parseSync(file, text).program, file)
    return literals
}

function modelSources(): { file: string; text: string }[] {
    const files: { file: string; text: string }[] = []
    const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) {
                if (entry.name !== '__tests__') walk(full)
            } else if (entry.name.endsWith('.ts'))
                files.push({
                    file: path.relative(MODEL_SRC, full),
                    text: readFileSync(full, 'utf8'),
                })
        }
    }
    walk(MODEL_SRC)
    return files
}

const PROPERTIES = new Set(TX_CSS_PROPERTIES)

/** The literals Tailwind takes as a class or a utility root that are neither a property nor a record word. */
function tableEntries(
    literals: ReadonlyMap<string, readonly string[]>,
    tailwindNames: ReadonlySet<string>
): string[] {
    return [...literals]
        .filter(
            ([value]) =>
                tailwindNames.has(value) &&
                !PROPERTIES.has(value) &&
                !RECORD_WORDS.has(value)
        )
        .map(([value, files]) => `${value} (${files.join(', ')})`)
        .sort()
}

const literals = literalsOf(modelSources())

describe('model holds no class-name tables (I4)', { timeout: 120_000 }, () => {
    for (const edge of EDGES)
        test(`against the classes and utility roots of Tailwind ${edge}`, async () => {
            const { ds } = await loadEdgeDesignSystem(edge)
            const names = new Set([
                ...ds.getClassList().map(([name]) => name),
                ...ds.utilities.keys('functional'),
            ])
            assert.ok(literals.size > 1000, `${literals.size} literals read`)
            assert.deepEqual(tableEntries(literals, names), [])
            // Control: a table of classes and roots in a model source is found on this edge; its property names
            // (`padding`, `flex`) are not entries.
            const planted = literalsOf([
                {
                    file: 'keys/roots.ts',
                    text: "export const ROOTS = { 'p-4': 'padding' }\nexport const LIST = ['bg-red-500', 'mx', 'flex']\n",
                },
            ])
            assert.deepEqual(tableEntries(planted, names), [
                'bg-red-500 (keys/roots.ts)',
                'mx (keys/roots.ts)',
                'p-4 (keys/roots.ts)',
            ])
        })
})
