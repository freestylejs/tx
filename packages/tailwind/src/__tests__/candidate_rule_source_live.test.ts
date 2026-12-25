import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'
import { FixtureProject, hostFor } from './fixture_project.ts'

const PLUGIN = `
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const count = fileURLToPath(new URL('./compiles.txt', import.meta.url))
export default function ({ addUtilities }) {
    appendFileSync(count, 'compile\\n')
    addUtilities({ '.custom-rule': { padding: '13px' } })
}
`

// Session reference F: used rules come from the committed sheet; only unused
// rules compile the unchanged stylesheet. Each call with unused candidates
// compiles its own query compiler and keeps none.
test.each(['4.0.0', '4.3.5'] as const)(
    'rules use the committed sheet and a query compiler per call on %s',
    async (edge) => {
        const project = FixtureProject.create(edge, {
            'entry.css': '@import "tailwindcss"; @plugin "./plugin.mjs";',
            'plugin.mjs': PLUGIN,
            'compiles.txt': '',
        })
        const host = hostFor(project)
        const count = () =>
            readFileSync(project.path('compiles.txt'), 'utf8').split(
                'compile\n'
            ).length - 1
        try {
            await host.loadState(project.root, project.entry())
            await host.level1(project.root)
            await host.level2()
            const first = await host.build(['p-4', 'bg-red-500/50'])
            const baseline = count()
            assert.ok(baseline > 0)
            const committed = {
                css: first.result.css,
                candidates: ['p-4', 'bg-red-500/50'],
            }
            const used = await host.facts(['p-4', 'bg-red-500/50'], {
                rules: true,
                committedRules: committed,
            })
            assert.match(used.result.rules?.['p-4'] ?? '', /padding/u)
            assert.equal(count(), baseline, 'used rules need no compile')
            const repeated = await host.facts(committed.candidates, {
                rules: true,
                committedRules: committed,
            })
            assert.deepEqual(repeated.result.rules, used.result.rules)
            assert.equal(
                count(),
                baseline,
                'warm used rules do not compile either'
            )
            if (edge === '4.3.5')
                assert.match(
                    used.result.rules?.['bg-red-500/50'] ?? '',
                    /color-mix\(in srgb/u
                )
            const cold = await host.facts(['p-9'], {
                rules: true,
                committedRules: committed,
            })
            assert.match(cold.result.rules?.['p-9'] ?? '', /padding/u)
            assert.equal(count(), baseline + 1)
            const warm = await host.facts(['custom-rule', 'p-9'], {
                rules: true,
                committedRules: committed,
            })
            assert.equal(warm.result.rules?.['p-9'], cold.result.rules?.['p-9'])
            assert.match(warm.result.rules?.['custom-rule'] ?? '', /13px/u)
            // Before the per-call sheet, this call reused the state's one query compiler (baseline + 1).
            assert.equal(
                count(),
                baseline + 2,
                'each call with unused rules compiles once'
            )
            assert.equal(
                (await host.build(committed.candidates)).result.css,
                first.result.css
            )
            const next = await host.build([...committed.candidates, 'p-8'])
            assert.match(next.result.css, /\.p-8\s*\{/u)
            assert.doesNotMatch(
                next.result.css,
                /\.p-9\s*\{|\.custom-rule\s*\{/u
            )
            assert.equal(
                count(),
                baseline + 2,
                'the retained compiler stays warm'
            )
            await host.loadState(project.root, project.entry())
            await host.level2()
            const reloaded = count()
            const afterReload = await host.facts(['p-9'], {
                rules: true,
                committedRules: committed,
            })
            assert.deepEqual(afterReload.result.rules, cold.result.rules)
            assert.equal(
                count(),
                reloaded + 1,
                'the next state compiles per call as well'
            )
        } finally {
            await host.dispose()
            project.dispose()
        }
    },
    // architecture §7: a cold host builds the two knowledge levels on each installed edge.
    120_000
)

test.each(['4.0.0', '4.3.5'] as const)(
    'rules retain unlayered utilities without including authored non-utilities on %s',
    async (edge) => {
        const project = FixtureProject.create(edge, {
            'entry.css': [
                '@import "tailwindcss/theme.css";',
                '@import "tailwindcss/utilities.css";',
                '.not-a-utility { color: red; }',
            ].join('\n'),
        })
        const host = hostFor(project)
        try {
            await host.loadState(project.root, project.entry())
            await host.level1(project.root)
            await host.level2()
            const candidates = ['p-4', 'not-a-utility']
            const first = await host.build(candidates)
            const committed = { css: first.result.css, candidates }
            const requested = ['p-4', 'hover:p-9', 'not-a-utility']
            const before = await host.facts(requested, {
                rules: true,
                committedRules: committed,
            })
            assert.match(before.result.rules?.['p-4'] ?? '', /\.p-4\s*\{/u)
            assert.match(
                before.result.rules?.['hover:p-9'] ?? '',
                /@media \(hover: hover\)/u
            )
            assert.equal(before.result.rules?.['not-a-utility'], null)
            const nextCandidates = [...candidates, 'hover:p-9']
            const next = await host.build(nextCandidates)
            const after = await host.facts(requested, {
                rules: true,
                committedRules: {
                    css: next.result.css,
                    candidates: nextCandidates,
                },
            })
            assert.deepEqual(after.result.rules, before.result.rules)
        } finally {
            await host.dispose()
            project.dispose()
        }
    },
    // architecture §7: a cold host builds the two knowledge levels on each installed edge.
    120_000
)
