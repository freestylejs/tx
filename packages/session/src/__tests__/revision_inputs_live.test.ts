import fs from 'node:fs'
import path from 'node:path'
import { edgeProject } from '@tailwind-x/testkit'
import { expect, test } from 'vitest'
import { Session } from '../session.ts'

const ENTRY = '@import "tailwindcss" source(none);\n'
const style = (padding: string) =>
    `import { tx } from "@tailwind-x/core"; export const s = tx.create({ base: { padding: "${padding}" } });\n`
const consumer =
    'import { tx } from "@tailwind-x/core"; import { s } from "@design"; export const shown = tx.className(s.base);\n'

async function state(session: Session, file: string, code: string) {
    const entry = session.current?.entries.get('app')
    return {
        css: session.css('app'),
        candidates: entry?.candidates,
        links: entry?.links,
        texts: entry?.texts,
        diagnostics: session.current?.diagnostics,
        residual: session.transform(file, code),
    }
}

async function fresh(root: string, file: string, code: string) {
    const session = await Session.start({
        root,
        css: 'served',
        store: 'bypass',
    })
    try {
        await session.apply([])
        return await state(session, file, code)
    } finally {
        await session.dispose()
    }
}

test.each(['direct', 'extended', 'package'] as const)(
    'a %s resolver metadata edit and undo re-resolve an unchanged importer',
    async (kind) => {
        const paths = (target: string) =>
            JSON.stringify({
                compilerOptions: {
                    paths: { '@design': ['./src/' + target + '.ts'] },
                },
            })
        const manifest = (target: string) =>
            JSON.stringify({
                name: 'alias-proof',
                type: 'module',
                imports: { '#design': './src/' + target + '.ts' },
            })
        const configFile =
            kind === 'package'
                ? 'package.json'
                : kind === 'extended'
                  ? 'tsconfig.base.json'
                  : 'tsconfig.json'
        const value = kind === 'package' ? manifest : paths
        const code =
            kind === 'package'
                ? consumer.replace('@design', '#design')
                : consumer
        const root = edgeProject('4.3.5', {
            'tx.config.ts':
                'export default { entries: { app: { css: "./src/app.css", include: ["./src/**/*.ts"] } } }',
            ...(kind === 'extended'
                ? {
                      'tsconfig.json':
                          '{"extends":"./tsconfig.base.json","include":["src/**/*.ts"]}',
                  }
                : {}),
            [configFile]: value('a'),
            'src/app.css': ENTRY,
            'src/a.ts': style('p-4'),
            'src/b.ts': style('p-8'),
            'src/consumer.ts': code,
        })
        const alias = path.join(root, configFile)
        const file = path.join(root, 'src/consumer.ts')
        const session = await Session.start({
            root,
            css: 'served',
            store: 'bypass',
        })
        try {
            await session.apply([])
            expect((await state(session, file, code)).residual?.code).toContain(
                'p-4'
            )
            expect(session.watchPlan().files).toContain(alias)
            expect(session.watchPlan().files).toContain(
                path.join(
                    root,
                    kind === 'package' ? 'package.json' : 'tsconfig.json'
                )
            )
            for (const [target, candidate] of [
                ['b', 'p-8'],
                ['a', 'p-4'],
            ] as const) {
                fs.writeFileSync(alias, value(target))
                await session.apply([{ file: alias, kind: 'change' }])
                const incremental = await state(session, file, code)
                expect(incremental.residual?.code).toContain(candidate)
                expect(incremental).toEqual(await fresh(root, file, code))
            }
        } finally {
            await session.dispose()
        }
    },
    180_000
)

test.each([false, true])(
    'a missing CSS import is repairable without another entry edit (prior commit: %s)',
    async (prior) => {
        const root = edgeProject('4.3.5', {
            'tx.config.ts':
                'export default { entries: { app: { css: "./src/app.css", include: ["./src/**/*.js"] } } }',
            'src/app.css': prior
                ? ENTRY
                : ENTRY + '@import "./later/theme.css";\n',
            'src/main.js': 'export const name = "p-37"\n',
        })
        const entry = path.join(root, 'src/app.css')
        const missing = path.join(root, 'src/later/theme.css')
        const file = path.join(root, 'src/main.js')
        const code = fs.readFileSync(file, 'utf8')
        const session = await Session.start({
            root,
            css: 'served',
            store: 'bypass',
        })
        try {
            let before: string | null = null
            if (prior) {
                await session.apply([])
                before = session.css('app')
                fs.writeFileSync(
                    entry,
                    ENTRY + '@import "./later/theme.css";\n'
                )
            }
            await expect(
                session.apply(prior ? [{ file: entry, kind: 'change' }] : [])
            ).rejects.toThrow(/stylesheet/u)
            expect(session.watchPlan().files).toContain(missing)
            expect(session.current?.entries.get('app')?.css ?? null).toBe(
                before
            )
            fs.mkdirSync(path.dirname(missing), { recursive: true })
            fs.writeFileSync(missing, '.repaired { @apply p-12; }\n')
            await session.apply([{ file: missing, kind: 'add' }])
            expect(session.css('app')).toContain('.repaired')
            expect(await state(session, file, code)).toEqual(
                await fresh(root, file, code)
            )
        } finally {
            await session.dispose()
        }
    },
    180_000
)
