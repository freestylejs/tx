import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
    type Edge,
    edgePackage,
    linkPackage,
    writeProjectFiles,
} from '@tailwind-x/testkit'
import { afterAll, beforeAll, describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

// `rules` slices the printed sheet as-is, so a root-level utility
// beside authored utilities-layer CSS keeps exactly its own printed node and no layer flag decides it.
describe.each(['4.0.0', '4.3.5'] as const)(
    'mixed layer candidate rules on Tailwind %s',
    (edge: Edge) => {
        let root: string | undefined
        let session: ReturnType<typeof createDevelopmentBuildSession>
        // architecture §7: a cold session start derives the entry’s committed knowledge; the live session tests give it 180 s.
        beforeAll(async () => {
            root = realpathSync(
                mkdtempSync(path.join(tmpdir(), 'tx-mixed-layer-'))
            )
            writeProjectFiles(root, {
                'tx.config.ts':
                    "export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n",
                'app.css': [
                    '@import "tailwindcss/theme.css";',
                    '@import "tailwindcss/utilities.css";',
                    '@layer utilities { .custom-layered { color: red; } }',
                ].join('\n'),
                'app.ts': 'export const classes = "p-4"\n',
            })
            for (const name of ['tailwindcss', '@tailwindcss/oxide'])
                linkPackage(root, name, edgePackage(edge, name))
            session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: { kind: 'file', file: 'tx.config.ts' },
            })
            await session.start()
        }, 180_000)
        afterAll(async () => {
            try {
                await session?.dispose()
            } finally {
                if (root !== undefined)
                    rmSync(root, { recursive: true, force: true })
            }
        })
        test('slices a used root-level utility beside authored utilities-layer CSS', async () => {
            const initial = session.current()
            const committedCss = session.css('app')
            const committedRule = committedCss.match(/\.p-4\s*\{[^}]*\}/u)?.[0]
            assert.ok(committedRule)
            assert.match(committedCss, /@layer utilities/u)
            assert.match(
                committedRule,
                /padding:\s*calc\(var\(--spacing\)\s*\*\s*4\)/u
            )

            const answer = await session.candidates('app', {
                kinds: ['rules'],
                candidates: ['p-4'],
            })
            const result = answer.results.rules[0]
            assert.ok(result)
            assert.equal(result.candidate, 'p-4')
            assert.match(result.css, /\.p-4\s*\{/u)
            assert.match(
                result.css,
                /padding:\s*calc\(var\(--spacing\)\s*\*\s*4\)/u
            )
            assert.doesNotMatch(result.css, /custom-layered|@layer utilities/u)
            assert.equal(result.css.trim(), committedRule.trim())
            assert.equal(answer.revision, initial.revision)
            assert.equal(session.current().revision, initial.revision)
            assert.equal(session.css('app'), committedCss)
        })
    }
)
