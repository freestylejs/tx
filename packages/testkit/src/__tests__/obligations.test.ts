// The promise ledger (`obligations.ts`): its check fails for a witness that is missing, skipped or red, its witnesses
// are files of the workspace, and CI and the release both run it over the whole suite's report.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { type Obligation, OBLIGATIONS, unproven } from '../obligations.ts'

const repository = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../..'
)

const read = (file: string): string =>
    readFileSync(path.join(repository, file), 'utf8')

describe('the ledger', () => {
    test('every promise has an id of its own, an authority and witnesses', () => {
        const ids = OBLIGATIONS.map(({ id }) => id)
        expect(new Set(ids).size).toBe(ids.length)
        for (const { authority, witnesses } of OBLIGATIONS) {
            expect(existsSync(path.join(repository, authority))).toBe(true)
            expect(witnesses.length).toBeGreaterThan(0)
        }
    })

    test.each([
        ...new Set(
            OBLIGATIONS.flatMap(({ witnesses }) =>
                witnesses.map(({ file }) => file)
            )
        ),
    ])('%s is a test file', (file) => {
        expect(file).toMatch(/\/src\/.*\.test\.ts$/u)
        expect(existsSync(path.join(repository, 'packages', file))).toBe(true)
    })
})

describe('the check', () => {
    const ledger: readonly Obligation[] = [
        {
            id: 'P',
            promise: 'it holds',
            authority: 'docs/contributing/architecture.md',
            witnesses: [
                {
                    file: 'model/src/__tests__/a.test.ts',
                    test: 'a on {edge} holds',
                },
            ],
        },
    ]
    const outcome = (edge: string, status = 'passed') => ({
        file: `/work/packages/model/src/__tests__/a.test.ts`,
        name: `a on ${edge} holds`,
        status,
    })

    test('every edge passed: nothing is unproven', () => {
        expect(unproven(ledger, [outcome('4.0.0'), outcome('4.3.5')])).toEqual(
            []
        )
    })

    test('a missing edge, a skipped, a failed and a renamed witness are each unproven', () => {
        const missing =
            'P: model/src/__tests__/a.test.ts: "a on 4.3.5 holds" did not run'
        expect(unproven(ledger, [outcome('4.0.0')])).toEqual([missing])
        expect(
            unproven(ledger, [outcome('4.0.0'), outcome('4.3.5', 'skipped')])
        ).toEqual([missing.replace('did not run', 'is skipped')])
        expect(
            unproven(ledger, [
                outcome('4.0.0'),
                outcome('4.3.5'),
                outcome('4.3.5', 'failed'),
            ])
        ).toEqual([missing.replace('did not run', 'is passed, failed')])
        expect(
            unproven(ledger, [
                outcome('4.0.0'),
                { ...outcome('4.3.5'), name: 'a on 4.3.5 held' },
            ])
        ).toEqual([missing])
    })

    test('I9 stays unproven when a transaction fault or commit point witness is skipped', () => {
        const invariant = OBLIGATIONS.find(({ id }) => id === 'I9')
        if (!invariant) throw new Error('missing I9')
        const file = 'session/src/__tests__/output_transaction.test.ts'
        const suite = 'transactional commit (architecture §9 D6, I9)'
        const required = [
            ...['stage', 'backup', 'replace'].flatMap((phase) =>
                [0, 1, 2].map(
                    (at) =>
                        `${suite} a fault at ${phase} of output ${at} leaves every previous byte and mtime, and nothing new`
                )
            ),
            ...[0, 1].map(
                (at) =>
                    `${suite} cleanup failure ${at} restores all previous bytes and mtimes after any earlier backup deletion`
            ),
            ...['stage', 'backup', 'replace'].flatMap((phase) =>
                (phase === 'stage' ? [0, 1] : [0, 1, 2]).map(
                    (at) =>
                        `${suite} with a removal, a fault at ${phase} of step ${at} leaves every previous byte and mtime`
                )
            ),
            ...[1, 2].map(
                (at) =>
                    `transactional commit on a filesystem without hard links a fault at replace of output ${at} restores every previous byte and mtime from the copies`
            ),
            'transactional commit on a filesystem without hard links a link output is backed up as a link and restored as one',
            'the commit point (a linked package index) goes last every other output is replaced first, then every commit point, then the removals',
        ]
        const passed = invariant.witnesses.map((item) => ({
            file: item.file,
            name: item.test,
            status: 'passed',
        }))
        expect(unproven([invariant], passed)).toEqual([])
        for (const name of required) {
            const others = passed.filter((item) => item.name !== name)
            expect(unproven([invariant], others)).toContain(
                `I9: ${file}: "${name}" did not run`
            )
            expect(
                unproven(
                    [invariant],
                    [...others, { file, name, status: 'skipped' }]
                )
            ).toContain(`I9: ${file}: "${name}" is skipped`)
        }
    })

    test('I9 stays unproven if the coherent generation regression is skipped', () => {
        const invariant = OBLIGATIONS.find(({ id }) => id === 'I9')
        if (!invariant) throw new Error('missing I9')
        const file = 'cli/src/__tests__/package_generation.test.ts'
        const name =
            'a linked reader overlapping publication reselects one authenticated generation and unchanged index corruption is refused'
        const passed = invariant.witnesses.map((item) => ({
            file: item.file,
            name: item.test,
            status: item.test === name ? 'skipped' : 'passed',
        }))
        expect(unproven([invariant], passed)).toContain(
            `I9: ${file}: "${name}" is skipped`
        )
    })

    test('I9 stays unproven when the lock release or scratch reclamation witness is missing or skipped', () => {
        const invariant = OBLIGATIONS.find(({ id }) => id === 'I9')
        if (!invariant) throw new Error('missing I9')
        const file = 'cli/src/__tests__/package_generation.test.ts'
        const passed = invariant.witnesses.map((item) => ({
            file: item.file,
            name: item.test,
            status: 'passed',
        }))
        for (const name of [
            'a real post-commit lock release fault reports the committed generation and permits explicit recovery',
            'scratch reclamation enumerates a shared physical index directory once and preserves unrelated files',
        ]) {
            const others = passed.filter((item) => item.name !== name)
            expect(unproven([invariant], others)).toContain(
                `I9: ${file}: "${name}" did not run`
            )
            expect(
                unproven(
                    [invariant],
                    [...others, { file, name, status: 'skipped' }]
                )
            ).toContain(`I9: ${file}: "${name}" is skipped`)
        }
    })

    test('a promise without a witness is unproven', () => {
        expect(unproven([{ ...ledger[0]!, witnesses: [] }], [])).toEqual([
            'P: no witness',
        ])
    })
})

test('CI checks the ledger over the reports of every shard of the suite', () => {
    const ci = read('.github/workflows/ci.yml')
    const shards = /^ +shard: \[(.+)\]$/mu.exec(ci)?.[1]?.split(', ') ?? []
    expect(shards.length).toBeGreaterThan(0)
    const suite = ci.indexOf(
        `- run: pnpm test --shard=\${{ matrix.shard }}/${shards.length} --reporter=default --reporter=json --outputFile.json=test-report.json`
    )
    const check = ci.indexOf(
        'node scripts/check-obligations.mjs reports/test-report-"$node"-*/test-report.json'
    )
    expect(suite).toBeGreaterThan(0)
    expect(check).toBeGreaterThan(suite)
    expect(ci).toMatch(/^ {4}ledger:\n {8}needs: test$/mu)
    expect(ci).toMatch(/^ {8}needs: \[static, test, ledger, packed\]$/mu)
})

test('a release packs nothing before CI and the class universe pass', () => {
    const release = read('.github/workflows/release.yml')
    expect(release).toContain('uses: ./.github/workflows/ci.yml')
    expect(release).toMatch(/^ {4}pack:\n {8}needs: \[plan, ci, universe\]$/mu)
    expect(release).toMatch(/^ {4}publish:\n {8}needs: pack$/mu)
})

test('the local gate reads the report the suite writes', () => {
    const { scripts } = JSON.parse(read('package.json')) as {
        scripts: Record<string, string>
    }
    expect(scripts['test:coverage']).toContain(
        '--reporter=json --outputFile.json=test-report.json'
    )
    expect(scripts['test:obligations']).toBe(
        'node scripts/check-obligations.mjs packages/test-report.json'
    )
})
