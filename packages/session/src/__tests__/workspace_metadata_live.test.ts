import fs from 'node:fs'
import path from 'node:path'
import { edgeProject, linkPackage } from '@tailwind-x/testkit'
import { expect, test } from 'vitest'
import { InputMatcher } from '../project/input_context.ts'
import { Session } from '../session.ts'

const manifest = (name: string, target: string) =>
    JSON.stringify({
        name,
        type: 'module',
        exports: { '.': './' + target + '.ts' },
    })
const code = (name: string) =>
    'import { tx } from "@tailwind-x/core"; import { card } from "' +
    name +
    '"; export const shown = tx.className(card);\n'
const style =
    'import { tx } from "@tailwind-x/core"; export const card = tx.style({ padding: "p-8" });\n'
const change = (file: string) => ({ file, kind: 'change' as const })

test.each(['real', 'link'] as const)(
    'a workspace manifest edit under its %s name repairs a rejected revision',
    async (eventName) => {
        const root = edgeProject('4.3.5', {
            'tx.config.ts':
                'export default { entries: { app: { css: "./app.css", include: ["./src/**/*.ts", "./workspace/**/*.ts"] } } }',
            'app.css': '@import "tailwindcss" source(none);\n',
            'src/main.ts': 'export const raw = "p-4"\n',
            'workspace/a/package.json': manifest('@proof/a', 'old'),
            'workspace/b/package.json': manifest('@proof/b', 'old'),
            'workspace/a/old.ts': 'export const retired = 1\n',
            'workspace/b/old.ts': 'export const retired = 2\n',
            'workspace/b/new.ts': 'export const raw = "p-8"\n',
        })
        const at = (file: string) => path.join(root, file)
        const a = at('workspace/a/package.json')
        const b = at('workspace/b/package.json')
        const aLink = at('node_modules/@proof/a/package.json')
        const bLink = at('node_modules/@proof/b/package.json')
        linkPackage(root, '@proof/a', path.dirname(a))
        linkPackage(root, '@proof/b', path.dirname(b))
        expect(fs.realpathSync(bLink)).toBe(b)
        const consumer = at('src/consumer.ts')
        const output = at('dist/app.css')
        const opened = () =>
            Session.start({ root, css: 'written', store: 'bypass' })
        const session = await opened()
        const plan = () => new InputMatcher(session.watchPlan())
        const state = (s: Session) => {
            const entry = s.current?.entries.get('app')
            return {
                css: s.css('app'),
                diagnostics: s.current?.diagnostics,
                candidates: entry?.candidates,
                links: entry?.links,
                texts: entry?.texts,
                residual: s.transform(consumer, code('@proof/b')),
                watch: s.watchPlan(),
            }
        }
        try {
            const committed = await session.apply([])
            const bytes = fs.readFileSync(output, 'utf8')
            fs.writeFileSync(at('workspace/b/new.ts'), style)
            fs.writeFileSync(consumer, code('@proof/a'))
            await expect(
                session.apply([
                    change(at('workspace/b/new.ts')),
                    { file: consumer, kind: 'add' },
                ])
            ).rejects.toThrow(/TX1006/u)
            const first = plan()
            fs.writeFileSync(consumer, code('@proof/b'))
            await expect(session.apply([change(consumer)])).rejects.toThrow(
                /TX1006/u
            )
            const second = plan()
            const rejected = await opened()
            try {
                expect(session.rejected?.diagnostics).toEqual(
                    (await rejected.build()).diagnostics
                )
            } finally {
                await rejected.dispose()
            }
            expect(session.current).toBe(committed)
            expect(fs.readFileSync(output, 'utf8')).toBe(bytes)
            expect(second.admits(a)).toBe(false)
            expect(second.admits(aLink)).toBe(false)
            expect(second.admits(at('unrelated.txt'))).toBe(false)
            fs.writeFileSync(b, manifest('@proof/b', 'new'))
            await session.apply([change(eventName === 'real' ? b : bLink)])
            expect(first.admits(a)).toBe(true)
            expect(first.admits(aLink)).toBe(true)
            expect(second.admits(b)).toBe(true)
            expect(second.admits(bLink)).toBe(true)
            const oracle = await opened()
            try {
                await oracle.apply([])
                expect(state(session)).toEqual(state(oracle))
                expect(state(session).residual?.code).toContain('p-8')
                expect(fs.readFileSync(output, 'utf8')).toBe(oracle.css('app'))
            } finally {
                await oracle.dispose()
            }
        } finally {
            await session.dispose()
        }
    },
    240_000
)
