// A theme prefix end to end in the host (`@import "tailwindcss" prefix(tw)`): Tailwind parses a candidate only with
// the prefix first (`tw:md:p-4`), so the catalogue, Level 1 and Level 2 summaries, facts and builds all name a class
// that way. Level 1 of a prefixed project is Tailwind's stylesheet under the same prefix.
import { afterEach, describe, expect, test } from 'vitest'
import type { FactAnswer } from '@tailwind-x/model'
import type { Edge } from './edges.ts'
import { OpenHosts } from './open_hosts.ts'

const hosts = new OpenHosts()
afterEach(() => hosts.dispose())

const used = (answer: FactAnswer | undefined) => {
    if (answer?.ok !== true) throw new Error(answer?.reason ?? 'no answer')
    return answer.used
}

describe.each(['4.0.0', '4.3.5'] as const)(
    'theme prefix on %s',
    { timeout: 180_000 },
    (edge: Edge) => {
        test('every name is Tailwind’s prefixed spelling, and Level 2 over the prefixed Level 1 changes nothing', async () => {
            const { project, host } = hosts.open(edge, {
                'entry.css': '@import "tailwindcss" prefix(tw);\n',
            })
            const state = (await host.loadState(project.root, project.entry()))
                .result
            expect(state.prefix).toBe('tw')
            const levelOne = (
                await host.level1(project.root, {
                    prefix: state.prefix,
                    summary: true,
                })
            ).result.summary!
            expect(levelOne.prefix).toBe('tw')
            expect(
                levelOne.classes.every((entry) => entry.name.startsWith('tw:'))
            ).toBe(true)
            const p4 = levelOne.classes.find((entry) => entry.name === 'tw:p-4')
            expect(p4?.key).toBe('padding')
            const levelTwo = (await host.level2()).result
            expect(levelTwo.added).toEqual([])
            expect(levelTwo.changed).toEqual([])
            expect(levelTwo.removed).toEqual([])
            const { answers } = (
                await host.facts([
                    'tw:p-4',
                    'tw:md:hover:bg-red-50',
                    'tw:p-[13px]!',
                    'p-4',
                    'md:tw:p-4',
                ])
            ).result
            expect(used(answers['tw:p-4'])).toMatchObject({
                variants: [],
                base: 'tw:p-4',
                fact: {
                    candidate: 'tw:p-4',
                    key: { kind: 'key', key: 'padding' },
                },
            })
            expect(used(answers['tw:md:hover:bg-red-50'])).toMatchObject({
                variants: ['md', 'hover'],
                base: 'tw:bg-red-50',
            })
            expect(used(answers['tw:p-[13px]!'])).toMatchObject({
                base: 'tw:p-[13px]',
                important: true,
                flags: used(answers['tw:p-4']).flags,
            })
            expect(answers['p-4']).toEqual({
                ok: false,
                reason: '"p-4" lacks the theme prefix: Tailwind reads "tw:p-4"',
                unavailable: false,
                nearest: [],
            })
            expect(answers['md:tw:p-4']).toMatchObject({ ok: false })
            const css = (await host.build(['tw:p-4'])).result.css
            expect(css).toContain('.tw\\:p-4')
            expect(css).toContain('var(--tw-spacing)')
        })

        test('a prefix changes no class but its name: the same classes, each under the same key', async () => {
            const keysUnder = async (prefix: string | null) => {
                const lead = prefix === null ? '' : `${prefix}:`
                const { project, host } = hosts.open(edge, {
                    'entry.css': `@import "tailwindcss"${prefix === null ? '' : ` prefix(${prefix})`};\n`,
                })
                await host.loadState(project.root, project.entry())
                const summary = (
                    await host.level1(project.root, { prefix, summary: true })
                ).result.summary
                return (summary?.classes ?? []).map(
                    ({ name, key }) => `${name.slice(lead.length)} ${key}`
                )
            }
            const plain = await keysUnder(null)
            expect(plain.length).toBeGreaterThan(11_000)
            expect(plain).toContain('line-clamp-none lineClamp')
            expect(await keysUnder('tw')).toEqual(plain)
        })

        test('variant targets of a prefixed state', async () => {
            const { project, host } = hosts.open(edge, {
                'entry.css': '@import "tailwindcss" prefix(tw);\n',
            })
            await host.loadState(project.root, project.entry())
            const summary = (
                await host.level1(project.root, { prefix: 'tw', summary: true })
            ).result.summary!
            const targets = new Map(
                summary.variantTargets.map((entry) => [
                    entry.selector,
                    entry.variant,
                ])
            )
            expect(targets.get('&::placeholder')).toBe('placeholder')
            expect(targets.get('&::before')).toBe('before')
        })
    }
)
