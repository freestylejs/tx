/**
 * Chromium witnesses (architecture §11 I6′, I7): the session's CSS and residual on the Tailwind edges, rendered in
 * a real browser. Each TX element must compute exactly what Tailwind's own class list for the intended result
 * computes. A naive element carrying both classes shows the merge matters: with both, Tailwind's CSS order would pick
 * the other value in at least one of the two orders.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
    ChromiumWitness,
    type Edge,
    edgePackage,
    edgeProject,
    linkPackage,
} from '@tailwind-x/testkit'
import { afterAll, beforeAll, describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const RUNTIME = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../runtime'
)

const WITNESS = `import { tx } from '@tailwind-x/core'

export const s = tx.create({
    box: { padding: 'p-4', color: 'text-red-500' },
    red: { color: 'text-red-500' },
    blue: { color: 'text-blue-500' },
    slow: { transitionDuration: 'duration-700' },
    fast: { transitionDuration: 'duration-300' },
})

export const fixed = tx.props(s.box)
export const redThenBlue = (on: boolean) => tx.compose(s.red, on && s.blue)
export const blueThenRed = (on: boolean) => tx.compose(s.blue, on && s.red)
export const classOf = (style: unknown) => tx.className(style)
export const timing = (on: boolean) => tx.className(s.slow, on && s.fast)

// I6': ease-* keeps transitionTimingFunction beside tw-animate-css; [--card-gap:12px] is gap with the card utility.
export const eased = tx.style({ transitionTimingFunction: 'ease-in' })
export const gapStyle = tx.style({ gap: '[--card-gap:12px]' })
export const gapped = tx.className(gapStyle)
// The project's own utility, written raw: Oxide finds it, so the CSS has its rule.
export const cardClass = 'card'
`

// A4: a variable of width, bound per call in tx.props.
const VARIABLES = `import { tx } from '@tailwind-x/core'

const progress = tx.css.variable('width', { name: 'progress' })
const track = tx.style({ width: progress.ref })
export const bar = (value: string) => tx.props(track, progress.set(value))
// Tailwind's own class for the same width, as the control: a raw string Oxide finds.
export const control = 'w-[10px]'
`

// Variant order, exact key:value replacement of a class that sets two properties, and a recipe override.
const LANGUAGE = `import { tx } from '@tailwind-x/core'

const mdThenHover = tx.style({ $md: { $hover: { color: 'text-red-500' } } })
const hoverThenMd = tx.style({ $hover: { $md: { color: 'text-red-500' } } })
export const mdHover = tx.className(mdThenHover)
export const hoverMd = tx.className(hoverThenMd)

const square = tx.style({ width: 'size-4' })
const wide = tx.style({ width: 'w-8' })
const short = tx.style({ height: 'h-2' })
export const replaced = tx.props(square, wide)
export const narrowed = tx.props(square, short)
export const replacedLater = (on: boolean) => tx.props(square, on && wide)
export const narrowedLater = (on: boolean) => tx.props(square, on && short)

export const button = tx.recipe({
    base: tx.style({ padding: 'p-4' }),
    variants: {
        tone: {
            primary: tx.style({ color: 'text-blue-600', $hover: { color: 'text-blue-800' } }),
            quiet: tx.style({ color: 'text-gray-700' }),
        },
    },
    defaultVariants: { tone: 'quiet' },
})
const xstyle = tx.style({ $hover: { color: 'text-red-500' } })
export const folded = tx.props(button({ tone: 'primary' }), xstyle)
export const live = (tone: 'primary' | 'quiet') => tx.props(button({ tone }), xstyle)
// Tailwind's own classes as controls: raw strings Oxide finds.
export const controls = 'text-red-500 text-blue-600 p-4'
`

interface Props {
    readonly className: string
}

interface LanguageModule {
    readonly mdHover: string
    readonly hoverMd: string
    readonly replaced: Props
    readonly narrowed: Props
    replacedLater(on: boolean): Props
    narrowedLater(on: boolean): Props
    readonly folded: Props
    live(tone: 'primary' | 'quiet'): Props
}

interface VariablesModule {
    bar(value: string): {
        readonly className: string
        readonly style?: Readonly<Record<string, string>>
    }
}

interface WitnessModule {
    readonly fixed: { readonly className: string }
    redThenBlue(on: boolean): unknown
    blueThenRed(on: boolean): unknown
    classOf(style: unknown): string
    timing(on: boolean): string
    readonly gapped: string
}

const PROPERTIES = [
    'padding-top',
    'color',
    'transition-duration',
    'animation-duration',
    'row-gap',
]

let browser: ChromiumWitness
beforeAll(async () => {
    browser = await ChromiumWitness.launch()
}, 60_000)
afterAll(async () => {
    await browser?.close()
})

/** A built, committed project: its CSS and one module's residual, imported. */
async function buildModule<Module>(
    root: string,
    file: string,
    source: string
): Promise<{ css: string; module: Module; residual: string }> {
    const session = await Session.start({ root, store: 'bypass' })
    try {
        const revision = await session.build()
        assert.deepEqual(revision.diagnostics, [])
        await session.commit(revision)
        const residual = session.transform(path.join(root, file), source)!.code
        const out = path.join(root, 'out', path.basename(file))
        fs.mkdirSync(path.dirname(out), { recursive: true })
        fs.writeFileSync(out, residual)
        return {
            css: session.css(),
            module: (await import(pathToFileURL(out).href)) as Module,
            residual,
        }
    } finally {
        await session.dispose()
    }
}

/** One build and commit: the CSS and the witness module's residual. */
async function buildOnce(root: string, store: 'read-write' | 'bypass') {
    const session = await Session.start({ root, store })
    try {
        const revision = await session.build()
        assert.deepEqual(revision.diagnostics, [])
        await session.commit(revision)
        return {
            css: session.css(),
            residual: session.transform(
                path.join(root, 'src/witness.ts'),
                WITNESS
            )?.code,
        }
    } finally {
        await session.dispose()
    }
}

for (const edge of EDGES)
    describe(`Chromium witnesses on Tailwind ${edge}`, () => {
        test('static create/props, dynamic compose by key in both orders, and the stable-key rule with tw-animate-css', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n`,
                'src/app.css':
                    '@import "tailwindcss";\n@import "tw-animate-css";\n@utility card {\n    display: grid;\n    gap: var(--card-gap);\n}\n',
                'src/witness.ts': WITNESS,
            })
            // tw-animate-css is plain CSS; the 4.3.5 edge's install serves every edge.
            linkPackage(
                root,
                'tw-animate-css',
                edgePackage('4.3.5', 'tw-animate-css')
            )
            linkPackage(root, '@tailwind-x/runtime', RUNTIME)
            // I2: the knowledge store's cold run and its Level 1 hit build what --no-cache builds.
            const stored = [
                await buildOnce(root, 'read-write'),
                await buildOnce(root, 'read-write'),
            ]
            const session = await Session.start({ root, store: 'bypass' })
            let css: string
            let module: WitnessModule
            try {
                const revision = await session.build()
                assert.deepEqual(revision.diagnostics, [])
                await session.commit(revision)
                css = session.css()
                const residual = session.transform(
                    path.join(root, 'src/witness.ts'),
                    WITNESS
                )!.code
                for (const run of stored)
                    assert.deepEqual(run, { css, residual })
                const out = path.join(root, 'out/witness.ts')
                fs.mkdirSync(path.dirname(out), { recursive: true })
                fs.writeFileSync(out, residual)
                module = (await import(
                    pathToFileURL(out).href
                )) as WitnessModule
            } finally {
                await session.dispose()
            }

            const rendered = {
                fixed: module.fixed.className,
                redBlue: module.classOf(module.redThenBlue(true)),
                redOnly: module.classOf(module.redThenBlue(false)),
                blueRed: module.classOf(module.blueThenRed(true)),
                timing: module.timing(true),
                gapped: module.gapped,
            }
            assert.deepEqual(rendered, {
                fixed: 'p-4 text-red-500',
                redBlue: 'text-blue-500',
                redOnly: 'text-red-500',
                blueRed: 'text-red-500',
                timing: 'duration-300',
                gapped: '[--card-gap:12px]',
            })
            const elements = [
                ...Object.entries(rendered).map(([id, className]) => ({
                    id: `tx-${id}`,
                    className,
                })),
                { id: 'tw-fixed', className: 'p-4 text-red-500' },
                { id: 'tw-blue', className: 'text-blue-500' },
                { id: 'tw-red', className: 'text-red-500' },
                { id: 'tw-fast', className: 'duration-300' },
                {
                    id: 'naive-red-blue',
                    className: 'text-red-500 text-blue-500',
                },
                {
                    id: 'naive-blue-red',
                    className: 'text-blue-500 text-red-500',
                },
                { id: 'naive-timing', className: 'duration-700 duration-300' },
                { id: 'tx-card', className: `card ${rendered.gapped}` },
                { id: 'bare', className: '' },
            ]
            const computed = await browser.computed(css, elements, PROPERTIES)
            const same = (left: string, right: string, property: string) =>
                assert.equal(
                    computed[left]![property],
                    computed[right]![property],
                    `${edge}: ${left} vs ${right} ${property}`
                )
            // Static create/props: exactly Tailwind's own classes, and not the default.
            for (const property of ['padding-top', 'color'])
                same('tx-fixed', 'tw-fixed', property)
            assert.notEqual(
                computed['tx-fixed']!['padding-top'],
                computed.bare!['padding-top']
            )
            // Dynamic compose: the last write wins by key, whatever the stylesheet order.
            same('tx-redBlue', 'tw-blue', 'color')
            same('tx-blueRed', 'tw-red', 'color')
            same('tx-redOnly', 'tw-red', 'color')
            assert.ok(
                computed['naive-red-blue']!.color !==
                    computed['tw-blue']!.color ||
                    computed['naive-blue-red']!.color !==
                        computed['tw-red']!.color,
                'with both classes one order computes the wrong color'
            )
            // The stable-key rule: duration-* keeps Tailwind's own key (transitionDuration) beside tw-animate-css.
            for (const property of [
                'transition-duration',
                'animation-duration',
            ])
                same('tx-timing', 'tw-fast', property)
            assert.equal(computed['tx-timing']!['transition-duration'], '0.3s')
            assert.equal(computed['tx-card']!['row-gap'], '12px')
            assert.notEqual(
                computed['naive-timing']!['transition-duration'],
                '0.3s',
                'with both classes Tailwind orders duration-700 last'
            )
        }, 180_000)

        test('variable.set changes the computed style in place: one class, the value in style', async () => {
            const root = edgeProject(edge, {
                'package.json': '{ "name": "@acme/shop", "private": true }\n',
                'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n`,
                'src/app.css': '@import "tailwindcss";\n',
                'src/variables.ts': VARIABLES,
            })
            linkPackage(root, '@tailwind-x/runtime', RUNTIME)
            const session = await Session.start({ root, store: 'bypass' })
            let css: string
            let module: VariablesModule
            try {
                const revision = await session.build()
                assert.deepEqual(revision.diagnostics, [])
                await session.commit(revision)
                css = session.css()
                const out = path.join(root, 'out/variables.ts')
                fs.mkdirSync(path.dirname(out), { recursive: true })
                fs.writeFileSync(
                    out,
                    session.transform(
                        path.join(root, 'src/variables.ts'),
                        VARIABLES
                    )!.code
                )
                module = (await import(
                    pathToFileURL(out).href
                )) as VariablesModule
            } finally {
                await session.dispose()
            }
            const narrow = module.bar('10px')
            const wide = module.bar('40px')
            // The package name is the namespace; width takes w-*, not size-* (which also sets height).
            assert.deepEqual(narrow, {
                className: 'w-(--tx-acme-shop-progress)',
                style: { '--tx-acme-shop-progress': '10px' },
            })
            assert.equal(wide.className, narrow.className)
            const computed = await browser.computed(
                css,
                [
                    { id: 'tx-narrow', ...narrow },
                    { id: 'tx-wide', ...wide },
                    { id: 'tw-narrow', className: 'w-[10px]' },
                    { id: 'tx-unset', className: narrow.className },
                ],
                ['width', 'height']
            )
            assert.equal(computed['tx-narrow']!.width, '10px')
            assert.equal(computed['tx-wide']!.width, '40px')
            assert.equal(computed['tw-narrow']!.width, '10px')
            assert.notEqual(computed['tx-unset']!.width, '10px')
        }, 120_000)

        test('variant order as nested, whole replacement and certified narrowing, a recipe overridden on hover', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n`,
                'src/app.css': '@import "tailwindcss";\n',
                'src/language.ts': LANGUAGE,
            })
            linkPackage(root, '@tailwind-x/runtime', RUNTIME)
            const { css, module, residual } = await buildModule<LanguageModule>(
                root,
                'src/language.ts',
                LANGUAGE
            )
            // The static calls fold; the dynamic selection runs the runtime recipe.
            assert.match(residual, /export const folded = \(\{"className":/u)
            assert.match(residual, /@tailwind-x\/runtime\/recipe/u)

            // Variant order: the source nesting is the class's variant order; the two classes differ.
            assert.equal(module.mdHover, 'md:hover:text-red-500')
            assert.equal(module.hoverMd, 'hover:md:text-red-500')
            const ordered = [
                { id: 'md-hover', className: module.mdHover },
                { id: 'hover-md', className: module.hoverMd },
                { id: 'bare', className: '' },
                { id: 'tw-red', className: 'text-red-500' },
            ]
            const color = async (
                id: string,
                view: Parameters<ChromiumWitness['computed']>[3]
            ) =>
                (await browser.computed(css, ordered, ['color'], view))[id]!
                    .color
            const red = await color('tw-red', {})
            const plain = await color('bare', {})
            assert.notEqual(red, plain)
            const narrow = { width: 400, height: 720 }
            for (const id of ['md-hover', 'hover-md']) {
                assert.equal(
                    await color(id, { hover: id }),
                    red,
                    `${edge}: ${id} hovered, wide`
                )
                assert.equal(
                    await color(id, {}),
                    plain,
                    `${edge}: ${id} at rest`
                )
                assert.equal(
                    await color(id, { hover: id, viewport: narrow }),
                    plain,
                    `${edge}: ${id} hovered, narrow`
                )
            }

            // Exact key:value last write wins: a later width replaces size-4 whole, its height included; a later
            // height that only narrows size-4 keeps its width (certified narrowing).
            assert.equal(module.replaced.className, 'w-8')
            assert.equal(module.narrowed.className, 'size-4 h-2')
            assert.deepEqual(module.replacedLater(true), module.replaced)
            assert.deepEqual(module.narrowedLater(true), module.narrowed)
            const boxes = await browser.computed(
                css,
                [
                    { id: 'replaced', ...module.replaced },
                    { id: 'narrowed', ...module.narrowed },
                    { id: 'replaced-later', ...module.replacedLater(true) },
                    { id: 'narrowed-later', ...module.narrowedLater(true) },
                    { id: 'naive', className: 'size-4 w-8' },
                    { id: 'bare', className: '' },
                ],
                ['width', 'height']
            )
            for (const id of ['replaced', 'replaced-later']) {
                assert.equal(boxes[id]!.width, '32px', `${edge}: ${id}`)
                // height: auto, as an element with no height class.
                assert.equal(
                    boxes[id]!.height,
                    boxes.bare!.height,
                    `${edge}: ${id}`
                )
            }
            for (const id of ['narrowed', 'narrowed-later'])
                assert.deepEqual(
                    boxes[id],
                    { width: '16px', height: '8px' },
                    `${edge}: ${id}`
                )
            assert.equal(
                boxes.naive!.height,
                '16px',
                'with both classes size-4 keeps its height'
            )
            assert.notEqual(boxes.bare!.height, '16px')

            // Recipe override: the caller's $hover color replaces the recipe's at that path only; the static
            // selection (folded) and the dynamic one (runtime recipe) compute the same.
            const dynamic = module.live('primary')
            assert.equal(dynamic.className, module.folded.className)
            assert.doesNotMatch(module.folded.className, /hover:text-blue-800/u)
            const buttons = [
                { id: 'folded', ...module.folded },
                { id: 'live', ...dynamic },
                { id: 'tw-blue', className: 'text-blue-600' },
                { id: 'tw-red', className: 'text-red-500' },
                { id: 'tw-pad', className: 'p-4' },
            ]
            const properties = ['color', 'padding-top', 'padding-left']
            const rest = await browser.computed(css, buttons, properties)
            for (const id of ['folded', 'live']) {
                const hovered = (
                    await browser.computed(css, buttons, properties, {
                        hover: id,
                    })
                )[id]!
                assert.equal(
                    rest[id]!.color,
                    rest['tw-blue']!.color,
                    `${edge}: ${id} at rest`
                )
                assert.equal(
                    hovered.color,
                    rest['tw-red']!.color,
                    `${edge}: ${id} hovered`
                )
                for (const side of ['padding-top', 'padding-left']) {
                    assert.equal(rest[id]![side], rest['tw-pad']![side])
                    assert.equal(hovered[side], rest['tw-pad']![side])
                }
            }
            assert.notEqual(rest['tw-blue']!.color, rest['tw-red']!.color)
        }, 180_000)
    })
