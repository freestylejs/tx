/**
 * The Korean recipe of the styling guide, witnessed in Chromium on both edges: the guide's
 * `file=src/korean.ts` block is this test's source. `break-keep` with `break-words` computes `word-break: keep-all`
 * and `overflow-wrap: break-word`, in either field order and either composition order, folded or composed at run time;
 * the row variant adds `min-width: 0`, so as a flex child it shrinks to its row and breaks a long token where the plain
 * recipe stretches past the row. The computed values and the token's width do not depend on a Korean font, so the
 * page loads none.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
    ChromiumWitness,
    type Edge,
    edgeProject,
    fencedBlocks,
    linkPackage,
} from '@tailwind-x/testkit'
import { afterAll, beforeAll, describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const here = path.dirname(fileURLToPath(import.meta.url))
const RUNTIME = path.resolve(here, '../../../runtime')
const GUIDE = path.resolve(here, '../../../../docs/guides/styling.md')

/** The guide's recipe block, as written. */
function recipe(): string {
    const blocks = fencedBlocks(fs.readFileSync(GUIDE, 'utf8')).filter(
        (block) => block.info.split(/\s+/u).includes('file=src/korean.ts')
    )
    assert.equal(blocks.length, 1, 'one file=src/korean.ts block in styling.md')
    return blocks[0]!.text
}

const WITNESS = `import { tx } from '@tailwind-x/core'
import { koreanRowText, koreanText } from './korean.js'

const keep = tx.style({ wordBreak: 'break-keep' })
const wrap = tx.style({ overflowWrap: 'break-words' })
const reversed = tx.style({ overflowWrap: 'break-words', wordBreak: 'break-keep' })

export const classes = {
    recipe: tx.className(koreanText),
    row: tx.className(koreanRowText),
    reversed: tx.className(reversed),
    keepWrap: tx.className(keep, wrap),
    wrapKeep: tx.className(wrap, keep),
}
export const keepThenWrap = (on: boolean) => tx.className(keep, on && wrap)
export const wrapThenKeep = (on: boolean) => tx.className(wrap, on && keep)
export const recipeThenKeep = (on: boolean) => tx.className(koreanText, on && keep)
`

interface WitnessModule {
    readonly classes: Readonly<Record<string, string>>
    keepThenWrap(on: boolean): string
    wrapThenKeep(on: boolean): string
    recipeThenKeep(on: boolean): string
}

const PROPERTIES = ['word-break', 'overflow-wrap', 'min-width', 'width']
const KOREAN = {
    'word-break': 'keep-all',
    'overflow-wrap': 'break-word',
    'min-width': 'auto',
}
/** A row narrower than the token every element holds: a long URL, which only a row child that shrinks breaks. */
const ROW = 120
const TOKEN = 'https://example.com/a-very-long-path-with-no-spaces'

/** Each element as the one child of its own flex row, holding the long token. */
const rows = (elements: readonly { id: string; className: string }[]) =>
    elements
        .map(
            ({ id, className }) =>
                `<div style="display: flex; width: ${ROW}px"><div id="${id}" class="${className}">${TOKEN}</div></div>`
        )
        .join('')

/** A computed width in pixels. */
const px = (value: string | undefined) => Number.parseFloat(value ?? 'NaN')

let browser: ChromiumWitness
beforeAll(async () => {
    browser = await ChromiumWitness.launch()
}, 60_000)
afterAll(async () => {
    await browser?.close()
})

/** The project built and committed: its CSS, and the witness module's residual imported beside the recipe's. */
async function build(root: string, source: string) {
    const session = await Session.start({ root, store: 'bypass' })
    try {
        const revision = await session.build()
        assert.deepEqual(revision.diagnostics, [])
        await session.commit(revision)
        const out = path.join(root, 'out')
        fs.mkdirSync(out, { recursive: true })
        for (const [file, text, written] of [
            ['src/korean.ts', source, 'korean.js'],
            ['src/witness.ts', WITNESS, 'witness.ts'],
        ] as const)
            fs.writeFileSync(
                path.join(out, written),
                session.transform(path.join(root, file), text)!.code
            )
        return {
            css: session.css(),
            module: (await import(
                pathToFileURL(path.join(out, 'witness.ts')).href
            )) as WitnessModule,
        }
    } finally {
        await session.dispose()
    }
}

for (const edge of EDGES)
    describe(`the Korean recipe on Tailwind ${edge}`, () => {
        test('keep-all and break-word in every order; the row variant shrinks', async () => {
            const source = recipe()
            const root = edgeProject(edge, {
                'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n`,
                'src/app.css': '@import "tailwindcss";\n',
                'src/korean.ts': source,
                'src/witness.ts': WITNESS,
            })
            linkPackage(root, '@tailwind-x/runtime', RUNTIME)
            const { css, module } = await build(root, source)
            const elements = [
                ...Object.entries(module.classes).map(([id, className]) => ({
                    id,
                    className,
                })),
                { id: 'keepThenWrap', className: module.keepThenWrap(true) },
                { id: 'wrapThenKeep', className: module.wrapThenKeep(true) },
                {
                    id: 'recipeThenKeep',
                    className: module.recipeThenKeep(true),
                },
                { id: 'keepOnly', className: module.keepThenWrap(false) },
                { id: 'plain', className: '' },
            ]
            const computed = (
                await browser.page(
                    { stylesheets: [css], body: rows(elements) },
                    PROPERTIES
                )
            ).styles
            /** An element's computed style without its width. */
            const without = (id: string) =>
                Object.fromEntries(
                    Object.entries(computed[id]!).filter(
                        ([name]) => name !== 'width'
                    )
                )
            for (const id of [
                'recipe',
                'reversed',
                'keepWrap',
                'wrapKeep',
                'keepThenWrap',
                'wrapThenKeep',
                'recipeThenKeep',
            ])
                assert.deepEqual(without(id), KOREAN, id)
            assert.deepEqual(without('row'), { ...KOREAN, 'min-width': '0px' })
            // The row child shrinks to its row and breaks the token; the plain recipe stretches past it.
            assert.equal(px(computed.row!.width), ROW)
            assert.ok(px(computed.recipe!.width) > ROW, computed.recipe!.width)
            assert.deepEqual(without('keepOnly'), {
                ...KOREAN,
                'overflow-wrap': 'normal',
            })
            assert.deepEqual(without('plain'), {
                'word-break': 'normal',
                'overflow-wrap': 'normal',
                'min-width': 'auto',
            })
        }, 120_000)
    })
