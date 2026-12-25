import fs from 'node:fs'
import path from 'node:path'
import { edgeProject } from '@tailwind-x/testkit'
import { expect, test } from 'vitest'
import { InputMatcher } from '../project/input_context.ts'
import { Session } from '../session.ts'

const ENTRY = '@import "tailwindcss" source(none);\n'
const CONSUMER =
    'import { tx } from "@tailwind-x/core"; import { card } from "@design"; export const shown = tx.className(card);\n'
const paths = (target: string) =>
    JSON.stringify({
        compilerOptions: { paths: { '@design': ['./src/' + target + '.ts'] } },
    })

function project(initial: boolean) {
    const root = edgeProject('4.3.5', {
        'tx.config.ts':
            'import { include } from "./config-helper.ts"; export default { entries: { app: { css: "./app.css", include } } }',
        'config-helper.ts': 'export const include = ["./src/**/*.ts"]',
        'app.css': ENTRY,
        'src/main.ts': 'export const raw = "p-4"\n',
        'src/old.ts': 'export const retired = 1\n',
        'src/next.ts': 'export const retired = 2\n',
        'src/new.ts':
            'import { tx } from "@tailwind-x/core"; export const card = tx.style({ padding: "p-8" });\n',
        'tsconfig.json': '{"extends":"./first.json"}',
        'first.json': paths('old'),
        'second.json': paths('next'),
        ...(initial ? { 'src/consumer.ts': CONSUMER } : {}),
    })
    // The initial committed state has no resolver imports.
    if (!initial)
        fs.writeFileSync(
            path.join(root, 'src/new.ts'),
            'export const raw = "p-8"\n'
        )
    return root
}

const opened = (root: string) =>
    Session.start({ root, css: 'written', store: 'bypass' })
const change = (file: string) => ({ file, kind: 'change' as const })
const plan = (session: Session) => new InputMatcher(session.watchPlan())
const state = (session: Session, file: string) => ({
    css: session.css('app'),
    diagnostics: session.current?.diagnostics,
    candidates: session.current?.entries.get('app')?.candidates,
    links: session.current?.entries.get('app')?.links,
    residual: session.transform(file, CONSUMER),
})

test('an initial returned diagnostic revision retains its resolver and source evidence until repair', async () => {
    const root = project(true)
    const alias = path.join(root, 'first.json')
    const consumer = path.join(root, 'src/consumer.ts')
    const theme = path.join(root, 'theme.css')
    fs.writeFileSync(theme, ':root { --proof: 42; }\n')
    fs.appendFileSync(
        path.join(root, 'app.css'),
        '@import "./theme.css";\n@source "./templates/**/*.html";\n'
    )
    const session = await opened(root)
    try {
        const rejected = await session.build()
        expect(rejected.diagnostics.map(({ code }) => code)).toContain('TX1006')
        expect(session.current).toBeNull()
        expect(plan(session).admits(alias)).toBe(true)
        expect(plan(session).admits(theme)).toBe(true)
        expect(
            plan(session).admits(path.join(root, 'templates/new.html'))
        ).toBe(true)
        expect(plan(session).admits(path.join(root, 'config-helper.ts'))).toBe(
            false
        )
        expect(plan(session).admits(path.join(root, 'unrelated.txt'))).toBe(
            false
        )
        fs.writeFileSync(alias, paths('new'))
        await session.apply([change(alias)])
        const oracle = await opened(root)
        try {
            await oracle.apply([])
            expect(state(session, consumer)).toEqual(state(oracle, consumer))
            expect(state(session, consumer).residual?.code).toContain('p-8')
        } finally {
            await oracle.dispose()
        }
    } finally {
        await session.dispose()
    }
}, 180_000)

test('real attempts replace obsolete recovery inputs; inspection and proposals leave them alone', async () => {
    const root = project(false)
    const session = await opened(root)
    const consumer = path.join(root, 'src/consumer.ts')
    const first = path.join(root, 'first.json')
    const second = path.join(root, 'second.json')
    const config = path.join(root, 'tsconfig.json')
    const cssFile = path.join(root, 'app.css')
    const output = path.join(root, 'dist/app.css')
    try {
        const committed = await session.apply([])
        const bytes = fs.readFileSync(output, 'utf8')
        expect(plan(session).admits(first)).toBe(false)
        fs.writeFileSync(
            path.join(root, 'src/new.ts'),
            'import { tx } from "@tailwind-x/core"; export const card = tx.style({ padding: "p-8" });\n'
        )
        fs.writeFileSync(consumer, CONSUMER)
        await expect(
            session.apply([
                change(path.join(root, 'src/new.ts')),
                { file: consumer, kind: 'add' },
            ])
        ).rejects.toThrow(/TX1006/u)
        expect(session.current).toBe(committed)
        expect(fs.readFileSync(output, 'utf8')).toBe(bytes)
        expect(plan(session).admits(first)).toBe(true)
        const rejectedPlan = session.watchPlan()
        fs.writeFileSync(config, '{"extends":"./second.json"}')
        await session.diagnose()
        await session.inspection()
        await session.propose(
            new Map([[cssFile, ENTRY + '@import "./hypothetical.css";\n']])
        )
        expect(session.watchPlan()).toEqual(rejectedPlan)
        await expect(session.apply([change(config)])).rejects.toThrow(/TX1006/u)
        expect(plan(session).admits(second)).toBe(true)
        expect(plan(session).admits(first)).toBe(false)
        expect(plan(session).admits(path.join(root, 'hypothetical.css'))).toBe(
            false
        )
        expect(session.current).toBe(committed)
        expect(fs.readFileSync(output, 'utf8')).toBe(bytes)
        fs.writeFileSync(second, paths('new'))
        await session.apply([change(second)])
        const oracle = await opened(root)
        try {
            await oracle.apply([])
            expect(state(session, consumer)).toEqual(state(oracle, consumer))
            expect(fs.readFileSync(output, 'utf8')).toBe(session.css('app'))
            expect(session.watchPlan()).toEqual(oracle.watchPlan())
        } finally {
            await oracle.dispose()
        }
    } finally {
        await session.dispose()
    }
}, 240_000)

test('a failed host load retains the data file its plugin read, not just the stylesheet', async () => {
    const root = edgeProject('4.3.5', {
        'tx.config.ts':
            'export default { entries: { app: { css: "./app.css", include: ["./src/**/*.ts"] } } }',
        'app.css': ENTRY + '@plugin "./plugin.mjs";\n',
        'src/main.ts': 'export const raw = "proof"\n',
        'plugin.mjs': `import fs from 'node:fs'; export default function ({addUtilities}) { const data = fs.readFileSync(new URL('./value.txt', import.meta.url), 'utf8'); if (data === 'bad') throw new Error('invalid plugin input'); addUtilities({'.proof': { color: data }}) }`,
        'value.txt': 'bad',
    })
    const data = path.join(root, 'value.txt')
    const session = await opened(root)
    try {
        await expect(session.build()).rejects.toThrow(/invalid plugin input/u)
        expect(plan(session).admits(data)).toBe(true)
        fs.writeFileSync(data, 'red')
        await session.apply([change(data)])
        expect(session.css('app')).toContain('.proof')
        const oracle = await opened(root)
        try {
            await oracle.apply([])
            expect(session.css('app')).toBe(oracle.css('app'))
        } finally {
            await oracle.dispose()
        }
    } finally {
        await session.dispose()
    }
}, 180_000)

test('a thrown stylesheet failure retains the resolver reads already observed by source analysis', async () => {
    const root = project(true)
    const alias = path.join(root, 'first.json')
    const missing = path.join(root, 'missing.css')
    const css = path.join(root, 'app.css')
    fs.appendFileSync(css, '@import "./missing.css";\n')
    const session = await opened(root)
    try {
        await expect(session.build()).rejects.toThrow(/stylesheet/u)
        expect(plan(session).admits(missing)).toBe(true)
        expect(plan(session).admits(alias)).toBe(true)
        fs.writeFileSync(missing, ':root { --proof: 42; }\n')
        fs.writeFileSync(alias, paths('new'))
        await session.apply([{ file: missing, kind: 'add' }, change(alias)])
        expect(session.css('app')).toContain('--proof')
        expect(
            session.transform(path.join(root, 'src/consumer.ts'), CONSUMER)
                ?.code
        ).toContain('p-8')
    } finally {
        await session.dispose()
    }
}, 180_000)
