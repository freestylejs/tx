/**
 * A spread is its style written in place (styling guide "Sharing styles", keys-and-merging §4.6), on both edges: two
 * projects differ only in their styles module, one spreading shared styles (`tx.style`, a `tx.create` member, a
 * `contract.style` value; at the root, under nested `$name` keys, under a `[cond]` key, in recipe parts and into a
 * contract value), the other writing the same fields in place. Both build without a diagnostic, and their CSS and the
 * compiled styles module are byte-identical. A key written after a spread replaces the spread one: its in-place
 * counterpart leaves the replaced field out, as the merge rule does.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const SHARED = `import { tx } from '@tailwind-x/core'

export const part = tx.style({
    cursor: 'cursor-pointer',
    $hover: { opacity: 'opacity-90' },
})
`

/**
 * The declarations both styles modules share; their spreads stay, as the places a style is spread from. The in-place
 * contract value's classes are blanked from Tailwind's scan like any TX style expression, so they add no bare rule.
 */
const DECLARATIONS = `import { tx } from '@tailwind-x/core'
import { part } from './shared.ts'

const local = tx.style({ color: 'text-gray-900', $focus: { opacity: 'opacity-80' } })
const plain = tx.style({ padding: 'p-2', backgroundColor: 'bg-white' })
const childSvg = tx.condition('[&>svg]')
const sheet = tx.create({
    base: { ...part, borderRadius: 'rounded-md' },
    card: { ...plain, color: 'text-blue-600' },
})
const control = tx.defineStyleContract('Spread.control', {
    keys: ['cursor', 'opacity', 'padding', 'color', 'backgroundColor'],
})
const pointer = control.style({ padding: 'p-4', $md: { color: 'text-blue-600' } })
`

const CLASSES = `export const classes = {
    root: tx.className(root),
    override: tx.className(override),
    nested: tx.className(nested),
    conditioned: tx.className(conditioned),
    member: tx.className(member),
    fromContract: tx.className(fromContract),
    contracted: tx.className(contracted),
    quiet: tx.className(chip({ tone: 'quiet' })),
    loud: tx.className(chip({ tone: 'loud' })),
}
`

const SPREAD = `${DECLARATIONS}export const root = tx.style({ ...part, display: 'inline-flex' })
export const override = tx.style({ ...part, cursor: 'cursor-default' })
export const nested = tx.style({ $md: { ...local, $hover: { ...plain } } })
export const conditioned = tx.style({ [childSvg]: { ...part, ...local } })
export const member = tx.style({ ...sheet.base, ...sheet.card })
export const fromContract = tx.style({ ...pointer, display: 'inline-flex' })
export const contracted = control.style({ ...part, ...pointer })
export const chip = tx.recipe({
    base: tx.style({ ...part, display: 'inline-flex' }),
    variants: {
        tone: {
            quiet: tx.style({ $hover: { ...local } }),
            loud: tx.style({ ...pointer, borderRadius: 'rounded-md' }),
        },
    },
})
${CLASSES}`

const INLINE = `${DECLARATIONS}export const root = tx.style({ cursor: 'cursor-pointer', $hover: { opacity: 'opacity-90' }, display: 'inline-flex' })
export const override = tx.style({ $hover: { opacity: 'opacity-90' }, cursor: 'cursor-default' })
export const nested = tx.style({ $md: { color: 'text-gray-900', $focus: { opacity: 'opacity-80' }, $hover: { padding: 'p-2', backgroundColor: 'bg-white' } } })
export const conditioned = tx.style({ [childSvg]: { cursor: 'cursor-pointer', $hover: { opacity: 'opacity-90' }, color: 'text-gray-900', $focus: { opacity: 'opacity-80' } } })
export const member = tx.style({ cursor: 'cursor-pointer', $hover: { opacity: 'opacity-90' }, borderRadius: 'rounded-md', padding: 'p-2', backgroundColor: 'bg-white', color: 'text-blue-600' })
export const fromContract = tx.style({ padding: 'p-4', $md: { color: 'text-blue-600' }, display: 'inline-flex' })
export const contracted = control.style({ cursor: 'cursor-pointer', $hover: { opacity: 'opacity-90' }, padding: 'p-4', $md: { color: 'text-blue-600' } })
export const chip = tx.recipe({
    base: tx.style({ cursor: 'cursor-pointer', $hover: { opacity: 'opacity-90' }, display: 'inline-flex' }),
    variants: {
        tone: {
            quiet: tx.style({ $hover: { color: 'text-gray-900', $focus: { opacity: 'opacity-80' } } }),
            loud: tx.style({ padding: 'p-4', $md: { color: 'text-blue-600' }, borderRadius: 'rounded-md' }),
        },
    },
})
${CLASSES}`

/** One project built and committed: its diagnostics, its CSS and its compiled styles module. */
async function build(edge: Edge, styles: string) {
    const root = edgeProject(edge, {
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n`,
        'src/app.css': '@import "tailwindcss";\n',
        'src/shared.ts': SHARED,
        'src/styles.ts': styles,
    })
    const session = await Session.start({ root, store: 'bypass' })
    try {
        const revision = await session.build()
        await session.commit(revision)
        return {
            diagnostics: revision.diagnostics.map(
                (diagnostic) => `${diagnostic.code} ${diagnostic.message}`
            ),
            css: session.css(),
            module: session.transform(path.join(root, 'src/styles.ts'), styles)!
                .code,
        }
    } finally {
        await session.dispose()
    }
}

/** The class string `name` folds to in the compiled module. */
const classesOf = (module: string, name: string): string | undefined =>
    new RegExp(`\\b${name}: "([^"]*)"`, 'u').exec(module)?.[1]

for (const edge of EDGES)
    describe(`a spread is its style written in place, on Tailwind ${edge}`, () => {
        test('the same CSS and the same compiled module, byte for byte, with no diagnostic', async () => {
            const spread = await build(edge, SPREAD)
            const inline = await build(edge, INLINE)
            assert.deepEqual(spread.diagnostics, [])
            assert.deepEqual(inline.diagnostics, [])
            assert.equal(spread.module, inline.module)
            assert.equal(spread.css, inline.css)
            // Not vacuous: the spread classes reached the CSS under their paths, and the module holds no tx call.
            assert.match(spread.css, /\.cursor-pointer\b/u)
            assert.match(spread.css, /\\\[\\&\\>svg\\\]\\:hover\\:opacity-90/u)
            assert.doesNotMatch(
                spread.module,
                /\btx\.|from '@tailwind-x\/core'/u
            )
            assert.equal(
                classesOf(spread.module, 'root'),
                'cursor-pointer hover:opacity-90 inline-flex'
            )
            assert.equal(
                classesOf(spread.module, 'override'),
                'hover:opacity-90 cursor-default'
            )
            assert.equal(
                classesOf(spread.module, 'nested'),
                'md:text-gray-900 md:focus:opacity-80 md:hover:p-2 md:hover:bg-white'
            )
            assert.equal(
                classesOf(spread.module, 'contracted'),
                'cursor-pointer hover:opacity-90 p-4 md:text-blue-600'
            )
        }, 180_000)
    })
