/**
 * A contract value is TX's own style expression (styling guide "Raw classes"), on both edges: Tailwind's scan reads a
 * module with every style expression the compile owns blanked, `contract.style({...})` calls whose receiver is a Style
 * Contract among them, imported or local. So a class a contract value writes under a variant gives no bare rule in the
 * CSS, `tx explain` finds no raw origin for it, and `tx package` ships it only with its variant. A `.style({...})` call
 * whose receiver is no contract is not TX's: its text is scanned like any other code.
 */
import assert from 'node:assert/strict'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const FILES = {
    'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/app.css': '@import "tailwindcss";\n',
    'src/contract.ts': `import { tx } from '@tailwind-x/core'

export const fieldXstyle = tx.defineStyleContract('Scan.field', { keys: ['opacity', 'color'] })
`,
    // No facade import: the receiver is a contract only through the link to contract.ts.
    'src/values.ts': `import { fieldXstyle } from './contract.ts'

export const faded = fieldXstyle.style({ $hover: { opacity: 'opacity-90' }, $md: { color: 'text-blue-600' } })
`,
    'src/local.ts': `import { tx } from '@tailwind-x/core'

const quiet = tx.defineStyleContract('Scan.local', { keys: ['opacity'] })
export const dimmed = quiet.style({ $focus: { opacity: 'opacity-70' } })
`,
    'src/other.ts': `import { tx } from '@tailwind-x/core'

const notContract = { style: (value: { readonly className: string }) => value }
export const raw = notContract.style({ className: 'underline' })
export const pad = tx.style({ padding: 'p-2' })
`,
}

/** Whether the CSS has a rule whose selector is exactly `.name`, the bare class with no variant. */
const bareRule = (css: string, name: string): boolean =>
    new RegExp(`(?:^|\\n)\\s*\\.${name}\\s*\\{`, 'u').test(css)

for (const edge of EDGES)
    describe(`a contract value is TX's own style expression, on Tailwind ${edge}`, () => {
        test('the scan reads it blanked: no bare rule, no raw origin, no raw class in the package', async () => {
            const root = edgeProject(edge, FILES)
            const session = await Session.start({ root, store: 'bypass' })
            try {
                const revision = await session.build()
                assert.deepEqual(revision.diagnostics, [])
                await session.commit(revision)
                const css = session.css()
                for (const compiled of [
                    'hover\\\\:opacity-90',
                    'md\\\\:text-blue-600',
                    'focus\\\\:opacity-70',
                ])
                    assert.match(css, new RegExp(`\\.${compiled}`, 'u'))
                for (const name of [
                    'opacity-90',
                    'text-blue-600',
                    'opacity-70',
                ])
                    assert.equal(
                        bareRule(css, name),
                        false,
                        `a bare .${name} rule`
                    )
                // Not over-blanked: a call that is not TX's is scanned.
                assert.equal(bareRule(css, 'underline'), true)

                const explained = await session.explain([
                    'opacity-90',
                    'opacity-70',
                    'underline',
                ])
                const rawOrigins = (candidate: string) =>
                    explained
                        .filter((entry) => entry.candidate === candidate)
                        .flatMap((entry) => entry.origins)
                        .filter((origin) => origin.reason === 'raw-class')
                        .map((origin) => origin.file)
                assert.deepEqual(rawOrigins('opacity-90'), [])
                assert.deepEqual(rawOrigins('opacity-70'), [])
                assert.deepEqual(rawOrigins('underline'), ['src/other.ts'])

                const [entryId] = [...revision.entries.keys()]
                const source = await session.packageSource(entryId!, {
                    name: '@acme/scan',
                    version: '1.0.0',
                })
                const candidates = (moduleId: string) =>
                    source.modules.find(
                        (module) => module.moduleId === moduleId
                    )?.candidates
                assert.deepEqual(candidates('src/values.ts'), [
                    'hover:opacity-90',
                    'md:text-blue-600',
                ])
                assert.deepEqual(candidates('src/local.ts'), [
                    'focus:opacity-70',
                ])
                assert.deepEqual(candidates('src/other.ts'), [
                    'p-2',
                    'underline',
                ])
            } finally {
                await session.dispose()
            }
        }, 180_000)
    })
