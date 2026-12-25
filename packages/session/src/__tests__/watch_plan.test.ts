/**
 * Unit tier: a revision's watch plan. Each include glob is a context at its static base, so a host
 * watches `src`, not the project; excludes are rebased onto each base they can be written under; a `@source` entry and
 * its negations are a context at the source's base; a linked package is planned by its index alone.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { watchPlanOf } from '../api/snapshot.ts'
import { InputContext, InputMatcher } from '../project/input_context.ts'
import { ProviderSources } from '../project/provider_sources.ts'
import type { EntryRevision } from '../pipeline/entry_pipeline.ts'

const ROOT = path.resolve('/project')
const at = (...parts: string[]) => path.join(ROOT, ...parts)

function entry(
    sources: readonly string[],
    exclude: readonly string[],
    directives: EntryRevision['sources'] = []
): EntryRevision {
    return {
        spec: { id: 'app', css: at('src/app.css'), sources, exclude },
        inputs: new Set([at('src/app.css')]),
        reads: [],
        sources: directives,
        linked: { packages: [], files: [], tokens: [] },
    } as unknown as EntryRevision
}

describe('watch plan', () => {
    test('include globs are contexts at their static base, with exclusions in the discovery coordinate system', () => {
        const plan = watchPlanOf(ROOT, at('tx.config.ts'), [
            entry(
                ['./src/**/*.ts', 'pages/index.html'],
                ['./src/legacy/**', '**/*.test.ts', 'other/**']
            ),
        ])
        assert.deepEqual(plan.contexts, [
            {
                directory: at('pages'),
                root: ROOT,
                include: ['pages/index.html'],
                exclude: [
                    '**/node_modules/**',
                    '**/.git/**',
                    'src/legacy/**',
                    '**/*.test.ts',
                    'other/**',
                ],
            },
            {
                directory: at('src'),
                root: ROOT,
                include: ['src/**/*.ts'],
                exclude: [
                    '**/node_modules/**',
                    '**/.git/**',
                    'src/legacy/**',
                    '**/*.test.ts',
                    'other/**',
                ],
            },
        ])
        assert.deepEqual(
            plan.files,
            [at('src/app.css'), at('tx.config.ts')].sort()
        )
    })

    test('relative and absolute patterns admit identical future files and prune excluded directories', () => {
        const relative = new InputContext(
            ROOT,
            ['./src/**/*.{ts,html}'],
            ['src/legacy'],
            'entries.app'
        )
        const absolute = new InputContext(
            ROOT,
            [at('src/**/*.{ts,html}')],
            [at('src/legacy')],
            'entries.app'
        )
        assert.deepEqual(relative.contexts(), absolute.contexts())
        const matcher = new InputMatcher({
            files: [],
            contexts: relative.contexts(),
        })
        for (const [file, expected] of [
            ['src/new/a.ts', true],
            ['src/new/a.html', true],
            ['src/legacy/nested/a.ts', false],
            ['src/node_modules/pkg/a.ts', false],
            ['src/.git/a.ts', false],
            ['src/a.json', false],
            ['other/a.ts', false],
        ] as const) {
            assert.equal(relative.selects(at(file)), expected)
            assert.equal(matcher.admits(at(file)), expected)
        }
    })

    test('a @source entry is a context at its base, its negations as excludes', () => {
        const plan = watchPlanOf(ROOT, at('tx.config.ts'), [
            entry([], [], [
                {
                    base: at('extra'),
                    pattern: 'site/**/*.html',
                    negated: false,
                },
                { base: at('extra'), pattern: 'site/drafts/**', negated: true },
            ] as unknown as EntryRevision['sources']),
        ])
        assert.deepEqual(plan.contexts, [
            {
                directory: at('extra/site'),
                root: at('extra'),
                include: ['site/**/*.html'],
                exclude: ['site/drafts/**'],
            },
        ])
    })

    test('provider directories admit future descendants, files and globs keep their scope, and negations cross bases', () => {
        const root = tempProject({
            'templates/existing.html': '',
            'single.html': '',
            'glob/existing.html': '',
        })
        const file = (...parts: string[]) => path.join(root, ...parts)
        const sources = new ProviderSources([
            { base: root, pattern: 'templates', negated: false },
            { base: root, pattern: 'single.html', negated: false },
            { base: root, pattern: 'glob/*.html', negated: false },
            { base: root, pattern: 'future', negated: false },
            { base: file('templates'), pattern: 'excluded', negated: true },
        ])
        const matcher = new InputMatcher({
            files: [],
            contexts: sources.contexts(),
        })
        for (const [name, admitted] of [
            ['templates/new/nested.html', true],
            ['templates/.hidden/.new.html', true],
            ['templates/excluded/.hidden/.new.html', false],
            ['templates/excluded/nested.html', false],
            ['single.html', true],
            ['single-other.html', false],
            ['glob/added.html', true],
            ['glob/added.txt', false],
            ['glob/deeper/added.html', false],
            ['future/deeper/added.html', true],
            ['future-other/deeper/added.html', false],
            ['other.html', false],
        ] as const)
            assert.equal(matcher.admits(file(name)), admitted, name)
    })

    test('repair planning retains valid contexts without admitting invalid configured paths', () => {
        const invalid = entry(
            ['./src/**/*.ts', '../outside/**/*.ts'],
            ['./src/skip', '../outside']
        )
        assert.throws(
            () => watchPlanOf(ROOT, at('tx.config.ts'), [invalid]),
            /TX0004/u
        )
        const plan = watchPlanOf(
            ROOT,
            at('tx.config.ts'),
            [invalid],
            [],
            [invalid.spec],
            'repair'
        )
        const matcher = new InputMatcher(plan)
        assert.equal(matcher.admits(at('tx.config.ts')), true)
        assert.equal(matcher.admits(at('src/new.ts')), true)
        assert.equal(matcher.admits(at('src/skip/new.ts')), false)
        assert.equal(matcher.admits(at('../outside/new.ts')), false)
    })

    test('a linked package is planned by its index alone; its shards and sidecars stay revision inputs', () => {
        const kit = (...parts: string[]) =>
            path.join(ROOT, 'node_modules/@acme/kit/dist/tx', ...parts)
        const files = [
            kit('app.txm'),
            kit('app.sidecars/metadata.json'),
            kit('app.modules/src/card.ts.txm'),
        ]
        const linked = {
            ...entry(['./src/**/*.ts'], []),
            inputs: new Set([at('src/app.css'), at('src/a.ts'), ...files]),
            linked: {
                packages: [
                    {
                        name: '@acme/kit',
                        version: '1.0.0',
                        root: path.join(ROOT, 'node_modules/@acme/kit'),
                        index: kit('app.txm'),
                    },
                ],
                files,
                tokens: [],
            },
        } as unknown as EntryRevision
        const plan = watchPlanOf(ROOT, at('tx.config.ts'), [linked])
        assert.deepEqual(
            plan.files,
            [
                at('src/a.ts'),
                at('src/app.css'),
                kit('app.txm'),
                at('tx.config.ts'),
            ].sort()
        )
    })
})
