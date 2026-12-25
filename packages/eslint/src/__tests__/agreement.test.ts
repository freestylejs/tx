/**
 * Lint ⇔ build (I8 style): for each source, the codes, lines and columns the plugin reports equal the diagnostics the
 * compiler reports for the same file (through the compiler's own test support), restricted to the codes the rules own.
 * A build-only case is one the compiler decides after linking; there the lint reports nothing, never more than the
 * build.
 */
import { describe, expect, test } from 'vitest'
import { RULE_SPECS } from '../plugin.ts'
import { lint } from './support/lint.ts'

// Loaded by path (read-only), so this package's type check stays inside its sources.
const COMPILER_SOURCES = '../../../compiler/src/__tests__/support/sources.ts'

interface CompiledSources {
    readonly program: {
        readonly diagnostics: readonly {
            readonly code: string
            readonly location?: {
                readonly file: string
                readonly line: number
                readonly column: number
            }
        }[]
    }
}

const FACTS = {
    'p-2': { key: 'padding', cells: ['paddingTop', 'paddingBottom'] },
    'p-4': { key: 'padding', cells: ['paddingTop', 'paddingBottom'] },
    'opacity-80': { key: 'opacity', cells: ['opacity'] },
    flex: { key: 'display', cells: ['display'] },
} as const

const OWNED = new Set<string>(
    Object.values(RULE_SPECS).flatMap((spec) => spec.codes)
)
const IMPORT = "import { tx } from '@tailwind-x/core'\n"

/** Sources the frontend decides alone: the lint and the build report the same. */
const SAME: Readonly<Record<string, string>> = {
    'in a function': `${IMPORT}export function f() {\n    const s = tx.style({ padding: 'p-4' })\n    return tx.className(s)\n}\n`,
    'in a block': `${IMPORT}let s\nif (globalThis.wide) {\n    s = tx.style({ padding: 'p-4' })\n}\nexport const out = tx.className(s)\n`,
    'bound with let': `${IMPORT}export let s = tx.style({ padding: 'p-2' })\n`,
    destructured: `${IMPORT}export const { card } = tx.create({ card: { padding: 'p-2' } })\n`,
    'a method read as a value': `${IMPORT}export const style = tx.style\n`,
    'tx stored': `${IMPORT}export const alias = tx\n`,
    'tx passed': `${IMPORT}export const out = String(tx)\n`,
    'tx re-exported': `${IMPORT}export { tx }\n`,
    'a default import':
        "import tx from '@tailwind-x/core'\nexport const out = tx\n",
    'an unknown method': `${IMPORT}export const s = tx.styles({ padding: 'p-2' })\n`,
    'a computed member': `${IMPORT}const name = 'style'\nexport const s = tx[name]({ padding: 'p-2' })\n`,
    'a computed sheet name': `${IMPORT}const name = 'card'\nexport const s = tx.create({ [name]: { padding: 'p-2' } })\n`,
    'supported forms': `${IMPORT}const childSvg = tx.condition('[&>svg]')\nconst part = tx.style({ display: 'flex' })\nconst s = tx.create({ card: { ...part, padding: 'p-4', [childSvg]: { opacity: 'opacity-80' } } })\nexport function f(on) { return tx.className(s.card, on && s.card) }\n`,
}

/**
 * Sources the compiler decides after linking (what a binding holds may come from another module): the build reports
 * the code, the lint nothing.
 */
const BUILD_ONLY: Readonly<
    Record<string, { readonly code: string; readonly text: string }>
> = {
    'a condition passed as a style': {
        code: 'TX1006',
        text: `${IMPORT}const childSvg = tx.condition('[&>svg]')\nconst one = tx.style({ padding: 'p-2' })\nexport const out = tx.className(one, childSvg)\n`,
    },
    'a computed style key that names no condition': {
        code: 'TX1004',
        text: `${IMPORT}const key = 'padding'\nexport const s = tx.style({ [key]: { opacity: 'opacity-80' } })\n`,
    },
}

async function buildDiagnostics(text: string): Promise<string[]> {
    const { compileSources } = (await import(COMPILER_SOURCES)) as {
        compileSources(
            sources: Readonly<Record<string, string>>,
            facts: typeof FACTS
        ): CompiledSources
    }
    return compileSources({ 'a.js': text }, FACTS)
        .program.diagnostics.filter((diagnostic) => OWNED.has(diagnostic.code))
        .map(
            (diagnostic) =>
                `${diagnostic.code} ${diagnostic.location?.line}:${diagnostic.location?.column}`
        )
}

const lintDiagnostics = (text: string): string[] =>
    lint('a.js', text).map(
        (item) => `${item.message.slice(0, 6)} ${item.line}:${item.column}`
    )

describe('lint ⇔ build, the codes the rules own', () => {
    test.each(Object.entries(SAME))('%s', async (_name, text) => {
        const build = await buildDiagnostics(text)
        expect(lintDiagnostics(text).toSorted()).toEqual(build.toSorted())
    })

    test.each(Object.entries(BUILD_ONLY))(
        '%s: build only',
        async (_name, { code, text }) => {
            expect(await buildDiagnostics(text)).toEqual([
                expect.stringMatching(new RegExp(`^${code} `, 'u')),
            ])
            expect(lintDiagnostics(text)).toEqual([])
        }
    )

    test('every rejection above is reported by the build', async () => {
        const rejected = Object.entries(SAME).filter(
            ([name]) => name !== 'supported forms'
        )
        for (const [name, text] of rejected)
            expect(
                (await buildDiagnostics(text)).length,
                `${name}: the build reports it`
            ).toBeGreaterThan(0)
    })
})
