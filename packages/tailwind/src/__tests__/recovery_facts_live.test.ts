// Live tier: what the host's facts give a recovery, through the real child on the oldest and newest edges: the classes
// nearest to one that emits nothing, in the author's spelling (TX1202), and whether a class is a finite spelling that the
// catalogue does not list (TX1214).
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FactAnswer } from '@tailwind-x/model'
import type { ChildTailwindHost } from '../host/child_host.ts'
import { FixtureProject, hostFor } from './fixture_project.ts'

/** `filter` again, with a value Tailwind can compile but not enumerate (`haze`), and a root with negative values. */
const PLUGIN = `const values = { tint: 'sepia(1)' }
Object.defineProperty(values, 'haze', { value: 'blur(3px)', enumerable: false })
module.exports = {
    handler({ matchUtilities }) {
        matchUtilities({ filter: (value) => ({ filter: value }) }, { values })
        matchUtilities(
            { slide: (value) => ({ translate: value }) },
            {
                values: Object.defineProperty({}, 'far', { value: '9px', enumerable: false }),
                supportsNegativeValues: true,
            }
        )
    },
}
`

/** The spelling suggested under `key`, if any. */
function suggestion(answer: FactAnswer | undefined, key: string) {
    if (answer === undefined || answer.ok || !answer.unavailable)
        throw new Error(`not an unavailable class: ${JSON.stringify(answer)}`)
    return answer.nearest.find((item) => item.key === key)?.candidate
}

function unlisted(answer: FactAnswer | undefined): boolean {
    if (answer?.ok !== true) throw new Error(answer?.reason ?? 'no answer')
    return answer.unlisted
}

describe.each([
    ['4.0.0', ''],
    ['4.0.0', 'tw'],
    ['4.3.5', ''],
    ['4.3.5', 'tw'],
] as const)(
    'recovery facts on %s with the prefix "%s"',
    { timeout: 120_000 },
    (edge, prefix) => {
        let host: ChildTailwindHost
        let project: FixtureProject
        const lead = prefix === '' ? '' : `${prefix}:`
        const answer = async (candidate: string) => {
            const { result } = await host.facts([`${lead}${candidate}`], {
                suggest: true,
            })
            return result.answers[`${lead}${candidate}`]
        }

        beforeAll(async () => {
            project = FixtureProject.create(edge, {
                'entry.css': `@import "tailwindcss"${prefix === '' ? '' : ` prefix(${prefix})`};\n@plugin "./haze.cjs";\n`,
                'haze.cjs': PLUGIN,
            })
            host = hostFor(project)
            await host.loadState(project.root, project.entry())
            await host.level1(project.root, { prefix: prefix || null })
            await host.level2()
        }, 120_000)

        afterAll(async () => {
            await host?.dispose()
            project?.dispose()
        })

        test.each([
            ['p-4.!', 'padding', 'p-4!'],
            ['!p-4.', 'padding', '!p-4'],
            ['hover:p-4.!', 'padding', 'hover:p-4!'],
            ['md:hover:p-4.', 'padding', 'md:hover:p-4'],
            ['bg-rde-500/50', 'backgroundColor', 'bg-red-500/50'],
            [
                'dark:!bg-rde-500/[0.3]',
                'backgroundColor',
                'dark:!bg-red-500/[0.3]',
            ],
            ['text-smm', 'fontSize', 'text-sm'],
        ])('%s is corrected under %s to %s', async (written, key, right) => {
            expect(suggestion(await answer(written), key)).toBe(
                `${lead}${right}`
            )
            expect(await answer(right)).toMatchObject({ ok: true })
        })

        test.each([
            // The base is right: a bad modifier has no base to correct.
            ['bg-red-500/banana', 'backgroundColor'],
            // No class near it.
            ['p-banana', 'padding'],
            // Near a class of another key only.
            ['text-cente', 'fontSize'],
        ])('%s has no suggestion under %s', async (written, key) => {
            expect(suggestion(await answer(written), key)).toBeUndefined()
        })

        test('a suggestion under a variant that prints nothing is not given', async () => {
            const given = await answer('group-not-hover:p-4.')
            expect(suggestion(given, 'padding')).toBeUndefined()
        })

        test('only a finite spelling that the catalogue does not list is unlisted', async () => {
            for (const name of [
                'filter-haze',
                '-slide-far',
                'hover:filter-haze!',
            ])
                expect([name, unlisted(await answer(name))]).toEqual([
                    name,
                    true,
                ])
            for (const name of [
                'filter-tint',
                'p-4',
                'p-13',
                'p-4.5',
                'w-3/7',
                'w-[13px]',
                'z-17',
                '-rotate-17',
                'border-x-17',
                'from-7%',
                'bg-red-500/50',
                '[color:red]',
                'bg-(--x)',
                'group',
                'peer/card',
            ])
                expect([name, unlisted(await answer(name))]).toEqual([
                    name,
                    false,
                ])
        })
    }
)
