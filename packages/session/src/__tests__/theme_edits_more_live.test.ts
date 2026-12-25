/**
 * Live tier: the rest of the I1 row through the real session on the Tailwind edges. After each edit and its
 * undo, the incremental outputs (each entry's CSS, the residual JavaScript, the `.tx/` types, the diagnostics) equal a
 * fresh session's byte for byte (`theme_harness.ts`):
 * - override edits: a value, its per-mode values (one value becomes a light/dark pair), one added and one removed;
 * - a user `@theme` variable a class uses, not a token's: added, its value changed, removed;
 * - a `@utility` a style uses: added, its declaration changed and changed back, removed; a `@plugin` utility a style
 *   uses: added, the plugin file edited and changed back, removed (each undo equals the outputs it returns to);
 * - a token edit in a project with a second, tokenless entry: that entry's CSS, types and JS stay byte for byte, and it
 *   runs no stage for the edit;
 * - `tx prepare` on a token entry: the types carry the token surface, and equal the types the build writes.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'
import {
    EDGES,
    EditedProject,
    generatedTypes,
    oneShot,
    ran,
    stagesOf,
} from './theme_harness.ts'

const PACKAGE = '{ "name": "@acme/web", "version": "1.0.0" }\n'
const STYLES = '@import "tailwindcss";\n'

const TOKENS = `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({
    color: { brand: tx.token(), accent: tx.token() },
})
`

const theme = (
    brand = "'#123456'",
    overrides = ''
) => `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

export const appTheme = tx.createTheme(tokens, {
    color: { brand: ${brand}, accent: ['#111111', '#eeeeee'] },
})
${overrides}`

const override = (name: string, brand: string) =>
    `export const ${name} = tx.createThemeOverride(appTheme, { color: { brand: ${brand} } })\n`

const card = (extra = '') => `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

const card = tx.style({
    backgroundColor: tokens.color.brand,
    color: tokens.color.accent,${extra}
})

export const props = tx.props(card)
`

const CONFIG = `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: ['./src/**/*.ts'],
        output: './dist/app.css',
      },
    },
}
`

const MODULES = ['src/tokens.ts', 'src/theme.ts', 'src/card.ts']

const tokenProject = (edge: (typeof EDGES)[number], styles = STYLES) =>
    edgeProject(edge, {
        'package.json': PACKAGE,
        'tx.config.ts': CONFIG,
        'src/styles.css': styles,
        'src/tokens.ts': TOKENS,
        'src/theme.ts': theme(),
        'src/card.ts': card(),
    })

const markers = (css: string): number =>
    new Set(css.match(/data-tx-theme-override="txo_[0-9a-f]{10}"/gu)).size

/** Values only: the projection's Tailwind half is the same, so no state load and no Level 2. */
function valuesOnly(
    revision: Awaited<ReturnType<EditedProject['edit']>>,
    label: string
) {
    assert.ok(revision !== null, `${label}: applied`)
    assert.ok(ran(revision, ': theme values'), `${label}: values are sent`)
    assert.ok(!ran(revision, ': load state'), `${label}: no state load`)
    assert.ok(!ran(revision, ': knowledge'), `${label}: no Level 2`)
}

const TWO_ENTRIES = `export default {
    defaultEntry: 'app',
    entries: {
        app: { css: './src/app.css', include: ['./src/app/**/*.ts'], output: './dist/app.css' },
        admin: { css: './src/admin.css', include: ['./src/admin/**/*.ts'], output: './dist/admin.css' },
    },
}
`

const ADMIN_PANEL = `import { tx } from '@tailwind-x/core/entries/admin'

const panel = tx.style({ padding: 'p-4', backgroundColor: 'bg-sky-500' })
export const panelClass = tx.className(panel)
`

const twoEntryProject = (edge: (typeof EDGES)[number]) =>
    edgeProject(edge, {
        'package.json': PACKAGE,
        'tx.config.ts': TWO_ENTRIES,
        'src/app.css': STYLES,
        'src/admin.css': STYLES,
        'src/app/tokens.ts': TOKENS,
        'src/app/theme.ts': theme(),
        'src/app/card.ts': card(),
        'src/admin/panel.ts': ADMIN_PANEL,
    })

/** The admin entry's outputs: its CSS, its residual, and its `.tx/` files (its entry layer and catalogue layer). */
function adminOutputs(project: EditedProject) {
    const panel = path.join(project.root, 'src/admin/panel.ts')
    const types = generatedTypes(project.root)
    const schema = types.get('.tx/types/admin/schema.d.ts')
    assert.ok(schema, 'the admin schema is rendered')
    const catalogue = /catalogue\/([^/]+)\//u.exec(schema)?.[1]
    assert.ok(catalogue, 'the admin schema imports its catalogue layer')
    return {
        css: project.css('admin'),
        residual: project.session.transform(panel, ADMIN_PANEL)?.code,
        types: [...types].filter(
            ([file]) =>
                file.startsWith('.tx/types/admin/') ||
                file.startsWith(`.tx/types/catalogue/${catalogue}/`)
        ),
    }
}

for (const edge of EDGES)
    describe(
        `more theme edits on Tailwind ${edge}`,
        { timeout: 300_000 },
        () => {
            test('override edits: a value, its modes, one added, one removed, and each undo', async () => {
                const root = tokenProject(edge)
                const project = await EditedProject.start(root, MODULES)
                try {
                    await project.edit({
                        'src/theme.ts': theme(
                            "'#123456'",
                            override('brand', "'#ff0000'")
                        ),
                    })
                    const first = await project.same('an override')
                    assert.match(
                        project.css(),
                        /data-tx-theme-override="txo_[0-9a-f]{10}"/u
                    )
                    assert.match(project.css(), /#ff0000/u)
                    assert.match(
                        first.residuals![1]!,
                        /themeOverride\("txo_[0-9a-f]{10}"\)/u
                    )

                    const value = await project.edit({
                        'src/theme.ts': theme(
                            "'#123456'",
                            override('brand', "'#00ff00'")
                        ),
                    })
                    valuesOnly(value, 'override value')
                    assert.doesNotMatch(project.css(), /#ff0000/u)
                    await project.same('override value')

                    const modes = await project.edit({
                        'src/theme.ts': theme(
                            "'#123456'",
                            override('brand', "['#00ff00', '#0000ff']")
                        ),
                    })
                    valuesOnly(modes, 'override modes')
                    assert.match(project.css(), /#0000ff/u)
                    await project.same('override modes')

                    const added = await project.edit({
                        'src/theme.ts': theme(
                            "'#123456'",
                            override('brand', "['#00ff00', '#0000ff']") +
                                override('quiet', "'#999999'")
                        ),
                    })
                    valuesOnly(added, 'override added')
                    assert.match(project.css(), /#999999/u)
                    assert.ok(
                        markers(project.css()) > markers(first.css!.app!),
                        'a second override adds its rules'
                    )
                    await project.same('override added')

                    const removed = await project.edit({
                        'src/theme.ts': theme(
                            "'#123456'",
                            override('brand', "['#00ff00', '#0000ff']")
                        ),
                    })
                    valuesOnly(removed, 'override removed')
                    assert.doesNotMatch(project.css(), /#999999/u)
                    await project.same('override removed')

                    // Each undo, back to the first override, then to none.
                    await project.edit({
                        'src/theme.ts': theme(
                            "'#123456'",
                            override('brand', "'#ff0000'")
                        ),
                    })
                    const undone = await project.same(
                        'undo to the first override'
                    )
                    assert.deepEqual(undone, first)
                    await project.edit({ 'src/theme.ts': theme() })
                    assert.doesNotMatch(
                        project.css(),
                        /data-tx-theme-override/u
                    )
                    await project.same('undo to no override')
                } finally {
                    await project.dispose()
                }
            })

            test('a user @theme variable a class uses: added, its value changed, removed, and the undo', async () => {
                const root = tokenProject(edge)
                const project = await EditedProject.start(root, MODULES)
                try {
                    const before = await project.same('first build')
                    const uses = "\n    outlineColor: 'outline-sky-x',"
                    const userTheme = (value: string) =>
                        `${STYLES}@theme {\n  --color-sky-x: ${value};\n}\n`
                    const added = await project.edit({
                        'src/styles.css': userTheme('#0ea5e9'),
                        'src/card.ts': card(uses),
                    })
                    assert.ok(added !== null, 'applied')
                    assert.deepEqual(added.diagnostics, [])
                    assert.match(project.css(), /--color-sky-x: #0ea5e9/u)
                    assert.match(project.css(), /\.outline-sky-x\s*\{/u)
                    await project.same('user variable added')

                    await project.edit({
                        'src/styles.css': userTheme('#38bdf8'),
                    })
                    assert.match(project.css(), /--color-sky-x: #38bdf8/u)
                    assert.doesNotMatch(project.css(), /#0ea5e9/u)
                    await project.same('user variable value')

                    // The variable removed while the class stays: Tailwind no longer has the class (TX's diagnostic, as one-shot).
                    await project.edit({ 'src/styles.css': STYLES })
                    await project.same('user variable removed')

                    await project.edit({ 'src/card.ts': card() })
                    assert.deepEqual(await project.same('undo'), before)
                } finally {
                    await project.dispose()
                }
            })

            test('a @utility edit and its undo: each equals one-shot, and the undo the first build', async () => {
                const root = tokenProject(edge)
                const project = await EditedProject.start(root, MODULES)
                try {
                    const before = await project.same('first build')
                    const utility = (size: number) =>
                        `${STYLES}@utility tab-x {\n  tab-size: ${size};\n}\n`
                    await project.edit({
                        'src/styles.css': utility(3),
                        'src/card.ts': card("\n    tabSize: 'tab-x',"),
                    })
                    assert.match(project.css(), /tab-size: 3/u)
                    const added = await project.same('@utility added')
                    await project.edit({ 'src/styles.css': utility(5) })
                    assert.match(project.css(), /tab-size: 5/u)
                    await project.same('@utility edited')
                    await project.edit({ 'src/styles.css': utility(3) })
                    assert.deepEqual(
                        await project.same('@utility edit undone'),
                        added
                    )
                    await project.edit({
                        'src/styles.css': STYLES,
                        'src/card.ts': card(),
                    })
                    assert.deepEqual(await project.same('undo'), before)
                } finally {
                    await project.dispose()
                }
            })

            test('a plugin edit and its undo: each equals one-shot, and the undo the first build', async () => {
                const root = tokenProject(edge)
                const project = await EditedProject.start(root, MODULES)
                try {
                    const before = await project.same('first build')
                    const plugin = (value: string) =>
                        `export default { handler({ addUtilities }) { addUtilities({ '.ink-x': { 'text-decoration-color': '${value}' } }) } }\n`
                    await project.edit({
                        'src/plugin.mjs': plugin('#0ea5e9'),
                        'src/styles.css': `${STYLES}@plugin "./plugin.mjs";\n`,
                        'src/card.ts': card(
                            "\n    textDecorationColor: 'ink-x',"
                        ),
                    })
                    assert.match(
                        project.css(),
                        /text-decoration-color: #0ea5e9/u
                    )
                    const added = await project.same('plugin added')
                    await project.edit({ 'src/plugin.mjs': plugin('#f43f5e') })
                    assert.match(
                        project.css(),
                        /text-decoration-color: #f43f5e/u
                    )
                    assert.doesNotMatch(project.css(), /#0ea5e9/u)
                    await project.same('plugin edited')
                    await project.edit({ 'src/plugin.mjs': plugin('#0ea5e9') })
                    assert.deepEqual(
                        await project.same('plugin edit undone'),
                        added
                    )
                    await project.edit({
                        'src/styles.css': STYLES,
                        'src/card.ts': card(),
                    })
                    assert.deepEqual(await project.same('undo'), before)
                } finally {
                    await project.dispose()
                }
            })

            test("a token edit leaves the tokenless entry's CSS, types and JS byte for byte", async () => {
                const root = twoEntryProject(edge)
                const project = await EditedProject.start(root, [
                    'src/app/theme.ts',
                    'src/app/card.ts',
                    'src/admin/panel.ts',
                ])
                try {
                    await project.same('first build')
                    const admin = adminOutputs(project)
                    assert.match(admin.css, /\.bg-sky-500\s*\{/u)
                    assert.doesNotMatch(admin.css, /--tx-acme-web-/u)

                    const value = await project.edit({
                        'src/app/theme.ts': theme("'#abcdef'"),
                    })
                    assert.ok(value !== null && ran(value, 'app: theme values'))
                    await project.same('token value')
                    assert.deepEqual(
                        adminOutputs(project),
                        admin,
                        'after a value edit'
                    )

                    const added = await project.edit({
                        'src/app/tokens.ts': TOKENS.replace(
                            'accent: tx.token()',
                            'accent: tx.token(), muted: tx.token()'
                        ),
                        'src/app/theme.ts': theme("'#abcdef'").replace(
                            "accent: ['#111111', '#eeeeee']",
                            "accent: ['#111111', '#eeeeee'], muted: '#777777'"
                        ),
                        'src/app/card.ts': card(
                            '\n    borderColor: tokens.color.muted,'
                        ),
                    })
                    assert.ok(added !== null && ran(added, 'app: load state'))
                    await project.same('token added')
                    assert.deepEqual(
                        adminOutputs(project),
                        admin,
                        'after a token is added'
                    )
                } finally {
                    await project.dispose()
                }
            })

            test('the tokenless entry runs no stage for a token edit (stage notes)', async () => {
                const root = twoEntryProject(edge)
                const project = await EditedProject.start(root, [])
                try {
                    const value = await project.edit({
                        'src/app/theme.ts': theme("'#abcdef'"),
                    })
                    assert.ok(value !== null)
                    assert.ok(ran(value, 'app: theme values'))
                    assert.deepEqual(
                        stagesOf(value, 'admin'),
                        [],
                        `${edge}: the admin stages of a value edit`
                    )
                } finally {
                    await project.dispose()
                }
            })

            test('tx prepare on a token entry: the types carry the token surface and equal the build', async () => {
                const prepared = tokenProject(edge)
                const session = await Session.start({ root: prepared })
                try {
                    await session.prepare()
                } finally {
                    await session.dispose()
                }
                const types = generatedTypes(prepared)
                const themeFile = [...types].find(([file]) =>
                    /^\.tx\/types\/catalogue\/[^/]+\/theme\.d\.ts$/u.test(file)
                )
                assert.ok(themeFile, [...types.keys()].join('\n'))
                assert.match(
                    themeFile[1],
                    /TxTokenRef<"color", "(?:accent|brand)" \| "(?:accent|brand)", Entry>/u
                )
                assert.ok(
                    [...types.values()].some(
                        (text) =>
                            /GeneratedTokens\d+/u.test(text) &&
                            !text.includes('export type GeneratedTokens')
                    ),
                    'a key takes the token aliases'
                )

                const built = tokenProject(edge)
                const outputs = await oneShot(built, [])
                assert.deepEqual(outputs.diagnostics, [])
                assert.deepEqual(outputs.types, types)
                // The reference builds in a copy of the project (`oneShot`): its committed CSS is its own.
                assert.match(outputs.css?.app ?? '', /\S/u)
            })
        }
    )
