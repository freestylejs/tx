/**
 * The theme pass's checks (diagnostics reference TX1251–TX1267): each code at its range in the module that wrote it,
 * with the wording the reference gives, from real sources through the frontend. And what only the composed state can
 * tell (TX1251, TX1265), checked by the entry compiler after the load.
 */
import assert from 'node:assert/strict'
import { TX_DIAGNOSTIC_CATALOG, type TxDiagnostic } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { type FactSpec, SURFACE } from './support/program.ts'
import { type CompileOptions, compileSources } from './support/sources.ts'

const FACADE = `import { tx } from '@tailwind-x/core'\n`

/** Compiles one module `t.ts` holding a contract and its theme; the diagnostics with their source line text. */
function check(
    source: string,
    options: CompileOptions = {},
    facts: Readonly<Record<string, FactSpec>> = {}
) {
    const compiled = compileSources(
        { 't.ts': `${FACADE}${source}` },
        facts,
        options
    )
    const lines = `${FACADE}${source}`.split('\n')
    const all: TxDiagnostic[] = [
        ...compiled.themeDiagnostics,
        ...compiled.program.diagnostics,
    ]
    return {
        codes: compiled.allCodes,
        all,
        /** The source line a diagnostic points at. */
        at: (code: string) => {
            const found = all.find((diagnostic) => diagnostic.code === code)
            assert.ok(found, `${code} not reported: ${JSON.stringify(all)}`)
            return {
                line: lines[found.location!.line - 1]!,
                column: found.location!.column,
                diagnostic: found,
            }
        },
    }
}

const CONTRACT = `export const tokens = tx.defineTokens({ color: { canvas: tx.token(), foreground: tx.token() }, breakpoint: { tablet: tx.token() } })\n`

describe('families against their contract', () => {
    test('TX1252: a missing leaf, at the values object, with the fix', () => {
        const result = check(
            `${CONTRACT}export const theme = tx.createTheme(tokens, { color: { canvas: '#fff' }, breakpoint: { tablet: '40rem' } })\n`
        )
        assert.deepEqual(result.codes, ['TX1252'])
        const { diagnostic, line } = result.at('TX1252')
        assert.match(
            diagnostic.message,
            /Incomplete theme: color\.foreground has no value/u
        )
        assert.equal(
            diagnostic.suggestedResolution,
            'Add color.foreground to the theme, or use tx.createThemeOverride() for a partial theme.'
        )
        assert.match(line, /createTheme/u)
    })

    test('TX1253: an unknown key, at the key, with the nearest name', () => {
        const result = check(
            `${CONTRACT}export const theme = tx.createTheme(tokens, { color: { canvas: '#fff', foreground: '#000', forground: '#111' }, breakpoint: { tablet: '40rem' } })\n`
        )
        assert.deepEqual(result.codes, ['TX1253'])
        const { diagnostic } = result.at('TX1253')
        assert.equal(
            diagnostic.suggestedResolution,
            'Did you mean color.foreground?'
        )
        assert.match(
            diagnostic.message,
            /color\.forground is not a token of t\.ts#tokens/u
        )
    })

    test('TX1254: a [light, dark] pair on a build-static token, and a build-static token reading a moded one', () => {
        const pair = check(
            `${CONTRACT}export const theme = tx.createTheme(tokens, { color: { canvas: '#fff', foreground: '#000' }, breakpoint: { tablet: ['40rem', '42rem'] } })\n`
        )
        assert.deepEqual(pair.codes, ['TX1254'])
        assert.match(
            pair.at('TX1254').diagnostic.message,
            /build-static token \(--breakpoint\)/u
        )
        const derived = check(
            `export const tokens = tx.defineTokens({ spacing: { gutter: tx.token() }, container: { card: tx.token() } })
export const theme = tx.createTheme(tokens, (t) => ({ spacing: { gutter: ['1rem', '2rem'] }, container: { card: t.spacing.gutter } }))
`
        )
        assert.deepEqual(derived.codes, ['TX1254'])
    })

    test('TX1254: a build-static token reading a runtime token, moded or not', () => {
        const result = check(
            `export const tokens = tx.defineTokens({ spacing: { gutter: tx.token() }, container: { card: tx.token() } })
export const theme = tx.createTheme(tokens, (t) => ({ spacing: { gutter: '1rem' }, container: { card: tx.css.cssValue\`calc(\${t.spacing.gutter} * 30)\` } }))
`
        )
        assert.deepEqual(result.codes, ['TX1254'])
        assert.match(
            result.at('TX1254').diagnostic.message,
            /container\.card is a build-static token: it cannot read --spacing-gutter, a runtime token/u
        )
    })

    test('TX1705: an override of a non-root family', () => {
        const result = check(
            `${CONTRACT}export const accents = tx.defineTokens({ color: { accent: tx.token() } })
export const theme = tx.createTheme(tokens, { color: { canvas: '#fff', foreground: '#000' }, breakpoint: { tablet: '40rem' } })
export const extra = tx.createTheme(accents, { color: { accent: '#f00' } }, { root: false })
export const loud = tx.createThemeOverride(extra, { color: { accent: '#ff0' } })
export const quiet = tx.createThemeOverride(theme, { color: { canvas: '#eee' } })
`
        )
        assert.deepEqual(result.codes, ['TX1705'])
        assert.match(result.at('TX1705').line, /loud/u)
        assert.match(
            result.at('TX1705').diagnostic.message,
            /overrides the entry's root Theme Family; extra is created with \{ root: false \}/u
        )
        // The reference names this cause, not only the cross-entry one.
        const reference = TX_DIAGNOSTIC_CATALOG.TX1705
        assert.match(reference.summary, /created with \{ root: false \}/u)
        assert.ok(
            reference.causes.some((cause) =>
                cause.includes('of the same entry created with { root: false }')
            )
        )
    })

    test("TX1255 is the frontend's, once; the leaf counts as given (no TX1252)", () => {
        const result = check(
            `${CONTRACT}export const theme = tx.createTheme(tokens, { color: { canvas: ['#fff'], foreground: '#000' }, breakpoint: { tablet: '40rem' } })\n`
        )
        assert.deepEqual(result.codes, ['TX1255'])
    })

    test('TX1258: a cycle in one effective mode; a light-only edge against a dark-only reverse edge is no cycle', () => {
        const cycle = check(
            `export const tokens = tx.defineTokens({ color: { surface: tx.token(), panel: tx.token() } })
export const theme = tx.createTheme(tokens, (t) => ({ color: { surface: t.color.panel, panel: ['#fff', t.color.surface] } }))
`
        )
        assert.deepEqual(cycle.codes, ['TX1258'])
        assert.match(
            cycle.at('TX1258').diagnostic.message,
            /dark mode: --color-panel -> --color-surface -> --color-panel|dark mode: --color-surface -> --color-panel -> --color-surface/u
        )
        const crossed = check(
            `export const tokens = tx.defineTokens({ color: { surface: tx.token(), panel: tx.token() } })
export const theme = tx.createTheme(tokens, (t) => ({ color: { surface: [t.color.panel, '#000'], panel: ['#fff', t.color.surface] } }))
`
        )
        assert.deepEqual(crossed.codes, [])
    })

    test('TX1259: a builder path the contract lacks, and a family whose contract is no Token Contract', () => {
        const missing = check(
            `${CONTRACT}export const theme = tx.createTheme(tokens, (t) => ({ color: { canvas: t.color.nope, foreground: '#000' }, breakpoint: { tablet: '40rem' } }))\n`
        )
        assert.deepEqual(missing.codes, ['TX1259'])
        const notContract = check(
            `const other = tx.style({})\nexport const theme = tx.createTheme(other, { color: { canvas: '#fff' } })\n`
        )
        assert.deepEqual(notContract.codes, ['TX1259'])
        assert.match(notContract.at('TX1259').line, /createTheme\(other/u)
    })

    test('TX1260: no root family, two roots, and a second complete family of one contract', () => {
        const values = `{ color: { canvas: '#fff', foreground: '#000' }, breakpoint: { tablet: '40rem' } }`
        assert.deepEqual(
            check(
                `${CONTRACT}export const theme = tx.createTheme(tokens, ${values}, { root: false })\n`
            ).codes,
            ['TX1260']
        )
        const two = check(
            `${CONTRACT}export const first = tx.createTheme(tokens, ${values})\nexport const second = tx.createTheme(tokens, ${values})\n`
        )
        // A second root of the same contract is one mistake at one place: one TX1260.
        assert.deepEqual(two.codes, ['TX1260'])
        assert.match(two.at('TX1260').line, /second/u)
        const nonRoot = check(
            `${CONTRACT}export const accents = tx.defineTokens({ color: { accent: tx.token() } })
export const first = tx.createTheme(tokens, ${values})
export const second = tx.createTheme(accents, { color: { accent: '#f00' } }, { root: false })
`
        )
        assert.deepEqual(nonRoot.codes, [])
    })

    test('TX1261: a value of the wrong kind, a bezier x out of range, an unknown defaultMode, an override of a build-static token', () => {
        const color = check(
            `${CONTRACT}export const theme = tx.createTheme(tokens, { color: { canvas: '12px;', foreground: '#000' }, breakpoint: { tablet: '40rem' } })\n`
        )
        assert.deepEqual(color.codes, ['TX1261'])
        assert.match(
            color.at('TX1261').diagnostic.message,
            /declaration delimiter/u
        )
        const ease = check(
            `export const tokens = tx.defineTokens({ ease: { snappy: tx.token() } })
export const theme = tx.createTheme(tokens, { ease: { snappy: tx.css.cubicBezier(1.4, 0, 0.2, 1) } })
`
        )
        assert.deepEqual(ease.codes, ['TX1261'])
        assert.match(
            ease.at('TX1261').diagnostic.message,
            /x coordinates are between 0 and 1/u
        )
        const weight = check(
            `export const tokens = tx.defineTokens({ fontWeight: { heavy: tx.token() } })
export const theme = tx.createTheme(tokens, { fontWeight: { heavy: 1200 } })
`
        )
        assert.deepEqual(weight.codes, ['TX1261'])
        const mode = check(
            `${CONTRACT}export const theme = tx.createTheme(tokens, { color: { canvas: '#fff', foreground: '#000' }, breakpoint: { tablet: '40rem' } }, { defaultMode: 'dim' })\n`
        )
        assert.deepEqual(mode.codes, ['TX1261'])
        assert.match(mode.at('TX1261').line, /dim/u)
        const override = check(
            `${CONTRACT}export const theme = tx.createTheme(tokens, { color: { canvas: '#fff', foreground: '#000' }, breakpoint: { tablet: '40rem' } })
export const wide = tx.createThemeOverride(theme, { breakpoint: { tablet: '48rem' } })
`
        )
        assert.deepEqual(override.codes, ['TX1261'])
        assert.match(
            override.at('TX1261').diagnostic.message,
            /an override sets runtime tokens only/u
        )
    })

    test('TX1262: an animation token given a plain string, and a bad keyframe selector', () => {
        const plain = check(
            `export const tokens = tx.defineTokens({ animate: { fadeIn: tx.token() } })
export const theme = tx.createTheme(tokens, { animate: { fadeIn: 'fade-in 200ms ease-out' } })
`
        )
        assert.deepEqual(plain.codes, ['TX1262'])
        const selector = check(
            `export const tokens = tx.defineTokens({ animate: { fadeIn: tx.token() } })
export const theme = tx.createTheme(tokens, { animate: { fadeIn: tx.css.animation({ value: 'fade-in 200ms', keyframes: { start: { opacity: '0' } } }) } })
`
        )
        assert.deepEqual(selector.codes, ['TX1262'])
        assert.match(
            selector.at('TX1262').diagnostic.message,
            /"start" is not a keyframe selector/u
        )
    })

    test('TX1266 and TX1267: an unknown native name, and a native read of a build-static namespace', () => {
        const unknown = check(
            `export const tokens = tx.defineTokens({ color: { danger: tx.token() } })
export const theme = tx.createTheme(tokens, (t) => ({ color: { danger: t.native.color('color-red-500') } }))
`
        )
        assert.deepEqual(unknown.codes, ['TX1266'])
        assert.match(
            unknown.at('TX1266').diagnostic.message,
            /--color-color-red-500 is not a default/u
        )
        const excluded = check(
            `export const tokens = tx.defineTokens({ spacing: { gutter: tx.token() } })
export const theme = tx.createTheme(tokens, (t) => ({ spacing: { gutter: t.native.breakpoint('md') } }))
`
        )
        assert.deepEqual(excluded.codes, ['TX1267'])
    })

    test('TX1266: a default of a longer namespace is not a name of the shorter one, as the types offer it', () => {
        const surface = {
            ...SURFACE,
            namespaces: [
                ...SURFACE.namespaces,
                {
                    namespace: '--text-shadow',
                    exposure: 'runtime' as const,
                    keys: ['textShadow'],
                },
            ],
            defaults: [
                ...SURFACE.defaults,
                '--text-shadow-xs',
                '--font-sans',
                '--font-weight-bold',
            ],
            defaultValues: {
                ...SURFACE.defaultValues,
                '--text-shadow-xs': '0 1px 1px black',
                '--font-sans': 'sans-serif',
                '--font-weight-bold': '700',
            },
        }
        const forms = [
            [
                'text: { hero: tx.token() }',
                "text: { hero: t.native.text('shadow-xs') }",
                '--text-shadow-xs',
                '--text-shadow',
            ],
            [
                'font: { body: tx.token() }',
                "font: { body: t.native.font('weight-bold') }",
                '--font-weight-bold',
                '--font-weight',
            ],
        ] as const
        for (const [contract, values, variable, owner] of forms) {
            const result = check(
                `export const tokens = tx.defineTokens({ ${contract} })
export const theme = tx.createTheme(tokens, (t) => ({ ${values} }))
`,
                { surface }
            )
            assert.deepEqual(result.codes, ['TX1266'], variable)
            const at = result.at('TX1266')
            // At the name argument.
            const name = /native\.\w+\('([^']+)'\)/u.exec(values)![1]!
            assert.match(
                at.line.slice(at.column - 1),
                new RegExp(`^'?${name}'?\\)`, 'u')
            )
            assert.match(
                at.diagnostic.message,
                new RegExp(
                    `^${variable} is not a default of your Tailwind theme under --(text|font): it is a ${owner} default: `,
                    'u'
                )
            )
            assert.deepEqual(at.diagnostic.details, { variable })
        }
        // The owner's own names and the shorter namespace's own names still resolve.
        const fine = check(
            `export const tokens = tx.defineTokens({ text: { hero: tx.token() }, font: { body: tx.token() }, textShadow: { soft: tx.token() } })
export const theme = tx.createTheme(tokens, (t) => ({ text: { hero: t.native.text('xs') }, font: { body: t.native.font('sans') }, textShadow: { soft: t.native.textShadow('xs') } }))
`,
            { surface }
        )
        assert.deepEqual(fine.codes, [])
    })
})

describe('contract shapes', () => {
    test('TX1256: two keys normalizing to one variable; DEFAULT first; two contracts sharing a name', () => {
        const collision = check(
            `export const tokens = tx.defineTokens({ spacing: { controlX: tx.token(), 'control-x': tx.token() } })
export const theme = tx.createTheme(tokens, { spacing: { controlX: '1rem', 'control-x': '1rem' } })
`
        )
        assert.ok(
            collision.codes.includes('TX1256'),
            JSON.stringify(collision.all)
        )
        assert.match(collision.at('TX1256').line, /control-x/u)
        const first = check(
            `export const tokens = tx.defineTokens({ color: { DEFAULT: tx.token() } })\n`
        )
        assert.ok(first.codes.includes('TX1256'))
        const shared = check(
            `export const a = tx.defineTokens({ color: { brand: tx.token() } })
export const b = tx.defineTokens({ color: { brand: tx.token() } })
export const theme = tx.createTheme(a, { color: { brand: '#f00' } })
export const other = tx.createTheme(b, { color: { brand: '#0f0' } }, { root: false })
`
        )
        assert.deepEqual(shared.codes, ['TX1256'])
    })

    test('TX1264: a token replacing a Tailwind default without override; with it, none', () => {
        const values = `, { color: { red: { 500: '#f00' } } })\n`
        const silent = check(
            `export const tokens = tx.defineTokens({ color: { red: { 500: tx.token() } } })\nexport const theme = tx.createTheme(tokens${values}`
        )
        assert.deepEqual(silent.codes, ['TX1264'])
        assert.match(
            silent.at('TX1264').diagnostic.message,
            /replaces Tailwind's default --color-red-500/u
        )
        const declared = check(
            `export const tokens = tx.defineTokens({ color: { red: { 500: tx.token({ override: 'tailwind-default' }) } } })\nexport const theme = tx.createTheme(tokens${values}`
        )
        assert.deepEqual(declared.codes, [])
    })

    test("TX1256: a variable whose CSS name is a runtime token's backing variable", () => {
        const result = check(
            `export const tokens = tx.defineTokens({ color: { canvas: tx.token() } })
export const theme = tx.createTheme(tokens, { color: { canvas: '#fff' } })
export const v = tx.css.variable('width', { name: 'color-canvas' })
`,
            {},
            { 'w-(*)': { key: 'width', cells: ['width'] } }
        )
        assert.deepEqual(result.codes, ['TX1256'])
        assert.match(
            result.at('TX1256').diagnostic.message,
            /--tx-app-color-canvas is also the backing variable/u
        )
    })
})

describe('post-load checks against the composed state', () => {
    const source = `export const tokens = tx.defineTokens({ textShadow: { glow: tx.token() }, spacing: { gutter: tx.token() } })
export const theme = tx.createTheme(tokens, { textShadow: { glow: '0 0 2px #fff' }, spacing: { gutter: '1rem' } })
`

    test('a group the Level 1 surface lacks is projected as runtime before the load', () => {
        const result = check(source)
        assert.ok(
            result.at !== undefined &&
                compileSources(
                    { 't.ts': `${FACADE}${source}` },
                    {}
                ).theme.tailwind.includes(
                    '--text-shadow-glow: var(--tx-app-text-shadow-glow);'
                )
        )
    })

    test('TX1251: no root or variant of the composed state reads the namespace', () => {
        const result = check(source)
        assert.deepEqual(result.codes, ['TX1251'])
        assert.match(result.at('TX1251').line, /textShadow/u)
        const known = check(source, {
            composed: {
                ...SURFACE,
                namespaces: [
                    ...SURFACE.namespaces,
                    {
                        namespace: '--text-shadow',
                        exposure: 'runtime',
                        keys: ['textShadow'],
                    },
                ],
            },
        })
        assert.deepEqual(known.codes, [])
    })

    test('TX1265: a namespace projected as runtime that a variant of the composed state resolves in', () => {
        const result = check(source, {
            composed: {
                ...SURFACE,
                namespaces: [
                    ...SURFACE.namespaces.filter(
                        (item) => item.namespace !== '--spacing'
                    ),
                    {
                        namespace: '--spacing',
                        exposure: 'build-static',
                        keys: ['padding'],
                    },
                    {
                        namespace: '--text-shadow',
                        exposure: 'runtime',
                        keys: ['textShadow'],
                    },
                ],
            },
        })
        assert.deepEqual(result.codes, ['TX1265'])
        assert.match(result.at('TX1265').line, /spacing/u)
    })
})
