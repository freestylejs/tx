/**
 * Live tier: `dynamicValues.mode` reaches the prepared types as it reaches the compiler (architecture I8; configuration
 * reference `dynamicValues`). Under `forbid` the build refuses `tx.css.variable()` (TX1305) and TypeScript, over the
 * prepared `.tx/` and the facade, refuses the same declaration; under `css-variable` both accept it. Toggling the mode
 * on a warm store never reuses the other mode's catalogue layer.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const FACADE = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../core/src/index.ts'
)

const config = (mode: 'css-variable' | 'forbid') =>
    `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './dist/app.css' } }, dynamicValues: { mode: '${mode}' } }\n`

const CARD = `import { tx } from '@tailwind-x/core'

const progress = tx.css.variable('width', { name: 'progress' })
const bar = tx.style({ width: progress.ref })
export const view = (n: number) => tx.props(bar, progress.set(n))
`

const card = (key: string) =>
    `import { tx } from '@tailwind-x/core'\n\nexport const padded = tx.style({ ${key}: 'custom-pad-7/roomy' })\n`

/** A utility of bare values whose key the plugin reads from the environment when a class asks: after the load. */
const KEY_PLUGIN = `module.exports = function ({ matchUtilities }) {
    matchUtilities(
        {
            'custom-pad': (value, { modifier }) => ({
                [process.env.TX_FORM_KEY === 'height' ? 'height' : 'padding']: value,
                ...(modifier ? { margin: modifier } : {}),
            }),
        },
        {
            values: { __BARE_VALUE__: ({ value }) => (/^\\d+$/.test(value) ? value + 'px' : undefined) },
            modifiers: { roomy: '3rem' },
        }
    )
}
`

/** The same utility, whose key the plugin reads from the `property.txt` beside it when a class asks: after the load. */
const FILE_PLUGIN = KEY_PLUGIN.replace(
    "process.env.TX_FORM_KEY === 'height' ? 'height' : 'padding'",
    "require('node:fs').readFileSync(require('node:path').join(__dirname, 'property.txt'), 'utf8').trim()"
)

/** TypeScript's errors for `files` with `.tx/env.d.ts` and the facade sources (as `types_live`), by line. */
function typeCheck(root: string, files: readonly string[]): string[] {
    const program = ts.createProgram(
        [
            ...files.map((file) => path.join(root, file)),
            path.join(root, '.tx/env.d.ts'),
        ],
        {
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.ESNext,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
            allowImportingTsExtensions: true,
            types: [],
            paths: {
                '@tailwind-x/core': [FACADE],
                '@tailwind-x/core/internal': [
                    path.join(path.dirname(FACADE), 'internal.ts'),
                ],
            },
        }
    )
    return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
        if (!diagnostic.file || diagnostic.start === undefined)
            return ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
        const { line } = diagnostic.file.getLineAndCharacterOfPosition(
            diagnostic.start
        )
        return `${path.relative(root, diagnostic.file.fileName)}:${line + 1}`
    })
}

/** One session on `root` (the store warm from earlier ones): prepare, build, then the compiler's and tsc's verdicts. */
async function verdicts(
    root: string,
    files: readonly string[] = ['src/card.ts']
) {
    const session = await Session.start({ root })
    try {
        await session.prepare()
        const revision = await session.build()
        const catalogue = fs
            .readdirSync(path.join(root, '.tx/types/catalogue'))
            .sort()
        return {
            compiler: revision.diagnostics.map(
                (diagnostic) =>
                    `${diagnostic.code} ${path.relative(root, diagnostic.location!.file)}:${diagnostic.location!.line}`
            ),
            tsc: [...new Set(typeCheck(root, files))],
            catalogue,
        }
    } finally {
        await session.dispose()
    }
}

for (const edge of EDGES)
    describe(`dynamicValues in the prepared types on Tailwind ${edge}`, () => {
        test('forbid: the compiler and tsc both refuse tx.css.variable(); css-variable: both accept it; a toggle on a warm store follows the mode', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts': config('css-variable'),
                'src/app.css': '@import "tailwindcss";\n',
                'src/card.ts': CARD,
            })
            const allowed = await verdicts(root)
            assert.deepEqual(allowed.compiler, [])
            assert.deepEqual(allowed.tsc, [])

            fs.writeFileSync(path.join(root, 'tx.config.ts'), config('forbid'))
            const forbid = await verdicts(root)
            assert.deepEqual(forbid.compiler, ['TX1305 src/card.ts:3'])
            // tsc refuses the declaration itself; its ref, which then has no variable type, follows.
            assert.equal(forbid.tsc[0], 'src/card.ts:3')
            assert.ok(
                forbid.tsc.every((line) => line.startsWith('src/card.ts:')),
                forbid.tsc.join(', ')
            )

            // Back on a warm store: the css-variable layer again, never the forbidding one.
            fs.writeFileSync(
                path.join(root, 'tx.config.ts'),
                config('css-variable')
            )
            const again = await verdicts(root)
            assert.deepEqual(again.compiler, [])
            assert.deepEqual(again.tsc, [])
            assert.deepEqual(again.catalogue, allowed.catalogue)
            assert.notDeepEqual(forbid.catalogue, allowed.catalogue)
        }, 300_000)

        test('a utility no class lists that changes key renders its new forms on a warm store, and its undo the old', async () => {
            const sheet = (key: string) =>
                `@import "tailwindcss";\n@theme { --gap-mod-roomy: 3rem; }\n@utility custom-pad-* { ${key}: calc(--value(integer) * 1px); margin: --modifier(--gap-mod-*); }\n`
            const root = edgeProject(edge, {
                'tx.config.ts': config('css-variable'),
                'src/app.css': sheet('padding'),
                'src/card.ts': card('padding'),
            })
            const edit = (key: string) => {
                fs.writeFileSync(path.join(root, 'src/app.css'), sheet(key))
                fs.writeFileSync(path.join(root, 'src/card.ts'), card(key))
            }
            const padding = await verdicts(root)
            assert.deepEqual(padding.tsc, [])
            edit('height')
            const height = await verdicts(root)
            assert.deepEqual(height.compiler, [])
            assert.deepEqual(height.tsc, [])
            assert.notDeepEqual(height.catalogue, padding.catalogue)
            edit('padding')
            const undone = await verdicts(root)
            assert.deepEqual(undone.tsc, [])
            assert.deepEqual(undone.catalogue, padding.catalogue)
        }, 300_000)

        test('a plugin that reads a variable for a class no class lists renders the forms it reads now on a warm store', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts': config('css-variable'),
                'src/app.css': '@import "tailwindcss";\n@plugin "./key.cjs";\n',
                'src/key.cjs': KEY_PLUGIN,
            })
            try {
                for (const key of ['padding', 'height', 'padding']) {
                    process.env['TX_FORM_KEY'] = key
                    fs.writeFileSync(path.join(root, 'src/card.ts'), card(key))
                    const { compiler, tsc } = await verdicts(root)
                    assert.deepEqual(
                        { compiler, tsc },
                        { compiler: [], tsc: [] },
                        key
                    )
                }
            } finally {
                delete process.env['TX_FORM_KEY']
            }
        }, 300_000)

        test('two entries whose plugins read a file for a class no class lists both build, each typed with its own key', async () => {
            const files: Record<string, string> = {}
            const entries: Record<
                string,
                { css: string; include: string[]; output: string }
            > = {}
            for (const [id, key] of [
                ['app', 'padding'],
                ['admin', 'height'],
            ] as const) {
                entries[id] = {
                    css: `./src/${id}/app.css`,
                    include: [`./src/${id}/*.ts`],
                    output: `./dist/${id}.css`,
                }
                files[`src/${id}/app.css`] =
                    '@import "tailwindcss";\n@plugin "./key.cjs";\n'
                files[`src/${id}/key.cjs`] = FILE_PLUGIN
                files[`src/${id}/property.txt`] = `${key}\n`
                files[`src/${id}/card.ts`] =
                    `import { tx } from '@tailwind-x/core/entries/${id}'\n\nexport const padded = tx.style({ ${key}: 'custom-pad-7/roomy' })\n`
            }
            files['tx.config.ts'] =
                `export default ${JSON.stringify({ entries })}\n`
            const root = edgeProject(edge, files)
            const { compiler, tsc } = await verdicts(root, [
                'src/app/card.ts',
                'src/admin/card.ts',
            ])
            assert.deepEqual({ compiler, tsc }, { compiler: [], tsc: [] })
        }, 300_000)
    })
