// Live tier: an entry's theme projection in the user-code host, on the oldest and newest edges. The `tailwind`
// half makes the token a class of Tailwind's own; the `values` half is only output; `themeValues` swaps the values
// without touching knowledge, and Tailwind's output follows.
import { afterAll, describe, expect, test } from 'vitest'
import type { ChildTailwindHost } from '../host/child_host.ts'
import { FixtureProject, hostFor } from './fixture_project.ts'

const THEME = {
    tailwind: '@theme inline {\n  --color-brand: var(--tx-app-color-brand);\n}',
    values: ':root, [data-tx-mode="light"] {\n  --tx-app-color-brand: rgb(255 0 0);\n}',
}
const BLUE =
    ':root, [data-tx-mode="light"] {\n  --tx-app-color-brand: rgb(0 0 255);\n}'

describe.each(['4.0.0', '4.3.5'] as const)(
    'theme projection in the host on %s',
    { timeout: 120_000 },
    (edge) => {
        const opened: { host: ChildTailwindHost; project: FixtureProject }[] =
            []

        afterAll(async () => {
            for (const { host, project } of opened) {
                await host.dispose()
                project.dispose()
            }
        })

        const open = () => {
            const project = FixtureProject.create(edge, {
                'entry.css': '@import "tailwindcss";\n',
            })
            const host = hostFor(project)
            opened.push({ host, project })
            return { host, project }
        }

        test('the tailwind half makes bg-brand a class of the state, value-free; the values are output only', async () => {
            const { host, project } = open()
            await host.loadState(project.root, {
                ...project.entry(),
                theme: THEME,
            })
            await host.level1(project.root)
            const { result: knowledge } = await host.level2()
            expect(
                knowledge.summary.classes.find(
                    (entry) => entry.name === 'bg-brand'
                )
            ).toMatchObject({ key: 'backgroundColor' })
            const { result: facts } = await host.facts(['bg-brand'])
            const answer = facts.answers['bg-brand']
            expect(answer?.ok).toBe(true)
            const red = (await host.build(['bg-brand'])).result.css
            expect(red).toContain('var(--tx-app-color-brand)')
            expect(red).toContain('--tx-app-color-brand: rgb(255 0 0)')

            await host.themeValues(BLUE)
            const blue = (await host.build(['bg-brand'])).result.css
            expect(blue).toContain('--tx-app-color-brand: rgb(0 0 255)')
            expect(blue).not.toContain('rgb(255 0 0)')
            // Knowledge is untouched: the same facts answer without a new level2.
            const { result: again } = await host.facts(['bg-brand'])
            expect(again.answers['bg-brand']).toEqual(answer)
        })

        test("the project's own @theme duplicate and @custom-variant dark are found where they are written", async () => {
            const project = FixtureProject.create(edge, {
                'entry.css': [
                    '@import "tailwindcss";',
                    '@import "./tokens.css";',
                    '@custom-variant dark (&:where(.dark, .dark *));',
                    '',
                ].join('\n'),
                'tokens.css':
                    '@theme {\n  --color-other: red;\n  --color-brand: blue;\n}\n',
            })
            const host = hostFor(project)
            opened.push({ host, project })
            const { result } = await host.loadState(project.root, {
                ...project.entry(),
                theme: {
                    tailwind: `${THEME.tailwind}\n@custom-variant dark (&:where([data-tx-mode=dark], [data-tx-mode=dark] *));`,
                    values: THEME.values,
                },
            })
            expect(result.themeConflicts).toEqual({
                duplicates: [
                    {
                        variable: '--color-brand',
                        file: project.path('tokens.css'),
                        line: 3,
                        column: 3,
                    },
                ],
                darkVariant: {
                    file: project.path('entry.css'),
                    line: 3,
                    column: 1,
                },
            })
        })

        test("Tailwind's own theme is no duplicate, and an entry without a projection has no conflicts", async () => {
            const { host, project } = open()
            const replacing = await host.loadState(project.root, {
                ...project.entry(),
                theme: {
                    tailwind: '@theme {\n  --color-red-500: rgb(200 0 0);\n}',
                    values: '',
                },
            })
            expect(replacing.result.themeConflicts).toEqual({
                duplicates: [],
                darkVariant: null,
            })
            const plain = await host.loadState(project.root, project.entry())
            expect(plain.result.themeConflicts).toEqual({
                duplicates: [],
                darkVariant: null,
            })
        })

        test('TX1407: a project @utility requests the same namespaces with and without the projection', async () => {
            const project = FixtureProject.create(edge, {
                'entry.css': [
                    '@import "tailwindcss";',
                    '@theme { --tab-size-wide: 8; }',
                    '@utility tab-* { tab-size: --value(--tab-size-*); }',
                    '',
                ].join('\n'),
            })
            const host = hostFor(project)
            opened.push({ host, project })
            await host.loadState(project.root, {
                ...project.entry(),
                theme: THEME,
            })
            await host.level1(project.root)
            const { result } = await host.level2()
            expect(
                result.summary.namespaces.some((entry) => entry.root === 'tab')
            ).toBe(true)
            expect(result.namespaceChanges).toEqual([])
        })

        test('new values on a state loaded without a projection are refused', async () => {
            const { host, project } = open()
            await host.loadState(project.root, project.entry())
            await expect(host.themeValues(BLUE)).rejects.toMatchObject({
                failure: { reason: 'invalid-request' },
            })
        })
    }
)
