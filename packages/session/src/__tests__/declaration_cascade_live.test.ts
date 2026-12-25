// oxlint-disable vitest/expect-expect -- check asserts diagnostics, merges, linking and computed CSS.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { isBlocking } from '@tailwind-x/model'
import {
    ChromiumWitness,
    edgeProject,
    type Edge,
    tailwindBuild,
} from '@tailwind-x/testkit'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { LinkedWriter } from '../packages/linked_writer.ts'
import { Session } from '../session.ts'
import { consumerProject, outcome } from './support/linked_packages.ts'

const EDGES = ['4.0.0', '4.3.5'] as const
const STOCK = '@import "tailwindcss";'
const LIBRARY = '@acme/declaration-cascade'
const EXECUTOR = '../../../compiler/src/__tests__/support/execute.ts'

type Write = readonly [key: string, candidate: string]
interface Case {
    readonly first: Write
    readonly last: Write
    readonly expected: string
}
const pair = (first: Write, last: Write, expected: string): Case => ({
    first,
    last,
    expected,
})

let browser: ChromiumWitness
beforeAll(async () => {
    browser = await ChromiumWitness.launch()
}, 60_000)
afterAll(async () => {
    await browser?.close()
})

function sourceOf(cases: readonly Case[]): string {
    const style = ([key, value]: Write) =>
        `tx.style({ ${key}: ${JSON.stringify(value)} })`
    return [
        'import { tx } from "@tailwind-x/core"',
        ...cases.flatMap(({ first, last }, i) => [
            `const a${i} = ${style(first)}`,
            `const b${i} = ${style(last)}`,
        ]),
        `export const fixed = [${cases.map((_, i) => `tx.className(a${i}, b${i})`).join(', ')}]`,
        `export const live = (on) => [${cases.map((_, i) => `tx.className(a${i}, on && b${i})`).join(', ')}]`,
    ].join('\n')
}

async function check(
    edge: Edge,
    css: string,
    cases: readonly Case[],
    properties: readonly string[]
): Promise<void> {
    const source = sourceOf(cases)
    const root = edgeProject(edge, {
        'tx.config.ts':
            'export default { entries: { app: { css: "./src/styles.css", include: ["./src/**/*.ts"] } } }',
        'src/styles.css': css,
        'src/app.ts': source,
    })
    const session = await Session.start({
        root,
        css: 'served',
        store: 'bypass',
    })
    try {
        const revision = await session.build()
        expect(revision.diagnostics.filter(isBlocking)).toEqual([])
        await session.commit(revision)
        const transformed = session.transform(
            path.join(root, 'src/app.ts'),
            source
        )
        if (!transformed) throw new Error('missing residual')
        const { execute } = (await import(EXECUTOR)) as {
            execute(text: string): Readonly<Record<string, unknown>>
        }
        const result = execute(transformed.code)
        const expected = cases.map((entry) => entry.expected)
        expect(result.fixed).toEqual(expected)
        if (typeof result.live !== 'function')
            throw new Error('missing dynamic residual')
        expect(result.live(true)).toEqual(expected)
        // Every conditional narrower fallback must be visible in the static diagnostic.
        const conditional = cases.filter(
            ({ first }) => first[1] === 'panel-grid'
        )
        expect(
            conditional.length === 0 ||
                revision.diagnostics.some(
                    (d) =>
                        d.code === 'TX1213' && d.message.includes('panel-grid')
                )
        ).toBe(true)

        const [entry] = [...revision.entries.keys()]
        if (!entry) throw new Error('missing entry')
        const linked = new LinkedWriter().write(
            await session.packageSource(entry, {
                name: LIBRARY,
                version: '1.0.0',
            })
        )
        const consumerRoot = consumerProject(
            edge,
            [{ name: LIBRARY, index: linked.index, files: linked.files }],
            {
                'src/app.ts': `import { fixed, live } from "${LIBRARY}"\nexport const app = [fixed, live(true)]`,
                [`node_modules/${LIBRARY}/index.js`]: transformed.code,
            },
            { css }
        )
        const consumer = await outcome(consumerRoot)
        expect(consumer.codes.filter((code) => code !== 'TX1213')).toEqual([])
        expect(consumer.files.some((file) => file.endsWith(linked.index))).toBe(
            true
        )
        const shipped = execute(
            readFileSync(
                path.join(consumerRoot, 'node_modules', LIBRARY, 'index.js'),
                'utf8'
            )
        )
        expect(shipped.fixed).toEqual(expected)
        if (typeof shipped.live !== 'function')
            throw new Error('missing linked dynamic residual')
        expect(shipped.live(true)).toEqual(expected)
        const oracle = await tailwindBuild(
            edge,
            css,
            expected.flatMap((v) => v.split(' '))
        )
        const body = expected
            .map(
                (value, i) =>
                    `<div tabindex="0" aria-expanded="true" id="w${i}" class="${value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">sample</div>`
            )
            .join('')
        const computed = async (sheet: string) => {
            const page = await browser.page({ stylesheets: [sheet], body }, [
                ...properties,
            ])
            const pseudo = await browser.visit(
                'data:text/html;charset=utf-8,' +
                    encodeURIComponent(`<style>${sheet}</style>${body}`),
                (tab) =>
                    tab.evaluate(() =>
                        [...document.querySelectorAll('div')].map((element) => {
                            if (!(element instanceof HTMLElement))
                                throw new Error('missing witness element')
                            element.focus()
                            const pseudos = ['::before', '::after'].map(
                                (selector) => {
                                    const style = getComputedStyle(
                                        element,
                                        selector
                                    )
                                    return [style.content, style.color]
                                }
                            )
                            return {
                                pseudos,
                                focusedBorder:
                                    getComputedStyle(element).borderTopColor,
                            }
                        })
                    )
            )
            return { styles: page.styles, pseudo: pseudo.result }
        }
        const wanted = await computed(oracle)
        expect(await computed(session.css())).toEqual(wanted)
        expect(await computed(consumer.css)).toEqual(wanted)
    } finally {
        await session.dispose()
    }
}

test.each(EDGES)(
    'all resets real writes and leaves its exceptions on Tailwind %s',
    async (edge) => {
        const cases: Case[] = []
        for (const reset of ['[all:unset]', 'reset-control']) {
            for (const important of ['', '!']) {
                const all: Write = ['all', reset + important]
                const padding: Write = ['padding', 'p-5' + important]
                cases.push(
                    pair(all, padding, padding[1]),
                    pair(padding, all, all[1])
                )
            }
            cases.push(
                pair(['all', reset + '!'], ['padding', 'p-5'], 'p-5'),
                pair(['padding', 'p-5!'], ['all', reset], reset),
                pair(['padding', 'p-5'], ['all', reset + '!'], reset + '!'),
                pair(['all', reset], ['padding', 'p-5!'], reset + ' p-5!'),
                pair(['color', 'text-red-500!'], ['all', reset], reset),
                pair(
                    ['direction', '[direction:rtl]'],
                    ['all', reset],
                    '[direction:rtl] ' + reset
                ),
                pair(
                    ['all', reset],
                    ['unicodeBidi', '[unicode-bidi:isolate]'],
                    reset + ' [unicode-bidi:isolate]'
                ),
                pair(
                    ['utilities', '[--local:17px]'],
                    ['all', reset],
                    '[--local:17px] ' + reset
                )
            )
        }
        await check(
            edge,
            STOCK + '\n@utility reset-control { all: unset; }',
            cases,
            ['padding-top', 'color', 'direction', 'unicode-bidi', '--local']
        )
    },
    180_000
)

test.each(EDGES)(
    'rank proves only root writes and legacy pseudo-elements keep their subject on Tailwind %s',
    async (edge) => {
        const css =
            STOCK +
            `
@utility panel-grid { place-items: center; &[aria-expanded=true] { align-items: end; } }
@utility plain-grid { place-items: center; }
@utility conditional-items { &[aria-expanded=true] { align-items: end; } }
@utility field-border { border: 1px solid gray; &:focus { border-color: blue; } }
@utility legacy-before { &:before { color: red; content: "*"; } }
@utility modern-before { &::before { color: red; content: "*"; } }
@utility legacy-after { &:after { color: red; content: "*"; } }
@utility modern-after { &::after { color: red; content: "*"; } }
`
        const cases = [
            pair(
                ['placeItems', 'panel-grid'],
                ['alignItems', 'items-start'],
                'items-start'
            ),
            pair(
                ['placeItems', 'panel-grid'],
                ['alignItems', 'items-start!'],
                'items-start!'
            ),
            pair(
                ['placeItems', 'place-items-center'],
                ['alignItems', 'conditional-items!'],
                'conditional-items!'
            ),
            pair(
                ['placeItems', 'plain-grid'],
                ['alignItems', 'items-start'],
                'plain-grid items-start'
            ),
            pair(
                ['placeItems', 'place-items-center'],
                ['alignItems', 'items-start'],
                'place-items-center items-start'
            ),
            pair(
                ['fontSize', 'text-sm/6'],
                ['lineHeight', 'leading-8'],
                'text-sm/6 leading-8'
            ),
            pair(
                ['border', 'field-border'],
                ['borderColor', 'border-red-500'],
                'border-red-500'
            ),
            pair(
                ['color', 'legacy-before'],
                ['color', 'modern-before'],
                'modern-before'
            ),
            pair(
                ['color', 'modern-before'],
                ['color', 'legacy-before'],
                'legacy-before'
            ),
            pair(
                ['color', 'legacy-after'],
                ['color', 'modern-after'],
                'modern-after'
            ),
            pair(
                ['color', 'modern-after'],
                ['color', 'legacy-after'],
                'legacy-after'
            ),
            ...[
                'legacy-before',
                'modern-before',
                'legacy-after',
                'modern-after',
            ].map((candidate) =>
                pair(
                    ['color', candidate],
                    ['color', 'text-blue-500'],
                    candidate + ' text-blue-500'
                )
            ),
        ]
        await check(edge, css, cases, [
            'align-items',
            'justify-items',
            'font-size',
            'line-height',
            'border-top-color',
            'color',
        ])
    },
    180_000
)
