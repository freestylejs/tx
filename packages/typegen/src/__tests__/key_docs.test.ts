/**
 * Every style key reads the same (architecture §5), over the recorded summaries (Tailwind 4.0.0 and 4.3.3 recordings): each
 * key has a `Keys.<Name>` and `Keys.<Name>Forms` declaration and one doc block within `KEY_DOC_LINES` and
 * `KEY_DOC_BYTES`, class keys and keys no class is under alike; the roots order, the example, the forms and the related
 * keys follow their rules; the style type opens with the primer.
 */
import { TX_KEY_NAMES } from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import { KEY_DOC_BYTES, KEY_DOC_LINES } from '../key_docs.ts'
import { Typegen } from '../index.ts'
import { typeName } from '../text.ts'
import {
    EDGES,
    recordedAnswers,
    referenceTheme,
    summaryOf,
    tokenAnswers,
    tokenRecording,
    tokenTheme,
} from './support/fixtures.ts'

const STYLE_KEYS = TX_KEY_NAMES.filter((key) => key !== 'utilities')

type Edge = (typeof EDGES)[number]

function rendered(edge: Edge, kind: 'reference' | 'tokens' = 'reference') {
    const typegen = new Typegen()
    const catalogue =
        kind === 'reference'
            ? typegen.catalogue(
                  summaryOf(edge),
                  recordedAnswers(edge),
                  referenceTheme(edge)
              )
            : typegen.catalogue(
                  tokenRecording(edge).summary,
                  tokenAnswers(edge),
                  tokenTheme(edge)
              )
    const schema = typegen
        .entries({ defaultEntry: 'app', entries: [{ id: 'app', catalogue }] })
        .find((file) => file.path.endsWith('/schema.d.ts'))!.content
    const keys = catalogue.files.find((file) =>
        file.path.endsWith('/keys.d.ts')
    )!.content
    return { schema, keys, members: catalogue.properties.members }
}

/** Each member's doc block by key: the comment right before `readonly "<key>"`. */
function docsOf(members: string): Map<string, string> {
    const docs = new Map<string, string>()
    for (const match of members.matchAll(
        /(\/\*\*\n(?: \* .*\n)* \*\/)\n {2}readonly "([^"]+)"/gu
    ))
        docs.set(match[2]!, match[1]!)
    return docs
}

/** A doc block's text lines, the comment markers left out. */
const linesOf = (doc: string): string[] =>
    doc
        .split('\n')
        .slice(1, -1)
        .map((line) => line.slice(3))

describe.each(EDGES)('Tailwind %s', (edge) => {
    test('the element first: no hover leads with a root of another element or a negative root', () => {
        const docs = docsOf(rendered(edge).members)
        const lines = (key: string) => linesOf(docs.get(key)!)
        expect(lines('color')[1]).toMatch(
            /^\d+ classes: `text-\*`, `placeholder-\*`\.$/u
        )
        expect(lines('color')).toContain(
            'Example: `text-amber-100` writes `color: var(--color-amber-100)`.'
        )
        expect(lines('color').join('\n')).toContain(
            'Also takes `text-[…]`, `text-(--…)`'
        )
        expect(lines('borderWidth').join('\n')).not.toContain('divide-')
        expect(lines('borderWidth')[1]).toMatch(/^\d+ classes: `border-\*`/u)
        expect(lines('letterSpacing')[1]).toMatch(
            /: `tracking-\*`, `-tracking-\*`/u
        )
        expect(lines('letterSpacing').join('\n')).toContain(
            'Also takes `tracking-[…]`'
        )
        // No key's arbitrary form or example comes from a negative root or another element's root.
        const leading = [...docs]
            .map(([key, doc]) => [key, linesOf(doc).join('\n')] as const)
            .filter(
                ([, text]) =>
                    /Also takes `(-|placeholder-|divide-|space-)/u.test(text) ||
                    /Example: `-/u.test(text)
            )
            .map(([key]) => key)
        expect(leading).toEqual([])
    })

    for (const kind of ['reference', 'tokens'] as const)
        test(`${kind}: every key has its declarations and one doc block within the budget`, () => {
            const { keys, members } = rendered(edge, kind)
            const docs = docsOf(members)
            expect([...docs.keys()]).toEqual(STYLE_KEYS)
            const over: string[] = []
            for (const key of STYLE_KEYS) {
                const name = typeName(key)
                expect(keys).toContain(`\nexport type ${name} = `)
                expect(keys).toContain(`\nexport type ${name}Forms = `)
                expect(members).toContain(
                    `readonly ${JSON.stringify(key)}?: TxOneOrMany<Keys.${name} | Keys.${name}Forms | TxRawCandidate<string, Entry>`
                )
                const doc = docs.get(key)!
                if (Buffer.byteLength(doc) > KEY_DOC_BYTES) over.push(key)
                expect(linesOf(doc).length).toBeLessThanOrEqual(KEY_DOC_LINES)
                expect(linesOf(doc)[0]).toMatch(
                    new RegExp(`^\`${key}\`: the CSS property `, 'u')
                )
            }
            expect(over).toEqual([])
            expect(members).not.toContain('Forms.TxPropertyKey')
            expect(members).not.toContain('Last write wins')
        })

    test('the primer is the first declaration of the schema, at most 8 lines', () => {
        const { schema } = rendered(edge)
        const primer = schema.slice(
            schema.indexOf('type Entry = '),
            schema.indexOf('export interface GeneratedStyleProperties {')
        )
        const lines = linesOf(primer.slice(primer.indexOf('/**')).trimEnd())
        expect(lines.length).toBeLessThanOrEqual(8)
        expect(lines.join(' ')).toContain('A key is a CSS property')
        expect(lines.join(' ')).toContain(
            'Last write wins per key and variant path'
        )
        expect(lines.join(' ')).toContain('[width:13px]')
        expect(lines.join(' ')).toContain('`$name` keys')
        expect(lines.at(-1)).toBe('@see https://tailwindcss.com/docs')
    })

    test('roots: own roots by class count, then static classes, then the groups that also set other properties', () => {
        const docs = docsOf(rendered(edge).members)
        const classes = (key: string) => linesOf(docs.get(key)!)[1]!
        expect(classes('width')).toMatch(
            /^\d+ classes: `w-\*`; also here: `size-\*` \(also sets `height`\), `container` \(also sets `maxWidth`\)\.$/u
        )
        expect(classes('zIndex')).toBe('13 classes: `z-*`, `-z-*`.')
        expect(classes('transitionDuration')).toMatch(
            /^\d+ classes: `duration-\*`\.$/u
        )
        // A static class of the key's functional root is in its group; one of another key's root is not.
        expect(classes('height')).toMatch(/^\d+ classes: `h-\*`\.$/u)
        expect(classes('display')).toMatch(
            /^\d+ classes: `block`, `contents`, `flex` \(\+\d+ more\)\.$/u
        )
        expect(classes('transition')).toBe(
            'No class of this Tailwind install is under this key.'
        )
    })

    test('the example, the forms and the MDN link', () => {
        const docs = docsOf(rendered(edge).members)
        const lines = (key: string) => linesOf(docs.get(key)!)
        expect(lines('zIndex')).toContain('Example: `z-0` writes `z-index: 0`.')
        expect(lines('zIndex')).toContain(
            'Also takes `z-[…]`, `z-(--…)`, `[z-index:…]`, `tx.css.variable` `.ref`.'
        )
        expect(lines('padding').join('\n')).toContain(
            '`tx.member("paddingTop", …)`'
        )
        expect(lines('width').at(-1)).toBe(
            '@see https://developer.mozilla.org/docs/Web/CSS/Reference/Properties/width'
        )
        // A table addition the release does not list has no page.
        expect(lines('MozOsxFontSmoothing').join('\n')).not.toContain('@see')
        expect(lines('fieldSizing')[0]).toBe(
            '`fieldSizing`: the CSS property `field-sizing`. Experimental (MDN).'
        )
        expect(lines('width')[0]).not.toContain('Experimental')
        expect(lines('clip')[0]).toBe(
            '`clip`: the CSS property `clip`. Obsolete (MDN).'
        )
        expect(lines('fontStretch')[0]).toMatch(/ Obsolete \(MDN\)\.$/u)
        expect(lines('width')[0]).not.toContain('Obsolete')
    })

    test('related keys, both ways: shorthand, longhands, and the keys whose classes also set it', () => {
        const docs = docsOf(rendered(edge).members)
        const related = (key: string) =>
            linesOf(docs.get(key)!).find((line) => line.startsWith('Related: '))
        expect(related('transition')).toBe(
            'Related: longhands `transitionProperty`, `transitionDuration`, `transitionTimingFunction` and 2 more.'
        )
        expect(related('animationDuration')).toBe(
            'Related: shorthand `animation`.'
        )
        expect(related('MozOsxFontSmoothing')).toBe(
            'Related: also set by `antialiased`, `subpixel-antialiased` (under `WebkitFontSmoothing`).'
        )
        expect(related('WebkitBoxOrient')).toBe(
            'Related: also set by `line-clamp-*` (under `lineClamp`).'
        )
        expect(related('height')).toContain('`size-*` (under `width`)')
        expect(related('zIndex')).toBeUndefined()
    })

    test('the recorded summary holds each class’s properties, its static parses and one example per key', () => {
        const summary = summaryOf(edge)
        const entry = (name: string) =>
            summary.classes.find((item) => item.name === name)!
        const size = entry('size-4')
        expect(summary.propertyLists[size.properties!]).toEqual([
            'width',
            'height',
        ])
        expect(entry('w-4').properties).toBeUndefined()
        expect(entry('w-auto').static).toBe(true)
        expect(entry('w-4').static).toBeUndefined()
        expect(
            summary.examples.find((example) => example.key === 'zIndex')
        ).toEqual({ key: 'zIndex', name: 'z-0', declarations: ['z-index: 0'] })
    })
})

test('documentation off writes no key doc; the shape stays', () => {
    const typegen = new Typegen({ documentation: false })
    const catalogue = typegen.catalogue(
        summaryOf('4.3.3'),
        recordedAnswers('4.3.3'),
        referenceTheme('4.3.3')
    )
    expect(catalogue.properties.members).not.toContain('/**')
    expect(catalogue.properties.members).toContain(
        'readonly "transition"?: TxOneOrMany<Keys.Transition | Keys.TransitionForms |'
    )
})
