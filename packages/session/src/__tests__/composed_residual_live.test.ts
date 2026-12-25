import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
    edgePackage,
    tempProject,
    linkPackage,
    writeProjectFiles,
} from '@tailwind-x/testkit'
import { test } from 'vitest'
import { Session } from '../session.ts'

const SOURCE = `import { tx as t } from '@tailwind-x/core'
const base = t.style({ display: 'flex', padding: 'p-4' })
const tight = t.style({ padding: 'pt-2' })
const button = t.recipe({ base })
const width = t.css.variable('width', { name: 'width' })
export const nested = (on) => t.props(t.compose(base, on() && tight))
export const split = (on) => {
    const combined = t.compose(base, on() && tight)
    return t.props(combined)
}
export const flat = (on) => t.props(base, on() && tight)
export const condition = (on) => t.className((on() && t.className(base) === 'flex p-4') && tight)
export const caller = (on) => t.props(button({}, t.compose(base, on() && tight)))
export const binding = () => t.props(width.set(t.className(base).length))
export const shadowed = (t) => t.compose()
`

interface Props {
    readonly className: string
}
interface Residual {
    nested(on: () => boolean): Props
    split(on: () => boolean): Props
    flat(on: () => boolean): Props
    caller(on: () => boolean): Props
    condition(on: () => boolean): string
    binding(): { readonly style: Readonly<Record<string, unknown>> }
    shadowed(t: { compose(): string }): string
}

function project(
    source: string,
    extra: Readonly<Record<string, string>> = {}
): string {
    const root = tempProject({
        'tx.config.ts':
            "export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }",
        'src/app.css': '@import "tailwindcss";',
        'src/main.ts': source,
        ...extra,
    })
    for (const name of ['tailwindcss', '@tailwindcss/oxide'])
        linkPackage(root, name, edgePackage('4.3.5', name))
    return root
}

test('nested residuals execute like split and flattened sites with one evaluation', async () => {
    const root = project(SOURCE)
    linkPackage(
        root,
        '@tailwind-x/runtime',
        path.resolve(import.meta.dirname, '../../../runtime')
    )
    const session = await Session.start({ root, store: 'bypass' })
    try {
        const revision = await session.build()
        assert.deepEqual(revision.diagnostics, [])
        await session.commit(revision)
        const residual = session.transform(
            path.join(root, 'src/main.ts'),
            SOURCE
        )?.code
        assert.ok(residual)
        writeProjectFiles(root, { 'out/main.mjs': residual })
        const built = (await import(
            pathToFileURL(path.join(root, 'out/main.mjs')).href
        )) as Residual
        for (const choice of [true, false]) {
            let count = 0
            const on = () => {
                count += 1
                return choice
            }
            const expected = { className: choice ? 'flex pt-2' : 'flex p-4' }
            for (const run of [
                built.nested,
                built.split,
                built.flat,
                built.caller,
            ]) {
                assert.deepEqual(run(on), expected)
                assert.equal(count, 1)
                count = 0
            }
            assert.equal(built.condition(on), choice ? 'pt-2' : '')
            assert.equal(count, 1)
        }
        assert.deepEqual(Object.values(built.binding().style), [8])
        assert.equal(
            built.shadowed({ compose: () => 'user code' }),
            'user code'
        )
    } finally {
        await session.dispose()
    }
}, 180_000)

test('star barrel handles and known slot members execute through a real session', async () => {
    const base = `import { tx } from '@tailwind-x/core'
export const button = tx.style({ padding: 'p-4' })
export const appearance = tx.defineStyleContract('appearance', { keys: ['padding'] })
export const card = tx.slotRecipe({ slots: ['root', 'title'], base: { root: button, title: tx.style({ display: 'block' }) } })
`
    const source = `import { tx } from '@tailwind-x/core'
import { button, appearance, card } from './barrel.ts'
const override = appearance.style({ padding: 'pt-2' })
const chosen = card()
export const result = tx.className(button, override)
export const hoisted = tx.props(chosen.title)
export const local = () => { const slots = card(); return tx.props(slots.title) }
export const direct = tx.props(card().title)
`
    const files = {
        'src/base.ts': base,
        'src/layer.ts': "export * from './base.ts'",
        'src/barrel.ts': "export * from './layer.ts'",
        'src/main.ts': source,
    }
    const root = project(source, files)
    linkPackage(
        root,
        '@tailwind-x/runtime',
        path.resolve(import.meta.dirname, '../../../runtime')
    )
    const session = await Session.start({ root, store: 'bypass' })
    try {
        const revision = await session.build()
        assert.deepEqual(revision.diagnostics, [])
        await session.commit(revision)
        for (const [file, text] of Object.entries(files)) {
            const residual =
                session.transform(path.join(root, file), text)?.code ?? text
            writeProjectFiles(root, {
                [`out/${path.basename(file)}`]: residual,
            })
        }
        const built = (await import(
            pathToFileURL(path.join(root, 'out/main.ts')).href
        )) as {
            result: string
            hoisted: Props
            local(): Props
            direct: Props
        }
        assert.equal(built.result, 'pt-2')
        assert.deepEqual(built.hoisted, { className: 'block' })
        assert.deepEqual(built.local(), built.hoisted)
        assert.deepEqual(built.direct, built.hoisted)
    } finally {
        await session.dispose()
    }
}, 180_000)

test('an unsupported owned helper in a copied expression fails closed', async () => {
    const source = `import { tx } from '@tailwind-x/core'
const base = tx.style({ padding: 'p-4' })
export const show = () => tx.className(Boolean(tx.token()) && base)
`
    const session = await Session.start({
        root: project(source),
        store: 'bypass',
    })
    try {
        const revision = await session.build()
        assert.ok(
            revision.diagnostics.some(
                (d) =>
                    d.code === 'TX1003' && d.location?.file.endsWith('main.ts')
            )
        )
    } finally {
        await session.dispose()
    }
}, 180_000)
