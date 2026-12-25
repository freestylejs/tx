import assert from 'node:assert/strict'
import { edgeProject } from '@tailwind-x/testkit'
import { test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

// A used candidate's `rules` are its nodes of the committed sheet, as printed.
// "Used" is what the committed build was given, `@source inline()` included, not only the scanned classes.
// Tailwind 4.0.0 has no `@source inline()`, so this case exists on 4.3.5 only (session reference F).
const OVERLAPPING = [
    '@tailwind utilities;',
    '@custom-variant alpha (&.beta\\:flex);',
    '@custom-variant beta (.alpha\\:block&);',
    '@source inline("alpha:block");',
].join('\n')

// architecture §7: a cold session start derives the entry’s committed knowledge before candidate queries.
test(
    'an inline-sourced candidate is answered from the committed sheet on Tailwind 4.3.5',
    { timeout: 180_000 },
    async () => {
        const root = edgeProject('4.3.5', {
            'tx.config.ts':
                "export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n",
            'app.css': OVERLAPPING,
            'app.ts': 'export const classes = "beta:flex"\n',
        })
        const session = createDevelopmentBuildSession({
            rootDirectory: root,
            config: { kind: 'file', file: 'tx.config.ts' },
        })
        try {
            await session.start()
            const committed = session.css('app')
            assert.match(committed, /display:\s*block;\s*display:\s*flex;/u)
            const answer = await session.candidates('app', {
                kinds: ['rules'],
                candidates: ['alpha:block', 'beta:flex'],
            })
            const inline = answer.results.rules[0]?.css ?? ''
            const scanned = answer.results.rules[1]?.css ?? ''
            assert.match(scanned, /display:\s*block;\s*display:\s*flex;/u)
            assert.equal(inline, scanned)
            assert.equal(session.css('app'), committed)
        } finally {
            await session.dispose()
        }
    }
)
