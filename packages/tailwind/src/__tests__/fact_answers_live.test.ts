// Live tier: the host's `facts` answers beyond a plain used class, through the real child on the oldest and newest edges:
// group/peer markers, a bundle's order from one `getClassOrder` (TX1211), a class Tailwind parses but the state does not
// emit (TX1202, with its nearest catalogue class), and where a candidate's variants put its CSS (TX1302/TX1105).
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FactAnswer, UsedClass } from '@tailwind-x/model'
import type { ChildTailwindHost } from '../host/child_host.ts'
import { FixtureProject, hostFor } from './fixture_project.ts'

function used(
    answers: Readonly<Record<string, FactAnswer>>,
    candidate: string
): UsedClass {
    const answer = answers[candidate]
    if (answer?.ok !== true)
        throw new Error(`${candidate}: ${answer?.reason ?? 'no answer'}`)
    return answer.used
}

describe.each(['4.0.0', '4.3.5'] as const)(
    'fact answers on %s',
    { timeout: 120_000 },
    (edge) => {
        let levelOne: { host: ChildTailwindHost; project: FixtureProject }

        beforeAll(async () => {
            const project = FixtureProject.create(edge, {
                'entry.css': '@import "tailwindcss";\n',
            })
            const host = hostFor(project)
            levelOne = { host, project }
            await host.loadState(project.root, project.entry())
            await host.level1(project.root)
        }, 120_000)

        afterAll(async () => {
            await levelOne?.host.dispose()
            levelOne?.project.dispose()
        })

        test("group and peer markers are used classes with the marker key; their variants must be Tailwind's", async () => {
            const { result } = await levelOne.host.facts([
                'group',
                'peer/card',
                'hover:group',
                'zz:peer',
            ])
            for (const candidate of ['group', 'peer/card', 'hover:group'])
                expect(used(result.answers, candidate).fact).toMatchObject({
                    key: { kind: 'utilities', reason: 'marker' },
                    declarations: [],
                    cells: [],
                })
            expect(used(result.answers, 'hover:group').variants).toEqual([
                'hover',
            ])
            expect(result.answers['zz:peer']).toEqual({
                ok: false,
                reason: '"zz" is not a Tailwind variant',
                unavailable: false,
                nearest: [],
            })
        })

        test("a bundle is ordered by one getClassOrder: the shorthand before its side, Tailwind's own order", async () => {
            const { result } = await levelOne.host.facts([], {
                bundles: [
                    ['pt-2', 'p-4'],
                    ['w-8', 'size-4', 'nope-1'],
                ],
            })
            const [padding, width] = result.orders.map((positions) =>
                positions.map((position) =>
                    position === null ? null : BigInt(position)
                )
            )
            expect(padding![1]! < padding![0]!).toBe(true)
            expect(width![1]! < width![0]!).toBe(true)
            expect(width![2]).toBeNull()
        })

        test('a class Tailwind parses but does not emit is unavailable, with its nearest catalogue class (TX1202)', async () => {
            const { result } = await levelOne.host.facts(
                ['bg-red-550', 'hover:p-banana'],
                { suggest: true }
            )
            expect(result.answers['bg-red-550']).toEqual({
                ok: false,
                reason: '"bg-red-550" emits no CSS in this stylesheet',
                unavailable: true,
                nearest: [{ candidate: 'bg-red-500', key: 'backgroundColor' }],
            })
            // Only bg-red-* classes are candidates, so the suggestion stays in the written class's family.
            expect(result.answers['hover:p-banana']).toMatchObject({
                ok: false,
                unavailable: true,
                nearest: [],
            })
        })

        test('every distinct candidate gets an own answer, including inherited names', async () => {
            const { result } = await levelOne.host.facts([
                'p-4',
                '__proto__',
                'constructor',
                'p-4',
            ])
            expect(Object.keys(result.answers)).toEqual([
                '__proto__',
                'constructor',
                'p-4',
            ])
            expect(result.answers['__proto__']).toMatchObject({ ok: false })
            expect(result.answers['constructor']).toMatchObject({ ok: false })
            expect(result.answers['p-4']).toMatchObject({ ok: true })
        })

        test('a probe, which names no class, gets no suggestion', async () => {
            const { result } = await levelOne.host.facts(['bg-red-550'])
            expect(result.answers['bg-red-550']).toMatchObject({
                unavailable: true,
                nearest: [],
            })
        })

        test("a used class carries where its variants put its CSS, from Tailwind's compile of the whole candidate", async () => {
            const { result } = await levelOne.host.facts([
                'placeholder:text-red-500',
                '*:p-4',
                '[&>svg]:p-4',
                'hover:p-4',
                'md:hover:p-4',
                '[.dark_&]:p-4',
                '[.theme-x]:p-4',
                'p-4',
            ])
            const target = (candidate: string) =>
                used(result.answers, candidate).variantTarget
            expect(target('placeholder:text-red-500')).toBe('&::placeholder')
            expect(target('*:p-4')).toBe(':is(& > *)')
            expect(target('[&>svg]:p-4')).toBe('&>svg')
            // Tailwind writes a selector without & as &:is(…): a condition on the element itself.
            for (const candidate of [
                'hover:p-4',
                'md:hover:p-4',
                '[.dark_&]:p-4',
                '[.theme-x]:p-4',
                'p-4',
            ])
                expect(target(candidate)).toBeNull()
        })
    }
)
