/**
 * Live tier: the configuration policies admission enforces, through the real session and children on the Tailwind
 * edges (configuration reference `strict`, `dynamicValues`; diagnostics TX1208, TX1305).
 * `strict.disableArbitraryLiteral` refuses a class string whose value, property or modifier the installed Tailwind
 * parses in brackets, at the value, and `tx.css.raw()` stays the escape; `dynamicValues.mode: "forbid"` refuses each
 * `tx.css.variable()` at its call. An arbitrary variant is a condition, never a literal. Off, nothing changes: the CSS is the same bytes as with the policy on and no
 * arbitrary literal or variable written.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import type { TxDiagnostic } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const config = (policy: string) =>
    `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './dist/app.css' } }${policy} }\n`

const ARBITRARY = `import { tx } from '@tailwind-x/core'

const plain = tx.style({ padding: 'p-4' })
const value = tx.style({ margin: 'm-[1rem]' })
const nested = tx.style({ $md: { margin: 'm-[2rem]' } })
const property = tx.style({ padding: '[padding:3px]' })
const modifier = tx.style({ backgroundColor: 'bg-red-500/[0.3]' })
const escape = tx.style({ padding: tx.css.raw('p-[5px]') })
export const all = [plain, value, nested, property, modifier, escape].map((s) => tx.className(s))
`

const PLAIN = `import { tx } from '@tailwind-x/core'

const plain = tx.style({ padding: 'p-4' })
const escape = tx.style({ padding: tx.css.raw('p-[5px]') })
const condition = tx.style({ padding: '[&:hover]:p-4' })
export const all = [plain, escape, condition].map((s) => tx.className(s))
`

const VARIABLE = `import { tx } from '@tailwind-x/core'

const progress = tx.css.variable('width', { name: 'progress' })
const bar = tx.style({ width: progress.ref })
export const view = (n: number) => tx.props(bar, progress.set(n))
`

/** A project utility overlapping Tailwind's `bg` root: 4.0.0 (no `printCandidate`) parses its class two ways. */
const OVERLAP_CSS = `@import "tailwindcss";
@theme { --color-brand-500: red; }
@utility bg-brand-* {
  --brand-tone: --value(integer);
  background-color: rgb(0 0 255 / --modifier([number]));
}
`

const overlap = (value: string) => `import { tx } from '@tailwind-x/core'

const tinted = tx.style({ backgroundColor: ${value} })
export const tintedClass = tx.className(tinted)
`

const located = (root: string, diagnostics: readonly TxDiagnostic[]) =>
    diagnostics.map(
        (diagnostic) =>
            `${diagnostic.code} ${path.relative(root, diagnostic.location!.file)}:${diagnostic.location!.line}:${diagnostic.location!.column}`
    )

/** One build of a fresh project (`again`: a second session on it, which reads the store): its diagnostics, located, and the entry's CSS. */
async function buildOnce(
    edge: Edge,
    policy: string,
    source: string,
    again = false,
    stylesheet = '@import "tailwindcss";\n'
): Promise<{ codes: string[]; css: string }> {
    const root = edgeProject(edge, {
        'tx.config.ts': config(policy),
        'src/app.css': stylesheet,
        'src/a.ts': source,
    })
    if (again) await buildIn(root)
    return buildIn(root)
}

async function buildIn(
    root: string
): Promise<{ codes: string[]; css: string }> {
    const session = await Session.start({ root })
    try {
        const revision = await session.build()
        return {
            codes: located(root, revision.diagnostics),
            css: revision.entries.get('app')!.css,
        }
    } finally {
        await session.dispose()
    }
}

const STRICT = `, strict: { disableArbitraryLiteral: true }`
const FORBID = `, dynamicValues: { mode: 'forbid' }`

const escaped = (name: string) =>
    `.${name.replaceAll(/[[\]:/.]/gu, (c) => `\\${c}`)}`

for (const edge of EDGES)
    describe(`configuration policies on Tailwind ${edge}`, () => {
        test('strict.disableArbitraryLiteral: off, every arbitrary literal builds', async () => {
            const { codes, css } = await buildOnce(edge, '', ARBITRARY)
            assert.deepEqual(codes, [])
            for (const name of [
                'm-[1rem]',
                'md:m-[2rem]',
                '[padding:3px]',
                'bg-red-500/[0.3]',
                'p-[5px]',
            ])
                assert.ok(css.includes(escaped(name)), name)
        }, 180_000)

        test('strict.disableArbitraryLiteral: on, each arbitrary value, property and modifier is TX1208 at its value; tx.css.raw() builds', async () => {
            // A second session reads the store: the policy holds there too.
            const { codes } = await buildOnce(edge, STRICT, ARBITRARY, true)
            assert.deepEqual(codes, [
                'TX1208 src/a.ts:4:35',
                'TX1208 src/a.ts:5:43',
                'TX1208 src/a.ts:6:39',
                'TX1208 src/a.ts:7:47',
            ])
            const off = await buildOnce(edge, '', PLAIN)
            const on = await buildOnce(edge, STRICT, PLAIN)
            assert.deepEqual(on.codes, [])
            assert.equal(on.css, off.css)
            assert.ok(on.css.includes(escaped('p-[5px]')))
        }, 240_000)

        test('strict.disableArbitraryLiteral: a class Tailwind parses two ways is TX1208 when any parse is arbitrary', async () => {
            const literal = overlap(`'bg-brand-500/[0.3]'`)
            const off = await buildOnce(edge, '', literal, false, OVERLAP_CSS)
            assert.deepEqual(off.codes, [])
            assert.ok(off.css.includes(escaped('bg-brand-500/[0.3]')))
            const on = await buildOnce(
                edge,
                STRICT,
                literal,
                false,
                OVERLAP_CSS
            )
            assert.deepEqual(on.codes, ['TX1208 src/a.ts:3:45'])
            const raw = await buildOnce(
                edge,
                STRICT,
                overlap(`tx.css.raw('bg-brand-500/[0.3]')`),
                false,
                OVERLAP_CSS
            )
            assert.deepEqual(raw.codes, [])
            assert.equal(raw.css, off.css)
        }, 240_000)

        test('dynamicValues.mode: forbid makes tx.css.variable() TX1305 at its call; css-variable builds it', async () => {
            const forbid = await buildOnce(edge, FORBID, VARIABLE)
            assert.deepEqual(forbid.codes, ['TX1305 src/a.ts:3:18'])
            const plain = await buildOnce(edge, '', VARIABLE)
            assert.deepEqual(plain.codes, [])
            assert.match(plain.css, /var\(--tx-[\w-]*progress\)/u)
            const explicit = await buildOnce(
                edge,
                `, dynamicValues: { mode: 'css-variable' }`,
                VARIABLE
            )
            assert.deepEqual(explicit.codes, [])
            assert.equal(explicit.css, plain.css)
        }, 240_000)
    })
