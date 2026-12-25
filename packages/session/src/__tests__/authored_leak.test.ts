import assert from 'node:assert/strict'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const CANDIDATES = ['p-4', 'hover:p-9', 'bg-red-500/50', '!p-4'] as const

const CSS = [
    '@import "tailwindcss/theme.css";',
    '@import "tailwindcss/utilities.css";',
    '',
    '/* Authored root rules repeat a Tailwind declaration and add their own declaration. */',
    '.p-4 { padding: calc(var(--spacing) * 4); color: red; }',
    '@media (hover: hover) {',
    '  .hover\\:p-9:hover { padding: 2.25rem; color: red; }',
    '}',
    '@supports (color: color-mix(in lab, red, red)) {',
    '  .bg-red-500\\/50 {',
    '    background-color: color-mix(in oklab, var(--color-red-500) 50%, transparent);',
    '    color: red;',
    '  }',
    '}',
    '.\\!p-4 { padding: calc(var(--spacing) * 4) !important; color: red; }',
    '',
    '@layer utilities {',
    '  .p-4 { padding: calc(var(--spacing) * 4); border-color: blue; }',
    '  .hover\\:p-9:hover { padding: 2.25rem; border-color: blue; }',
    '  .bg-red-500\\/50 {',
    '    background-color: color-mix(in oklab, var(--color-red-500) 50%, transparent);',
    '    border-color: blue;',
    '  }',
    '  .\\!p-4 { padding: calc(var(--spacing) * 4) !important; border-color: blue; }',
    '}',
].join('\n')

// Authored rules with the same selector
// are part of the printed slice, including their layer and variant wrappers.
test.each(['4.0.0', '4.3.5'] as const)(
    'candidate rules retain authored declarations and variant rules on Tailwind %s',
    async (edge: Edge) => {
        const root = edgeProject(edge, {
            'tx.config.ts':
                "export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n",
            'app.css': CSS,
            'app.ts':
                'export const classes = ' +
                JSON.stringify(CANDIDATES.join(' ')) +
                '\n',
        })
        const session = createDevelopmentBuildSession({
            rootDirectory: root,
            config: { kind: 'file', file: 'tx.config.ts' },
        })
        try {
            await session.start()
            const revision = session.current().revision
            const committedCss = session.css('app')
            assert.match(committedCss, /color:\s*red/u)
            assert.match(committedCss, /border-color:\s*blue/u)
            const answer = await session.candidates('app', {
                kinds: ['rules'],
                candidates: CANDIDATES,
            })
            assert.equal(answer.revision, revision)
            assert.equal(session.current().revision, revision)
            assert.equal(session.css('app'), committedCss)

            const results = new Map(
                CANDIDATES.map((candidate, index) => [
                    candidate,
                    answer.results.rules[index],
                ])
            )
            const violations: string[] = []
            for (const candidate of CANDIDATES) {
                const result = results.get(candidate)
                if (!result) {
                    violations.push(candidate + ': null result')
                    continue
                }
                if (!/color:\s*red/u.test(result.css))
                    violations.push(
                        candidate + ': authored root declaration missing'
                    )
                if (!/border-color:\s*blue/u.test(result.css))
                    violations.push(
                        candidate + ': authored layered declaration missing'
                    )
                if (!/@layer utilities/u.test(result.css))
                    violations.push(
                        candidate + ': authored layer wrapper missing'
                    )
            }

            const hover = results.get('hover:p-9')
            if (!hover || !/@media \(hover: hover\)/u.test(hover.css))
                violations.push('hover:p-9: missing hover media wrapper')

            const color = results.get('bg-red-500/50')
            if (!color || !/color-mix\(in oklab/u.test(color.css))
                violations.push('bg-red-500/50: missing Oklab rule')
            if (
                edge === '4.3.5' &&
                (!color || !/color-mix\(in srgb/u.test(color.css))
            )
                violations.push('bg-red-500/50: missing 4.3.5 sRGB fallback')
            if (edge === '4.3.5' && (!color || !/@supports/u.test(color.css)))
                violations.push(
                    'bg-red-500/50: missing 4.3.5 supports refinement'
                )

            const important = results.get('!p-4')
            if (!important || !/!important/u.test(important.css))
                violations.push('!p-4: missing important declaration')

            assert.deepEqual(violations, [])
        } finally {
            await session.dispose()
        }
    },
    120_000
)
