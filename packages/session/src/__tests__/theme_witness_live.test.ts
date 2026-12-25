/**
 * Theme witnesses in Chromium (architecture §11 I7; tokens-and-themes guide "Theme application"): one token project through
 * the real session (`Session.start` → `build` → `commit`) on the Tailwind edges, its CSS and residuals rendered in a
 * real browser. Each TX element is compared with a control: an element carrying Tailwind's own arbitrary classes for
 * the intended values, or the bare element for the mode a value must not take.
 *
 * The page (the testkit's `ChromiumWitness.page`) puts the theme attributes the residual's `attrs()` returns on
 * `<html>` and on nested elements, and emulates `prefers-color-scheme` and the viewport width.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
    ChromiumWitness,
    type Edge,
    edgeProject,
    linkPackage,
    type RenderedPage,
} from '@tailwind-x/testkit'
import { afterAll, beforeAll, describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const HERE = path.dirname(fileURLToPath(import.meta.url))
const RUNTIME = path.resolve(HERE, '../../../runtime')

const CONFIG = `export default {
    defaultEntry: 'app',
    entries: {
        app: { css: './src/app.css', include: ['./src/app/**/*.ts'], output: './dist/app.css' },
        admin: { css: './src/admin.css', include: ['./src/admin/**/*.ts'], output: './dist/admin.css' },
    },
}
`

const APP_TOKENS = `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({
    color: { canvas: tx.token(), ink: tx.token() },
    text: { hero: tx.token() },
    shadow: { panel: tx.token() },
    spacing: { gutter: tx.token() },
    breakpoint: { tablet: tx.token() },
    animate: { wiggle: tx.token() },
})
`

const APP_THEME = `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

export const appTheme = tx.createTheme(
    tokens,
    {
        color: { canvas: ['#ffffff', '#000000'], ink: '#123456' },
        text: { hero: { size: '40px', lineHeight: '48px' } },
        shadow: { panel: tx.css.shadow(['0 1px 2px rgb(0 0 0 / 0.5)']) },
        spacing: { gutter: '12px' },
        breakpoint: { tablet: '700px' },
        animate: {
            wiggle: tx.css.animation({
                value: 'wiggle 2s linear infinite',
                keyframes: { from: { transform: 'rotate(0deg)' }, to: { transform: 'rotate(10deg)' } },
            }),
        },
    },
    { defaultMode: 'system' }
)

export const brand = tx.createThemeOverride(appTheme, { color: { canvas: ['#ff0000', '#00ff00'] } })
`

const APP_CARD = `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

const card = tx.style({
    backgroundColor: tokens.color.canvas,
    color: tokens.color.ink,
    fontSize: tokens.text.hero,
    boxShadow: tokens.shadow.panel,
    padding: tokens.spacing.gutter,
    animation: tokens.animate.wiggle,
    $dark: { opacity: 'opacity-50' },
    $tablet: { display: 'flex' },
})
export const cardClass = tx.className(card)
// Tailwind's own classes for the same values, as controls: raw strings Oxide finds.
export const controls = 'bg-[#ffffff] bg-[#000000] bg-[#ff0000] bg-[#00ff00] text-[#123456] text-[40px]/[48px] shadow-[0_1px_2px_rgb(0_0_0/0.5)] p-[12px] opacity-50'
`

const ADMIN_TOKENS = `import { tx } from '@tailwind-x/core/entries/admin'

export const tokens = tx.defineTokens({ color: { panel: tx.token() } })
export const adminTheme = tx.createTheme(tokens, { color: { panel: '#0000ff' } })
`

const ADMIN_PANEL = `import { tx } from '@tailwind-x/core/entries/admin'
import { tokens } from './tokens.js'

const panel = tx.style({ backgroundColor: tokens.color.panel })
export const panelClass = tx.className(panel)
export const controls = 'bg-[#0000ff]'
`

const SOURCES: Readonly<Record<string, string>> = {
    'src/app/tokens.ts': APP_TOKENS,
    'src/app/theme.ts': APP_THEME,
    'src/app/card.ts': APP_CARD,
    'src/admin/tokens.ts': ADMIN_TOKENS,
    'src/admin/panel.ts': ADMIN_PANEL,
}

type Attributes = Readonly<Record<string, string>>

interface ThemeModule {
    readonly appTheme: { attrs(mode?: string): Attributes }
    readonly brand: { attrs(): Attributes }
}

const PROPERTIES = [
    'background-color',
    'color',
    'font-size',
    'line-height',
    'box-shadow',
    'padding-top',
    'opacity',
    'display',
    'animation-name',
]

let browser: ChromiumWitness
beforeAll(async () => {
    browser = await ChromiumWitness.launch()
}, 60_000)
afterAll(async () => {
    await browser?.close()
})

const attributes = (attrs: Attributes = {}): string =>
    Object.entries(attrs)
        .map(([name, value]) => ` ${name}="${value}"`)
        .join('')

const render = (
    stylesheets: readonly string[],
    html: Attributes,
    body: string,
    options: { scheme?: 'light' | 'dark'; width?: number } = {}
): Promise<RenderedPage> =>
    browser.page(
        {
            stylesheets,
            html,
            body,
            ...(options.scheme ? { colorScheme: options.scheme } : {}),
            ...(options.width ? { width: options.width } : {}),
        },
        PROPERTIES
    )

/** Builds and commits the project; both entries' CSS and the residual modules, imported. */
async function build(root: string) {
    const session = await Session.start({ root, store: 'bypass' })
    try {
        const revision = await session.build()
        assert.deepEqual(revision.diagnostics, [])
        await session.commit(revision)
        const out = path.join(root, 'out')
        for (const [file, text] of Object.entries(SOURCES)) {
            const target = path.join(out, file)
            fs.mkdirSync(path.dirname(target), { recursive: true })
            fs.writeFileSync(
                target,
                session.transform(path.join(root, file), text)!.code
            )
        }
        const load = async <Module>(file: string) =>
            (await import(pathToFileURL(path.join(out, file)).href)) as Module
        return {
            app: session.css('app'),
            admin: session.css('admin'),
            theme: await load<ThemeModule>('src/app/theme.ts'),
            card: await load<{ cardClass: string }>('src/app/card.ts'),
            panel: await load<{ panelClass: string }>('src/admin/panel.ts'),
        }
    } finally {
        await session.dispose()
    }
}

const WHITE = 'rgb(255, 255, 255)'
const BLACK = 'rgb(0, 0, 0)'

for (const edge of EDGES)
    describe(`theme witnesses on Tailwind ${edge}`, () => {
        test('modes, system, overrides, one island, breakpoint and keyframes, two entries on one page', async () => {
            const root = edgeProject(edge, {
                'package.json': '{ "name": "@acme/web", "private": true }\n',
                'tx.config.ts': CONFIG,
                'src/app.css': '@import "tailwindcss";\n',
                'src/admin.css': '@import "tailwindcss";\n',
                ...SOURCES,
            })
            linkPackage(root, '@tailwind-x/runtime', RUNTIME)
            const built = await build(root)
            const card = built.card.cardClass
            const { appTheme, brand } = built.theme
            // The backing variables are scoped by package name and entry.
            assert.match(built.app, /--tx-acme-web-app-color-canvas: #ffffff;/u)
            assert.match(
                built.admin,
                /--tx-acme-web-admin-color-panel: #0000ff;/u
            )
            assert.deepEqual(appTheme.attrs(), { 'data-tx-mode': 'system' })
            assert.deepEqual(appTheme.attrs('dark'), { 'data-tx-mode': 'dark' })
            assert.throws(() => appTheme.attrs('dim'), /TX1261/u)

            const controls = [
                '<div id="tw-white" class="bg-[#ffffff]">x</div>',
                '<div id="tw-black" class="bg-[#000000]">x</div>',
                '<div id="tw-red" class="bg-[#ff0000]">x</div>',
                '<div id="tw-green" class="bg-[#00ff00]">x</div>',
                '<div id="tw-ink" class="text-[#123456] text-[40px]/[48px] shadow-[0_1px_2px_rgb(0_0_0/0.5)] p-[12px]">x</div>',
                '<div id="tw-faded" class="opacity-50">x</div>',
                '<div id="bare">x</div>',
            ].join('')
            const body = [
                `<div id="card" class="${card}">x</div>`,
                `<div id="override"${attributes(brand.attrs())}><div id="override-card" class="${card}">x</div></div>`,
                `<section id="island"${attributes(appTheme.attrs('light'))}><div id="island-card" class="${card}">x</div></section>`,
                controls,
            ].join('')
            const passed: string[] = []
            const page = (
                html: Attributes,
                options: { scheme?: 'light' | 'dark'; width?: number } = {}
            ) => render([built.app], html, body, options)
            const value = (
                rendered: RenderedPage,
                id: string,
                property: string
            ) => rendered.styles[id]![property]!
            const same = (
                rendered: RenderedPage,
                id: string,
                control: string,
                property: string,
                label: string
            ) =>
                assert.equal(
                    value(rendered, id, property),
                    value(rendered, control, property),
                    `${edge} ${label}: ${id} vs ${control} ${property}`
                )

            // 1. First paint without an attribute: the default mode (system) under a light preference.
            const first = await page({})
            assert.equal(first.colorScheme, 'light dark')
            same(first, 'card', 'tw-white', 'background-color', 'first paint')
            assert.equal(value(first, 'card', 'background-color'), WHITE)
            for (const property of [
                'color',
                'font-size',
                'line-height',
                'box-shadow',
                'padding-top',
            ])
                same(first, 'card', 'tw-ink', property, 'first paint')
            assert.equal(value(first, 'card', 'color'), 'rgb(18, 52, 86)')
            assert.equal(value(first, 'card', 'font-size'), '40px')
            assert.equal(value(first, 'card', 'line-height'), '48px')
            assert.equal(value(first, 'card', 'padding-top'), '12px')
            same(first, 'card', 'bare', 'opacity', 'first paint, not dark')
            passed.push('1 first paint')

            // 2. attrs("dark") on <html>: dark values, and dark: styles.
            const dark = await page(appTheme.attrs('dark'))
            assert.equal(dark.colorScheme, 'dark')
            same(dark, 'card', 'tw-black', 'background-color', 'attrs(dark)')
            assert.equal(value(dark, 'card', 'background-color'), BLACK)
            same(dark, 'card', 'tw-faded', 'opacity', 'attrs(dark)')
            assert.equal(value(dark, 'card', 'opacity'), '0.5')
            same(dark, 'card', 'tw-ink', 'color', 'attrs(dark), a scalar')
            passed.push('2 attrs(dark)')

            // 3. system under both preferences: without an attribute (the default) and with attrs("system").
            for (const html of [{}, appTheme.attrs('system')]) {
                const darkPreference = await page(html, { scheme: 'dark' })
                same(
                    darkPreference,
                    'card',
                    'tw-black',
                    'background-color',
                    'system, dark preference'
                )
                same(
                    darkPreference,
                    'card',
                    'tw-faded',
                    'opacity',
                    'system, dark preference'
                )
                const lightPreference = await page(html, { scheme: 'light' })
                same(
                    lightPreference,
                    'card',
                    'tw-white',
                    'background-color',
                    'system, light preference'
                )
                same(
                    lightPreference,
                    'card',
                    'bare',
                    'opacity',
                    'system, light preference'
                )
            }
            passed.push('3 system under both preferences')

            // 4. An override takes its values in its own mode: red under light, green under dark.
            same(
                first,
                'override-card',
                'tw-red',
                'background-color',
                'override, light'
            )
            same(
                dark,
                'override-card',
                'tw-green',
                'background-color',
                'override, dark'
            )
            const darkPreference = await page({}, { scheme: 'dark' })
            same(
                darkPreference,
                'override-card',
                'tw-green',
                'background-color',
                'override, system dark'
            )
            // Its scalar tokens stay the family's.
            same(dark, 'override-card', 'tw-ink', 'color', 'override keeps ink')
            passed.push('4 override in its mode')

            // 5. One island: a light section inside a dark <html> is light, tokens and dark: both.
            same(
                dark,
                'island-card',
                'tw-white',
                'background-color',
                'island tokens'
            )
            same(dark, 'island-card', 'bare', 'opacity', 'island dark:')
            same(
                dark,
                'card',
                'tw-black',
                'background-color',
                'outside the island'
            )
            passed.push('5 one island')

            // 6. The breakpoint token drives tablet: at two widths; the animation names keyframes the page has.
            const narrow = await page({}, { width: 600 })
            const wide = await page({}, { width: 800 })
            assert.equal(value(narrow, 'card', 'display'), 'block')
            assert.equal(value(wide, 'card', 'display'), 'flex')
            const animation = value(first, 'card', 'animation-name')
            assert.match(animation, /^tx-kf-[0-9a-f]{14}$/u)
            assert.ok(
                first.keyframes.includes(animation),
                `${edge}: ${first.keyframes.join(', ')}`
            )
            passed.push('6 breakpoint and keyframes')

            // 7. Two entries' stylesheets on one page: each keeps its own tokens.
            const both = await render(
                [built.app, built.admin],
                {},
                `<div id="card" class="${card}">x</div><div id="panel" class="${built.panel.panelClass}">x</div><div id="tw-blue" class="bg-[#0000ff]">x</div><div id="tw-white" class="bg-[#ffffff]">x</div>`
            )
            same(
                both,
                'card',
                'tw-white',
                'background-color',
                'two entries, app'
            )
            same(
                both,
                'panel',
                'tw-blue',
                'background-color',
                'two entries, admin'
            )
            assert.equal(
                value(both, 'panel', 'background-color'),
                'rgb(0, 0, 255)'
            )
            passed.push('7 two entries')

            // 8. An override takes the mode of its element at any nesting: the nearest mode element (or its own mode
            // attribute) decides, never a farther one.
            const carrier = (id: string, attrs: Attributes) =>
                `<div id="${id}" class="${card}"${attributes({ ...attrs, ...brand.attrs() })}>x</div>`
            const nested = [
                `<section${attributes(appTheme.attrs('light'))}>${carrier('in-light', {})}</section>`,
                `<section${attributes(appTheme.attrs('dark'))}>${carrier('in-dark', {})}</section>`,
                `<section${attributes(appTheme.attrs('system'))}>${carrier('in-system', {})}</section>`,
                carrier('own-light', appTheme.attrs('light')),
                carrier('own-dark', appTheme.attrs('dark')),
                carrier('at-page', {}),
                '<div id="tw-red" class="bg-[#ff0000]">x</div>',
                '<div id="tw-green" class="bg-[#00ff00]">x</div>',
            ].join('')
            const RED = 'rgb(255, 0, 0)'
            const GREEN = 'rgb(0, 255, 0)'
            for (const [html, scheme, expected] of [
                [
                    appTheme.attrs('dark'),
                    'light',
                    { 'in-light': RED, 'in-dark': GREEN, 'in-system': RED },
                ],
                [
                    appTheme.attrs('light'),
                    'light',
                    { 'in-light': RED, 'in-dark': GREEN, 'in-system': RED },
                ],
                [
                    appTheme.attrs('light'),
                    'dark',
                    { 'in-light': RED, 'in-dark': GREEN, 'in-system': GREEN },
                ],
                [
                    appTheme.attrs('dark'),
                    'dark',
                    { 'in-light': RED, 'in-dark': GREEN, 'in-system': GREEN },
                ],
            ] as const) {
                const rendered = await render([built.app], html, nested, {
                    scheme,
                })
                const label = `${html['data-tx-mode']} page, ${scheme} preference`
                const at = (id: string) =>
                    value(rendered, id, 'background-color')
                assert.equal(at('tw-red'), RED)
                assert.equal(at('tw-green'), GREEN)
                for (const [id, color] of Object.entries(expected))
                    assert.equal(at(id), color, `${edge} ${label}: ${id}`)
                assert.equal(
                    at('own-light'),
                    RED,
                    `${edge} ${label}: own-light`
                )
                assert.equal(
                    at('own-dark'),
                    GREEN,
                    `${edge} ${label}: own-dark`
                )
                assert.equal(
                    at('at-page'),
                    html['data-tx-mode'] === 'dark' ? GREEN : RED,
                    `${edge} ${label}: at-page`
                )
            }
            // Under the system default (no attribute on <html>), the preference decides an unnested override.
            for (const [scheme, color] of [
                ['light', RED],
                ['dark', GREEN],
            ] as const) {
                const rendered = await render([built.app], {}, nested, {
                    scheme,
                })
                assert.equal(
                    value(rendered, 'at-page', 'background-color'),
                    color,
                    `${edge} system default, ${scheme}`
                )
                assert.equal(
                    value(rendered, 'in-light', 'background-color'),
                    RED,
                    `${edge} system default, ${scheme}: in-light`
                )
            }
            passed.push('8 override in the mode of its element')

            assert.equal(passed.length, 8, passed.join('; '))
        }, 240_000)
    })
