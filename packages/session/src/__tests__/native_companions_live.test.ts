import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
    ChromiumWitness,
    edgePackage,
    linkPackage,
    tempProject,
    writeProjectFiles,
} from '@tailwind-x/testkit'
import { test } from 'vitest'
import { LinkedWriter } from '../packages/linked_writer.ts'
import { Session } from '../session.ts'

// The installed Tailwind of the workspace's newest edge, as a pnpm project links it (isolated or hoisted).
const installed = (name: string) => edgePackage('4.3.5', name)
const RUNTIME = path.resolve(import.meta.dirname, '../../../runtime')

function project(
    source: string,
    prefix = '',
    install?: string,
    extra: Readonly<Record<string, string>> = {}
) {
    const root = tempProject({
        'tx.config.ts':
            "export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }",
        'src/app.css': `@import "tailwindcss"${prefix ? ' prefix(tw)' : ''};`,
        'src/main.ts': source,
        ...extra,
    })
    linkPackage(root, 'tailwindcss', install ?? installed('tailwindcss'))
    linkPackage(root, '@tailwindcss/oxide', installed('@tailwindcss/oxide'))
    linkPackage(root, '@tailwind-x/runtime', RUNTIME)
    return root
}

async function build<T>(
    source: string,
    prefix = '',
    install?: string,
    extra: Readonly<Record<string, string>> = {}
) {
    const root = project(source, prefix, install, extra)
    const session = await Session.start({ root, store: 'bypass' })
    try {
        const revision = await session.build()
        assert.deepEqual(revision.diagnostics, [])
        await session.commit(revision)
        const residual =
            session.transform(path.join(root, 'src/main.ts'), source)?.code ??
            source
        writeProjectFiles(root, { 'out/main.mjs': residual })
        return {
            css: session.css(),
            exports: (await import(
                pathToFileURL(path.join(root, 'out/main.mjs')).href
            )) as T,
        }
    } finally {
        await session.dispose()
    }
}

type Attrs = Readonly<Record<string, string>>
interface Theme {
    attrs(mode?: string): Attrs
}
const attrs = (values: Attrs) =>
    Object.entries(values)
        .map(([name, value]) => ` ${name}="${value}"`)
        .join('')
const element = (id: string, className: string) =>
    `<div id="${id}" class="${className}">x</div>`

// Modify a private copy of the actual installed package, not the workspace's provider.
// The original palette still supplies the terminal value of the dependency chain.
function dependentInstall(prefix: string): string {
    const root = tempProject({})
    const install = path.join(root, 'tailwindcss')
    fs.cpSync(installed('tailwindcss'), install, {
        recursive: true,
        dereference: true,
    })
    for (const name of ['index.css', 'theme.css']) {
        const file = path.join(install, name)
        const original = fs.readFileSync(file, 'utf8')
        const lead = prefix === '' ? '--' : '--tw-'
        const modified = original
            .replace(
                /--color-red-500:[^;]+;/u,
                `--color-red-500: var(${lead}color-red-600);`
            )
            .replace(
                /--color-red-600:[^;]+;/u,
                `--color-red-600: var(${lead}color-red-700);`
            )
        assert.notEqual(modified, original)
        fs.writeFileSync(file, modified)
    }
    return install
}

for (const prefix of ['', 'tw:']) {
    test(`native defaults retain installed identity with collisions and dependencies (${prefix || 'unprefixed'})`, async () => {
        const install = dependentInstall(prefix)
        const stock = await build(
            `export const control = '${prefix}bg-red-500 ${prefix}bg-red-600 ${prefix}bg-red-700 ${prefix}bg-red-800 ${prefix}text-sm'`,
            prefix,
            install
        )
        const built = await build<{
            theme: Theme
            changed: string
            fixed: string
            indirect: string
            literal: string
            stableText: string
            changedText: string
        }>(
            `import { tx } from '@tailwind-x/core'
const tokens = tx.defineTokens({
    color: {
        red: { 500: tx.token({ override: 'tailwind-default' }), 700: tx.token({ override: 'tailwind-default' }) },
        fixedRed: tx.token(), indirectRed: tx.token(),
    },
    text: { sm: tx.token({ override: 'tailwind-default' }), stableSm: tx.token() },
})
export const theme = tx.createTheme(tokens, t => ({
    color: {
        red: { 500: [t.native.color('red-500'), t.native.color('red-800')], 700: '#123456' },
        fixedRed: t.native.color('red-500'),
        indirectRed: t.native.color('red-600'),
    },
    text: { sm: { size: '20px', lineHeight: '40px' }, stableSm: t.native.text('sm') },
}), { defaultMode: 'light' })
const changedStyle = tx.style({ backgroundColor: tokens.color.red[500] })
const fixedStyle = tx.style({ backgroundColor: tokens.color.fixedRed })
const indirectStyle = tx.style({ backgroundColor: tokens.color.indirectRed })
const literalStyle = tx.style({ backgroundColor: tokens.color.red[700] })
const stableTextStyle = tx.style({ fontSize: tokens.text.stableSm })
const changedTextStyle = tx.style({ fontSize: tokens.text.sm })
export const changed = tx.className(changedStyle)
export const fixed = tx.className(fixedStyle)
export const indirect = tx.className(indirectStyle)
export const literal = tx.className(literalStyle)
export const stableText = tx.className(stableTextStyle)
export const changedText = tx.className(changedTextStyle)
`,
            prefix,
            install
        )
        const browser = await ChromiumWitness.launch()
        try {
            const property = 'background-color'
            const properties = [property, 'font-size', 'line-height']
            const oracle = await browser.page(
                {
                    stylesheets: [stock.css],
                    body:
                        element('red500', prefix + 'bg-red-500') +
                        element('red800', prefix + 'bg-red-800') +
                        element('text', prefix + 'text-sm'),
                },
                properties
            )
            const red500 = oracle.styles.red500?.[property]
            const red800 = oracle.styles.red800?.[property]
            assert.ok(red500 && red800)
            assert.notEqual(red500, 'rgba(0, 0, 0, 0)')
            assert.notEqual(red500, red800)
            for (const mode of ['light', 'dark']) {
                const {
                    theme,
                    changed,
                    fixed,
                    indirect,
                    literal,
                    stableText,
                    changedText,
                } = built.exports
                const page = await browser.page(
                    {
                        stylesheets: [built.css],
                        html: theme.attrs(mode),
                        body:
                            element('changed', changed) +
                            element('fixed', fixed) +
                            element('indirect', indirect) +
                            element('literal', literal) +
                            element('stableText', stableText) +
                            element('changedText', changedText),
                    },
                    properties
                )
                assert.equal(
                    page.styles.changed?.[property],
                    mode === 'light' ? red500 : red800
                )
                assert.equal(page.styles.fixed?.[property], red500)
                assert.equal(page.styles.indirect?.[property], red500)
                for (const prop of ['font-size', 'line-height'])
                    assert.equal(
                        page.styles.stableText?.[prop],
                        oracle.styles.text?.[prop]
                    )
                assert.equal(page.styles.changedText?.['font-size'], '20px')
                assert.equal(page.styles.changedText?.['line-height'], '40px')
                assert.equal(page.styles.literal?.[property], 'rgb(18, 52, 86)')
            }
        } finally {
            await browser.close()
        }
    }, 180_000)
}

test('every mode and assigned override replaces the complete text companion vector', async () => {
    const built = await build<{
        theme: Theme
        scoped: Theme
        paired: Theme
        normal: string
        reverse: string
        simple: string
        rich: string
        untouched: string
        withLeading: string
    }>(`import { tx } from '@tailwind-x/core'
const tokens = tx.defineTokens({ text: { normal: tx.token(), reverse: tx.token(), simple: tx.token(), rich: tx.token(), untouched: tx.token() } })
export const theme = tx.createTheme(tokens, t => ({
    text: {
        normal: [t.native.text('sm'), '20px'],
        reverse: ['20px', t.native.text('sm')],
        simple: '20px',
        rich: { size: '20px', lineHeight: '30px' },
        untouched: { size: '20px', lineHeight: '32px' },
    }
}), { defaultMode: 'light' })
export const scoped = tx.createThemeOverride(theme, { text: { simple: { size: '24px', lineHeight: '40px' }, rich: '24px' } })
export const paired = tx.createThemeOverride(theme, { text: { rich: ['24px', '26px'] } })
const normalStyle = tx.style({ fontSize: tokens.text.normal })
const reverseStyle = tx.style({ fontSize: tokens.text.reverse })
const simpleStyle = tx.style({ fontSize: tokens.text.simple })
const richStyle = tx.style({ fontSize: tokens.text.rich })
const untouchedStyle = tx.style({ fontSize: tokens.text.untouched })
export const normal = tx.className(normalStyle)
export const reverse = tx.className(reverseStyle)
export const simple = tx.className(simpleStyle)
export const rich = tx.className(richStyle)
export const untouched = tx.className(untouchedStyle)
const leading = tx.style({ lineHeight: 'leading-8' })
export const withLeading = tx.className(normalStyle, leading)
export const native = 'text-sm'
`)
    const {
        theme,
        scoped,
        paired,
        normal,
        reverse,
        simple,
        rich,
        untouched,
        withLeading,
    } = built.exports
    const browser = await ChromiumWitness.launch()
    try {
        const properties = ['font-size', 'line-height']
        const body = (id: string) =>
            element(id + 'normal', normal) + element(id + 'reverse', reverse)
        const page = await browser.page(
            {
                stylesheets: [built.css],
                html: theme.attrs('light'),
                colorScheme: 'dark',
                body:
                    '<div style="line-height:1">' +
                    body('root') +
                    `<section${attrs(theme.attrs('dark'))}>${body('dark')}<section${attrs(theme.attrs('light'))}>${body('nested')}</section></section>` +
                    `<section${attrs(theme.attrs('system'))}>${body('system')}</section>` +
                    element('native', 'text-sm') +
                    element('simple', simple) +
                    element('rich', rich) +
                    element('untouched', untouched) +
                    `<section${attrs(scoped.attrs())}>${element('osimple', simple)}${element('orich', rich)}${element('ountouched', untouched)}</section>` +
                    `<section${attrs(paired.attrs())}>${element('lightpair', rich)}</section>` +
                    `<section${attrs(theme.attrs('dark'))}><section${attrs(paired.attrs())}>${element('darkpair', rich)}</section></section></div>`,
            },
            properties
        )
        const scalar = { 'font-size': '20px', 'line-height': '20px' }
        const native = page.styles.native
        assert.ok(native)
        assert.deepEqual(page.styles.rootnormal, native)
        assert.deepEqual(page.styles.rootreverse, scalar)
        assert.deepEqual(page.styles.darknormal, scalar)
        assert.deepEqual(page.styles.darkreverse, native)
        assert.deepEqual(page.styles.systemnormal, scalar)
        assert.deepEqual(page.styles.systemreverse, native)
        assert.deepEqual(page.styles.nestednormal, native)
        assert.deepEqual(page.styles.nestedreverse, scalar)
        // Explicit root selection on a default-light theme and the system-dark root agree.
        for (const mode of ['dark', 'system']) {
            const selected = await browser.page(
                {
                    stylesheets: [built.css],
                    html: theme.attrs(mode),
                    colorScheme: 'dark',
                    body: `<div style="line-height:1">${body('selected')}${element('leading', withLeading)}</div>`,
                },
                properties
            )
            assert.deepEqual(selected.styles.selectednormal, scalar)
            assert.deepEqual(selected.styles.selectedreverse, native)
            assert.deepEqual(selected.styles.leading, {
                'font-size': '20px',
                'line-height': '32px',
            })
        }
        assert.deepEqual(page.styles.simple, scalar)
        assert.deepEqual(page.styles.rich, {
            'font-size': '20px',
            'line-height': '30px',
        })
        assert.deepEqual(page.styles.untouched, {
            'font-size': '20px',
            'line-height': '32px',
        })
        assert.deepEqual(page.styles.osimple, {
            'font-size': '24px',
            'line-height': '40px',
        })
        assert.deepEqual(page.styles.orich, {
            'font-size': '24px',
            'line-height': '24px',
        })
        assert.deepEqual(page.styles.ountouched, page.styles.untouched)
        assert.deepEqual(page.styles.lightpair, page.styles.orich)
        assert.deepEqual(page.styles.darkpair, {
            'font-size': '26px',
            'line-height': '26px',
        })
    } finally {
        await browser.close()
    }
}, 180_000)

test('a linked native primitive is resolved again in the consumer install', async () => {
    const source = `import { tx } from '@tailwind-x/core'
export const tokens = tx.defineTokens({ color: { libraryNative: tx.token() } })
export const theme = tx.createTheme(tokens, t => ({ color: { libraryNative: t.native.color('red-500') } }))
const style = tx.style({ backgroundColor: tokens.color.libraryNative })
export const buttonClass = tx.className(style)
`
    const producerRoot = project(source)
    const producer = await Session.start({
        root: producerRoot,
        store: 'bypass',
        css: 'served',
    })
    let library: ReturnType<LinkedWriter['write']>
    let main: string
    let producerCss: string
    try {
        const revision = await producer.build()
        assert.deepEqual(revision.diagnostics, [])
        await producer.commit(revision)
        producerCss = producer.css()
        const residual = producer.transform(
            path.join(producerRoot, 'src/main.ts'),
            source
        )
        assert.ok(residual)
        main = residual.code
        library = new LinkedWriter().write(
            await producer.packageSource('app', {
                name: '@acme/native',
                version: '1.0.0',
            })
        )
    } finally {
        await producer.dispose()
    }
    const base = 'node_modules/@acme/native'
    const extra: Record<string, string> = {
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } }, packages: ['@acme/native'], trust: { packageAllowlist: ['@acme/native'] } }`,
        [`${base}/package.json`]: JSON.stringify({
            name: '@acme/native',
            version: '1.0.0',
            type: 'module',
            main: 'index.js',
            txManifest: `dist/tx/${library.index}`,
        }),
        [`${base}/index.js`]: main,
    }
    for (const [file, bytes] of library.files)
        extra[`${base}/dist/tx/${file}`] = bytes
    const install = dependentInstall('')
    const stock = await build(
        "export const controls = 'bg-red-500 bg-red-600 bg-red-700'",
        '',
        install
    )
    const consumer = await build<{ buttonClass: string }>(
        `import { tx } from '@tailwind-x/core'
export { buttonClass } from '@acme/native'
const tokens = tx.defineTokens({ color: { red: { 700: tx.token({ override: 'tailwind-default' }) } } })
export const theme = tx.createTheme(tokens, { color: { red: { 700: '#123456' } } })
const style = tx.style({ backgroundColor: tokens.color.red[700] })
export const changed = tx.className(style)
`,
        '',
        install,
        extra
    )
    const browser = await ChromiumWitness.launch()
    try {
        const property = 'background-color'
        const actual = async (css: string, className: string) =>
            (
                await browser.page(
                    { stylesheets: [css], body: element('value', className) },
                    [property]
                )
            ).styles.value?.[property]
        const expected = await actual(stock.css, 'bg-red-500')
        const old = await actual(producerCss, consumer.exports.buttonClass)
        assert.ok(expected)
        assert.notEqual(expected, old)
        assert.equal(
            await actual(consumer.css, consumer.exports.buttonClass),
            expected
        )
    } finally {
        await browser.close()
    }
}, 300_000)
