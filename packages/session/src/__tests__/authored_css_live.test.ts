/**
 * Live tier on both edges: a committed entry's authored companion as `tx package` reads it
 * (`PackageSource.authoredCss(foundation)`, library reference F). What the library wrote stays, in the entry and in a
 * stylesheet it imports: its rules, `@keyframes`, `@layer base` and `components` blocks, and the reads of its own theme
 * variables. Tailwind's output does not: preflight, the theme variables, utilities, the app's `@source inline()`
 * classes, an `@utility` nothing uses, and the projection's values. A read of a TX token variable is reported, for
 * TX1601. The session builds as before afterwards.
 */
import assert from 'node:assert/strict'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

const CONFIG = `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`

/** `@source inline()` is Tailwind 4.1's: the app's classes, left out of what the library authored. */
const stylesOn = (edge: Edge) => `@import "tailwindcss";
@import "./motion.css";
${edge === '4.0.0' ? '' : '@source inline("underline");\n'}@theme {
    --color-acme-ink: #123456;
}
@keyframes acme-spin {
    to { transform: rotate(1turn); }
}
@layer base {
    h1 { font-weight: 700; }
}
@layer components {
    .acme-card { padding: 1rem; }
}
.acme-shell { color: var(--color-acme-ink); }
@utility acme-tight { letter-spacing: -0.01em; }
`

const MOTION = `@theme { --ease-acme: cubic-bezier(0.2, 0, 0, 1); }
@keyframes acme-fade { to { opacity: 0; } }
.acme-fading { animation: acme-fade 1s var(--ease-acme); }
`

const BUTTON = `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: 'p-4', color: 'text-red-500' } })
export const buttonClass = tx.className(styles.base)
`

const TOKENS = `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({ color: { surface: tx.token() } })
`

const THEME = `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

export const appTheme = tx.createTheme(tokens, { color: { surface: ['#fafafa', '#0b0b0b'] } })
`

const PANEL = `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

const surface = tx.style({ backgroundColor: tokens.color.surface })
export const panel = tx.className(surface)
`

const squash = (css: string) => css.replace(/\s+/gu, ' ')

/** Builds and commits `files`, then reads the entry's package source. */
async function sourceOf(edge: Edge, files: Record<string, string>) {
    const root = edgeProject(edge, files)
    const session = await Session.start({ root, css: 'served' })
    const revision = await session.build()
    assert.deepEqual(revision.diagnostics, [])
    await session.commit(revision)
    const [entryId] = [...revision.entries.keys()]
    const source = await session.packageSource(entryId!, {
        name: '@acme/ui',
        version: '1.0.0',
    })
    return { session, source }
}

for (const edge of ['4.0.0', '4.3.5'] as const satisfies readonly Edge[])
    describe(`authored CSS on Tailwind ${edge}`, { timeout: 240_000 }, () => {
        test("what the library wrote, none of Tailwind's output", async () => {
            const { session, source } = await sourceOf(edge, {
                'tx.config.ts': CONFIG,
                'src/styles.css': stylesOn(edge),
                'src/motion.css': MOTION,
                'src/button.ts': BUTTON,
            })
            try {
                const companion = await source.authoredCss(await source.css([]))
                assert.deepEqual(companion.tokenReads, [])
                const authored = squash(companion.css)
                for (const kept of [
                    '@keyframes acme-spin',
                    'h1 { font-weight: 700',
                    '.acme-card { padding: 1rem',
                    '.acme-shell { color: var(--color-acme-ink',
                    '@keyframes acme-fade',
                    '.acme-fading { animation: acme-fade 1s var(--ease-acme',
                ])
                    assert.ok(authored.includes(kept), `${kept} in ${authored}`)
                for (const dropped of [
                    'box-sizing',
                    '--color-acme-ink:',
                    '--ease-acme:',
                    '--color-red-500',
                    '.underline',
                    '.p-4',
                    '.text-red-500',
                    'acme-tight',
                    '@keyframes spin',
                ])
                    assert.ok(
                        !authored.includes(dropped),
                        `${dropped} not in ${authored}`
                    )
                // The retained compiler is untouched: the next build is the committed one.
                const again = await session.build()
                assert.deepEqual(again.diagnostics, [])
                const [entry] = [...again.entries.values()]
                assert.ok(entry!.css.includes('.text-red-500'))
                if (edge !== '4.0.0')
                    assert.ok(entry!.css.includes('.underline'))
            } finally {
                await session.dispose()
            }
        })

        test('an entry with a projection: its token read reported for TX1601, its values never authored', async () => {
            const { session, source } = await sourceOf(edge, {
                'tx.config.ts': CONFIG,
                'src/styles.css':
                    '@import "tailwindcss";\n.acme-panel { background: var(--color-surface); }\n',
                'src/tokens.ts': TOKENS,
                'src/theme.ts': THEME,
                'src/panel.ts': PANEL,
            })
            try {
                const companion = await source.authoredCss(await source.css([]))
                assert.deepEqual(companion.tokenReads, ['--color-surface'])
                const authored = squash(companion.css)
                assert.ok(
                    authored.includes(
                        '.acme-panel { background: var(--color-surface)'
                    ),
                    authored
                )
                for (const dropped of [
                    '#fafafa',
                    '#0b0b0b',
                    '--color-surface:',
                ])
                    assert.ok(
                        !authored.includes(dropped),
                        `${dropped} not in ${authored}`
                    )
            } finally {
                await session.dispose()
            }
        })
    })
