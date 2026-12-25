/**
 * `build.minify` (configuration reference, `build`; live tier, both Tailwind edges): the CSS file that `tx build` and
 * `buildProjectOnce` write is minified by LightningCSS, smaller, with the same rules: a CSS parse of both sheets
 * gives the same declarations, each in its selector and at-rules, once both are printed alike (only a vendor prefix
 * whose unprefixed property stays may go); off, it is Tailwind's output byte for byte. A host's session (no CSS file) and the snapshot's CSS stay Tailwind's.
 */
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import {
    canonicalProperty,
    longhandFootprint,
    TX_KEY_WRITING_MODES,
} from '@tailwind-x/model'
import { buildProjectOnce, Session } from '@tailwind-x/session'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { type ChildNode, type Container, parse } from 'postcss'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const config = (minify: boolean | null) =>
    `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } }${minify === null ? '' : `, build: { minify: ${minify} }`} }\n`

function projectOn(edge: Edge, minify: boolean | null): string {
    return fs.realpathSync(
        edgeProject(edge, {
            'tx.config.ts': config(minify),
            'src/styles.css': '@import "tailwindcss";\n',
            'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: 'p-4', color: 'text-red-500', backgroundColor: 'hover:bg-sky-100' })\n`,
        })
    )
}

async function txBuild(cwd: string): Promise<string> {
    const out: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => out.push(text),
        },
        cwd,
        env: {},
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(['build', '--format', 'line'])
    assert.equal(code, 0, out.join(''))
    return fs.readFileSync(path.join(cwd, 'dist/app.css'), 'utf8')
}

/** LightningCSS as the session resolves it: the serializer every record of both sheets is printed with. */
const lightning = createRequire(
    createRequire(import.meta.url).resolve('@tailwind-x/session/package.json')
)('lightningcss') as {
    transform(options: {
        readonly filename: string
        readonly code: Uint8Array
        readonly minify: boolean
    }): { readonly code: Uint8Array }
}

/** `css` as LightningCSS prints it minified: one serialization for both sheets (`0.25rem` and `.25rem` alike). */
const printed = (css: string) =>
    Buffer.from(
        lightning.transform({
            filename: 'record.css',
            code: Buffer.from(css),
            minify: true,
        }).code
    ).toString('utf8')

/** `inner` inside a node's ancestors, outermost first: at-rules with their params, style rules with one selector. */
function wrapped(node: ChildNode, inner: string): string[] {
    const parent = node.parent as Container | undefined
    if (parent === undefined || parent.type === 'root') return [inner]
    const around = parent as ChildNode
    const opened =
        around.type === 'atrule'
            ? [`@${around.name} ${around.params}{${inner}}`]
            : around.type === 'rule'
              ? around.selectors.map((selector) => `${selector}{${inner}}`)
              : [inner]
    return opened.flatMap((text) => wrapped(around, text))
}

interface Declared {
    /** The rule it sits in, as printed with a placeholder declaration. */
    readonly place: string
    readonly property: string
}

/**
 * Each declaration of a sheet, one record per selector of its rule, printed alone in its at-rule and rule context;
 * a descriptor at-rule (`@property`, `@font-face`) is one record. Records of rules LightningCSS merges, and values it
 * shortens, print the same.
 */
function recordsOf(css: string): Map<string, Declared> {
    const out = new Map<string, Declared>()
    parse(css).walkDecls((declaration) => {
        const parent = declaration.parent as ChildNode
        if (parent.type === 'atrule') {
            if (parent.first !== declaration) return
            for (const text of wrapped(parent, parent.toString()))
                out.set(printed(text), { place: text, property: '' })
            return
        }
        if (parent.type !== 'rule') return
        for (const selector of parent.selectors) {
            const own = `${declaration.prop}:${declaration.value}${declaration.important ? '!important' : ''}`
            const places = wrapped(parent, `${selector}{z-index:1}`)
            wrapped(parent, `${selector}{${own}}`).forEach((text, at) =>
                out.set(printed(text), {
                    place: printed(places[at]!),
                    property: declaration.prop,
                })
            )
        }
    })
    return out
}

/**
 * The physical longhands a declared property sets, each in one writing mode (`margin` and `margin-left` share
 * `marginLeft` in every mode; `margin-inline-start` and `margin-inline-end` share none in any; a prefixed property
 * shares its standard one's); a custom property is its own.
 */
const longhandsOf = (property: string): readonly string[] => {
    const canonical = canonicalProperty(property)
    return TX_KEY_WRITING_MODES.flatMap((mode) =>
        longhandFootprint(canonical, mode).map(
            (longhand) => `${longhand} in ${mode}`
        )
    )
}

/**
 * Each longhand's cascade, per writing mode: the declarations that set it in style rules (a shorthand and its
 * longhands alike), one record per selector, in document order, every occurrence (a run of the same record once:
 * LightningCSS merges adjacent equal rules). Two equal-specificity rules that change places, a later occurrence of a
 * selector moved before another rule, or a shorthand moved across its longhand, change it; two rules that set no
 * common longhand in any one mode may change places.
 */
function cascadeOf(css: string): Map<string, string[]> {
    const out = new Map<string, string[]>()
    parse(css).walkDecls((declaration) => {
        const parent = declaration.parent as ChildNode
        if (parent.type !== 'rule') return
        const own = `${declaration.prop}:${declaration.value}${declaration.important ? '!important' : ''}`
        const records = parent.selectors.flatMap((selector) =>
            wrapped(parent, `${selector}{${own}}`).map((text) => printed(text))
        )
        for (const longhand of longhandsOf(declaration.prop)) {
            const order = out.get(longhand) ?? []
            for (const record of records)
                if (order.at(-1) !== record) order.push(record)
            out.set(longhand, order)
        }
    })
    return out
}

/** `order` with each run of one record kept once. */
const runsOnce = (order: readonly string[]): string[] =>
    order.filter((record, at) => at === 0 || order[at - 1] !== record)

/**
 * The minified sheet has the plain sheet's rules in the same cascade order: no record of its own, the plain records it
 * lacks are only vendor-prefixed declarations whose unprefixed property the same rule keeps (LightningCSS drops the
 * prefix), and the declarations that set each longhand come in the plain sheet's order (equal-specificity rules that
 * change places, a shorthand's among them, change the result).
 */
function assertSameRules(minified: string, plain: string): void {
    const after = recordsOf(minified)
    const before = recordsOf(plain)
    const plainCascade = cascadeOf(plain)
    for (const [longhand, order] of cascadeOf(minified)) {
        const kept = new Set(order)
        assert.deepEqual(
            order,
            runsOnce(
                (plainCascade.get(longhand) ?? []).filter((record) =>
                    kept.has(record)
                )
            ),
            `the same cascade order of ${longhand}`
        )
    }
    assert.deepEqual(
        [...after.keys()].filter((record) => !before.has(record)),
        [],
        'no rule of its own'
    )
    const declared = new Set(
        [...after.values()].map(({ place, property }) => `${place} ${property}`)
    )
    for (const [record, { place, property }] of before) {
        if (after.has(record)) continue
        const unprefixed = property.replace(/^-(?:webkit|moz|ms)-/u, '')
        assert.ok(
            unprefixed !== property && declared.has(`${place} ${unprefixed}`),
            `dropped ${record}`
        )
    }
}

/**
 * Sheets a browser computes differently for an element of both classes, with the same records (rule moves); each plain
 * sheet is one LightningCSS prints without dropping a declaration (it drops one a later equal rule overrides).
 */
const REORDERED: readonly (readonly [plain: string, moved: string])[] = [
    [
        '.menu{color:red}.active{color:blue}',
        '.active{color:blue}.menu{color:red}',
    ],
    [
        '.menu{background:black}.active{color:blue}.menu{color:red}',
        '.menu{background:black;color:red}.active{color:blue}',
    ],
    [
        '.menu{background:black}.spacer{opacity:.5}.active{color:blue}.menu{color:green}',
        '.menu{background:black}.spacer{opacity:.5}.menu{color:green}.active{color:blue}',
    ],
    [
        '.menu{margin:0}.active{margin-left:12px}',
        '.active{margin-left:12px}.menu{margin:0}',
    ],
    [
        '.menu{padding:2px}.active{padding-left:8px}',
        '.active{padding-left:8px}.menu{padding:2px}',
    ],
]

test.each(REORDERED)(
    'the comparison keeps a sheet LightningCSS prints and refuses a rule move: %s',
    (plain, moved) => {
        assertSameRules(printed(plain), plain)
        assert.throws(
            () => assertSameRules(printed(moved), plain),
            /the same cascade order/u
        )
    }
)

/** Rule moves a browser computes the same for an element of both classes: the rules set no common longhand. */
const INDEPENDENT: readonly (readonly [plain: string, moved: string])[] = [
    [
        '.menu{margin-inline-start:2px}.active{margin-inline-end:3px}',
        '.active{margin-inline-end:3px}.menu{margin-inline-start:2px}',
    ],
    [
        '.menu{color:red}.active{background:blue}',
        '.active{background:blue}.menu{color:red}',
    ],
]

test.each(INDEPENDENT)(
    'the comparison accepts a rule move that changes no longhand: %s',
    (plain, moved) => {
        assertSameRules(printed(moved), plain)
    }
)

for (const edge of EDGES)
    describe(`build.minify on Tailwind ${edge}`, () => {
        test('tx build: on writes smaller CSS with the same rules; off and absent write Tailwind bytes', async () => {
            const off = projectOn(edge, false)
            const plain = await txBuild(off)
            const absent = await txBuild(projectOn(edge, null))
            const tailwind = await Session.start({ root: off, css: 'served' })
            try {
                const revision = await tailwind.build()
                assert.equal(plain, revision.entries.get('app')!.css)
            } finally {
                await tailwind.dispose()
            }
            assert.equal(absent, plain, 'absent is off')
            assert.match(plain, /\n {2,}/u, 'Tailwind prints indented CSS')

            const minified = await txBuild(projectOn(edge, true))
            assert.ok(
                minified.length < plain.length,
                `${minified.length} < ${plain.length}`
            )
            assert.doesNotMatch(minified, /\n {2,}/u)
            assertSameRules(minified, plain)
        }, 180_000)

        test('buildProjectOnce: the file is minified, the snapshot keeps Tailwind CSS', async () => {
            const root = projectOn(edge, true)
            const snapshot = await buildProjectOnce({
                rootDirectory: root,
                config: { kind: 'file', file: 'tx.config.ts' },
            })
            const written = fs.readFileSync(
                path.join(root, 'dist/app.css'),
                'utf8'
            )
            const css = snapshot.entries.get('app')!.artifacts.css
            assert.ok(written.length < css.length)
            assertSameRules(written, css)
        }, 180_000)
    })
