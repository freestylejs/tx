import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { CHECKED_TAILWIND } from '../checked_tailwind.ts'
import { publishedVersions, versionsToCheck } from '../tailwind_versions.ts'

const NONE = { checked: [], pinned: [] }

describe('the releases the universe canary checks', () => {
    test('the newest patch of every 4.x minor and the pinned ones stay when they are checked; nothing else does', () => {
        const published = [
            '3.4.17',
            '4.0.0-beta.1',
            '4.0.0',
            '4.0.17',
            '4.1.9',
            '4.1.10',
            '4.1.11',
            '4.10.2',
            '4.2.4',
            '5.0.0',
            '0.0.0-insiders.1',
        ]
        expect(
            versionsToCheck(published, {
                checked: ['4.0.0', '4.0.17', '4.1.9', '4.1.10', '4.1.11'],
                pinned: ['4.0.0', '4.2.4', '4.1.9'],
            })
        ).toEqual(['4.0.0', '4.0.17', '4.1.9', '4.1.11', '4.2.4', '4.10.2'])
    })

    test('every release no run has passed on is checked, old minors and superseded patches too, until it is recorded', () => {
        const published = ['4.0.16', '4.0.17', '4.0.18', '4.1.0-beta.1']
        const known = (checked: string[]) => ({ checked, pinned: [] })
        expect(versionsToCheck(published, known(['4.0.16']))).toEqual([
            '4.0.17',
            '4.0.18',
        ])
        expect(versionsToCheck(published, known(['4.0.16', '4.0.18']))).toEqual(
            ['4.0.17', '4.0.18']
        )
        expect(versionsToCheck(published, known(['4.0.16', '4.0.17']))).toEqual(
            ['4.0.18']
        )
    })

    test.each([
        [{ ...NONE, pinned: ['4.0.0', '4.3.5'] }],
        [{ ...NONE, checked: ['4.3.5'] }],
    ])(
        'an answer without a release the repository knows is an error: %j',
        (known) => {
            expect(() => versionsToCheck(['4.0.0'], known)).toThrow('4.3.5')
        }
    )

    test('a recorded release is a stable 4.x one, once, in order', () => {
        const everyone = [...new Set(CHECKED_TAILWIND)]
        expect(versionsToCheck(everyone, NONE)).toEqual(CHECKED_TAILWIND)
    })
})

describe('the registry’s answer', () => {
    test('a list of releases', () => {
        expect(publishedVersions(['4.0.0', '4.3.5'])).toEqual([
            '4.0.0',
            '4.3.5',
        ])
    })

    test.each([[null], ['4.0.0'], [{ versions: ['4.0.0'] }], [['4.0.0', 4]]])(
        '%j is an error, never no releases',
        (answer) => {
            expect(() => publishedVersions(answer)).toThrow(
                'tailwindcss releases'
            )
        }
    )
})

const workflow = (name: string): string =>
    readFileSync(
        path.resolve(
            path.dirname(fileURLToPath(import.meta.url)),
            '../../../../.github/workflows',
            name
        ),
        'utf8'
    )

test('the canary runs on a schedule, on evidence changes and before every release', () => {
    const universe = workflow('universe.yml')
    for (const trigger of ['schedule:', 'workflow_call:', 'pull_request:'])
        expect(universe).toContain(trigger)
    for (const source of [
        'packages/tailwind/src/**',
        'packages/testkit/edges/**',
        'packages/testkit/src/oracle/**',
    ])
        expect(universe).toContain(`- ${source}`)
    expect(universe).toContain('node scripts/universe-versions.mjs')
    expect(universe).toContain('node scripts/universe-canary.mjs')
    const release = workflow('release.yml')
    expect(release).toContain('uses: ./.github/workflows/universe.yml')
    expect(release).toContain('needs: [plan, ci, universe]')
})
