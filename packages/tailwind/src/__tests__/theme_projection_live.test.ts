// Live tier: the compiler's theme projection through the real user-code host, on the oldest and newest
// edges. The theme pass reads Level 1's surface, the state is loaded with the projection's two halves, and Tailwind's
// own output carries what the projection promises: the bridges, the mode rules and their selectors, the
// override marker, the dark variant, build-static breakpoints and containers, a keyframes resource, a native default
// and text companions. Bytes are per edge; selectors and bindings are not.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
    ThemeProjection,
    ThemeSurface,
    TxDiagnostic,
} from '@tailwind-x/model'
import { afterAll, describe, expect, test } from 'vitest'
import type { ChildTailwindHost } from '../host/child_host.ts'
import { FixtureProject, hostFor } from './fixture_project.ts'

const FACADE = `import { tx } from '@tailwind-x/core'\n`
const SOURCES: Readonly<Record<string, string>> = {
    'tokens.ts': `${FACADE}export const tokens = tx.defineTokens({
  color: { canvas: tx.token(), muted: tx.token() },
  text: { hero: tx.token() },
  breakpoint: { tablet: tx.token() },
  container: { card: tx.token() },
  animate: { wiggle: tx.token() },
})
`,
    'theme.ts': `${FACADE}import { tokens } from './tokens.ts'
export const theme = tx.createTheme(tokens, (t) => ({
  color: { canvas: ['#ffffff', '#000000'], muted: t.native.color('zinc-200') },
  text: { hero: { size: '3rem', lineHeight: '1.1' } },
  breakpoint: { tablet: '40rem' },
  container: { card: '30rem' },
  animate: {
    wiggle: tx.css.animation({ value: 'wiggle 1s ease-in-out infinite', keyframes: { '0%, 100%': { transform: 'rotate(-3deg)' }, '50%': { transform: 'rotate(3deg)' } } }),
  },
}))
export const brand = tx.createThemeOverride(theme, { color: { canvas: ['#eeeeee', '#111111'] } })
`,
}

const CANDIDATES = [
    'bg-canvas',
    'bg-canvas/50',
    'dark:bg-canvas',
    'text-muted',
    'text-hero',
    'tablet:flex',
    'max-tablet:flex',
    '@card:flex',
    'animate-wiggle',
]

/**
 * The compiler and the frontend, loaded by source at run time: this one test checks the compiler's text against the
 * real Tailwind, and `@tailwind-x/tailwind` depends on neither (only the shapes it uses are typed here).
 */
interface Compilers {
    readonly analyzeModule: (
        text: string,
        options: { readonly fileName: string }
    ) => unknown
    readonly ThemePass: new (input: {
        readonly entry: string
        readonly modules: ReadonlyMap<string, unknown>
        readonly links: ReadonlyMap<string, ReadonlyMap<string, string | null>>
        readonly surface: ThemeSurface
        readonly scope: string
        readonly root: string
    }) => {
        project(): { projection: ThemeProjection; diagnostics: TxDiagnostic[] }
    }
}

async function compilers(): Promise<Compilers> {
    const packages = path.resolve(import.meta.dirname, '../../..')
    const load = (file: string) =>
        import(pathToFileURL(path.join(packages, file)).href) as Promise<
            Record<string, unknown>
        >
    const [frontend, compiler] = await Promise.all([
        load('frontend/src/index.ts'),
        load('compiler/src/index.ts'),
    ])
    return {
        analyzeModule: frontend.analyzeModule as Compilers['analyzeModule'],
        ThemePass: compiler.ThemePass as Compilers['ThemePass'],
    }
}

function analyses(
    root: string,
    { analyzeModule }: Compilers,
    sources: Readonly<Record<string, string>> = SOURCES
) {
    const modules = new Map<string, unknown>(
        Object.entries(sources).map(([file, text]) => [
            `${root}/src/${file}`,
            analyzeModule(text, { fileName: `${root}/src/${file}` }),
        ])
    )
    const links = new Map(
        [...modules.keys()].map((file) => [
            file,
            new Map(
                [...modules.keys()].map((other) => [
                    `./${other.slice(other.lastIndexOf('/') + 1)}`,
                    other,
                ])
            ),
        ])
    )
    return { modules, links }
}

describe.each(['4.0.0', '4.3.5'] as const)(
    'the compiled theme projection through the host on %s',
    { timeout: 180_000 },
    (edge) => {
        const opened: { host: ChildTailwindHost; project: FixtureProject }[] =
            []

        afterAll(async () => {
            for (const { host, project } of opened) {
                await host.dispose()
                project.dispose()
            }
        })

        test('Tailwind compiles the projection: classes of its own, mode rules, overrides, dark, breakpoints, keyframes', async () => {
            const project = FixtureProject.create(edge, {
                'entry.css': '@import "tailwindcss";\n',
            })
            const host = hostFor(project)
            opened.push({ host, project })

            // The state without a projection gives Level 1's surface; the theme pass reads it.
            await host.loadState(project.root, project.entry())
            const levelOne = (await host.level1(project.root)).result
            const loaded = await compilers()
            const { modules, links } = analyses(project.root, loaded)
            const pass = new loaded.ThemePass({
                entry: 'app',
                modules,
                links,
                surface: levelOne.surface,
                scope: 'app',
                root: project.root,
            }).project()
            expect(pass.diagnostics).toEqual([])
            const { projection } = pass
            expect(
                projection.tokens.map(
                    (token) =>
                        `${token.namespace}-${token.name} ${token.exposure}`
                )
            ).toEqual([
                '--animate-wiggle resource',
                '--breakpoint-tablet build-static',
                '--color-canvas runtime',
                '--color-muted runtime',
                '--container-card build-static',
                '--text-hero runtime',
            ])

            await host.loadState(project.root, {
                ...project.entry(),
                theme: {
                    tailwind: projection.tailwind,
                    values: projection.values,
                },
            })
            await host.level1(project.root)
            const composed = (await host.level2()).result
            const keyOf = (name: string) =>
                composed.summary.classes.find((entry) => entry.name === name)
                    ?.key
            expect(keyOf('bg-canvas')).toBe('backgroundColor')
            expect(keyOf('text-muted')).toBe('color')
            expect(keyOf('text-hero')).toBe('fontSize')
            expect(keyOf('animate-wiggle')).toBe('animation')
            // The composed surface agrees with the projection's exposures (no TX1251, no TX1265).
            const exposure = (namespace: string) =>
                composed.surface.namespaces.find(
                    (item) => item.namespace === namespace
                )?.exposure
            expect(exposure('--color')).toBe('runtime')
            expect(exposure('--text')).toBe('runtime')
            expect(exposure('--breakpoint')).toBe('build-static')
            expect(exposure('--container')).toBe('build-static')
            expect(exposure('--animate')).toBe('resource')

            const css = (await host.build(CANDIDATES)).result.css
            // Bridges: the class reads the backing variable, value-free.
            expect(css).toMatch(
                /\.bg-canvas \{\s*background-color: var\(--tx-app-color-canvas\);/u
            )
            expect(css).toContain(
                'color-mix(in oklab, var(--tx-app-color-canvas) 50%, transparent)'
            )
            expect(css).toContain('color: var(--tx-app-color-muted)')
            expect(css).toContain('font-size: var(--tx-app-text-hero)')
            expect(css).toContain(
                'line-height: var(--tw-leading, var(--tx-app-text-hero-line-height))'
            )
            // Mode rules, verbatim through Tailwind.
            expect(css).toContain(
                ':root, [data-tx-mode="system"] {\n  color-scheme: light dark;\n  --tx-app-color-muted: var(--tx-app--native-color-zinc-200);'
            )
            expect(css).toMatch(
                /@media \(prefers-color-scheme: dark\) \{\s*:root, \[data-tx-mode="system"\] \{\s*--tx-app-color-canvas: #000000;/u
            )
            expect(css).toContain(
                '[data-tx-mode="light"] {\n  color-scheme: light;'
            )
            expect(css).toContain(
                '[data-tx-mode="dark"] {\n  color-scheme: dark;'
            )
            // The private alias carries the installed default independently of the public slot.
            expect(css).toMatch(/--tx-app--native-color-zinc-200: oklch\(/u)
            // The override's marker and its branches.
            expect(css).toMatch(
                /\[data-tx-theme-override="txo_[0-9a-f]{10}"\]/u
            )
            // With an override, each mode rule sets its two inherited toggles; the marker picks each moded value
            // through them, verbatim through Tailwind (the empty value included).
            expect(css).toContain(
                '[data-tx-mode="dark"] {\n  color-scheme: dark;'
            )
            expect(css).toMatch(
                /\[data-tx-mode="dark"\] \{[^}]*--tx-app--light: initial;\n {2}--tx-app--dark: ;\n\}/u
            )
            expect(css).toMatch(
                /\[data-tx-mode="light"\] \{[^}]*--tx-app--light: ;\n {2}--tx-app--dark: initial;\n\}/u
            )
            expect(css).toMatch(
                /\[data-tx-theme-override="txo_[0-9a-f]{10}"\] \{\n {2}--tx-app-color-canvas--light: var\(--tx-app--light\) #eeeeee;\n {2}--tx-app-color-canvas--dark: var\(--tx-app--dark\) #111111;\n {2}--tx-app-color-canvas: var\(--tx-app-color-canvas--dark, var\(--tx-app-color-canvas--light\)\);\n\}/u
            )
            // The dark variant follows the mode, one island level exact.
            expect(css).toContain(
                ':where([data-tx-mode="dark"], [data-tx-mode="dark"] *):not(:where([data-tx-mode="dark"] [data-tx-mode="light"]'
            )
            // Build-static tokens: a breakpoint and a container query Tailwind writes from plain @theme values.
            expect(css).toMatch(/@media \(width >= 40rem\)/u)
            expect(css).toMatch(/@media \(width < 40rem\)/u)
            expect(css).toMatch(/@container \(width >= 30rem\)/u)
            // A resource: the animation names compiler keyframes Tailwind writes.
            const keyframes =
                /--animate-wiggle: (tx-kf-[0-9a-f]{14}) 1s ease-in-out infinite/u.exec(
                    css
                )?.[1]
            expect(keyframes).toBeDefined()
            expect(css).toContain(`@keyframes ${keyframes}`)
            expect(css).toContain('animation: var(--animate-wiggle)')
        })

        test('a breakpoint derived from another is its value in @theme: tablet: is a 48rem media query', async () => {
            const project = FixtureProject.create(edge, {
                'entry.css': '@import "tailwindcss";\n',
            })
            const host = hostFor(project)
            opened.push({ host, project })
            await host.loadState(project.root, project.entry())
            const levelOne = (await host.level1(project.root)).result
            const loaded = await compilers()
            const { modules, links } = analyses(project.root, loaded, {
                'tokens.ts': `${FACADE}export const tokens = tx.defineTokens({
  breakpoint: { md: tx.token({ override: 'tailwind-default' }), tablet: tx.token() },
})
export const theme = tx.createTheme(tokens, (t) => ({ breakpoint: { md: '48rem', tablet: t.breakpoint.md } }))
`,
            })
            const { projection, diagnostics } = new loaded.ThemePass({
                entry: 'app',
                modules,
                links,
                surface: levelOne.surface,
                scope: 'app',
                root: project.root,
            }).project()
            expect(diagnostics).toEqual([])
            await host.loadState(project.root, {
                ...project.entry(),
                theme: {
                    tailwind: projection.tailwind,
                    values: projection.values,
                },
            })
            await host.level1(project.root)
            await host.level2()
            // Only tablet: is built, so the one 48rem media query in the output is its own.
            const css = (await host.build(['tablet:flex'])).result.css
            expect(css).toMatch(/@media \(width >= 48rem\)/u)
            expect(css).toMatch(/\.tablet\\:flex/u)
            expect(css).not.toContain('var(--breakpoint')
        })
    }
)
