/**
 * Inspection is the compiled value, including empty styles and static composition,
 * rather than just the evidence of writes visited while compiling.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { Session } from '@tailwind-x/session'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'

const FILES = {
    'tx.config.ts':
        "export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'] } } }\n",
    'src/styles.css': '@import "tailwindcss";\n',
    'src/card.ts': `import { tx } from '@tailwind-x/core'
export const base = tx.style({ padding: 'p-4' })
export const override = tx.style({ padding: 'p-2' })
export const composed = tx.compose(base, override)
export const empty = tx.style({})
export const sheet = tx.create({ empty: {}, root: { padding: 'p-4' } })
export const tokens = tx.defineTokens({ color: { surface: tx.token() } })
export const appTheme = tx.createTheme(tokens, { color: { surface: ['#ffffff', '#111111'] } })
export const use = tx.className(composed)
`,
}

interface InspectionJson {
    readonly style: {
        readonly handle: {
            readonly __txStyle: 1
            readonly bundles: readonly (readonly [
                string | null,
                readonly (readonly [string, readonly string[], number])[],
            ])[]
        }
        readonly classes: readonly string[]
        readonly file: string
        readonly line: number
    }
    readonly tokens: readonly {
        readonly themes: readonly {
            readonly id: string
            readonly name: string | null
            readonly light: string
            readonly dark: string
        }[]
    }[]
}

async function inspected(
    root: string,
    args: string[]
): Promise<InspectionJson> {
    let output = ''
    const code = await new CliProgram({
        version: '0.0.0',
        cwd: root,
        env: {},
        isTTY: false,
        io: {
            stdout: (text) => {
                output += text
            },
            stderr: (text) => {
                output += text
            },
        },
        startSession: (options) => Session.start(options),
    }).run([...args, '--format', 'json'])
    assert.equal(code, 0, output)
    return JSON.parse(output) as InspectionJson
}

for (const edge of ['4.0.0', '4.3.5'] as readonly Edge[])
    describe(
        `resolved inspection on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('empty style declarations and empty sheet members can be inspected', async () => {
                const root = edgeProject(edge, FILES)
                for (const name of ['empty', 'sheet.empty']) {
                    const result = await inspected(root, [
                        'inspect',
                        `project:src/card.ts#${name}`,
                    ])
                    assert.deepEqual(result.style.handle, {
                        __txStyle: 1,
                        bundles: [],
                    })
                    assert.deepEqual(result.style.classes, [])
                }
            })

            test('a named composition returns its emitted residual value and declaration location', async () => {
                const root = edgeProject(edge, FILES)
                const result = await inspected(root, [
                    'inspect',
                    'project:src/card.ts#composed',
                ])
                assert.deepEqual(result.style.classes, ['p-2'])
                assert.equal(result.style.handle.__txStyle, 1)
                assert.deepEqual(
                    result.style.handle.bundles.flatMap((bundle) =>
                        bundle[1].map((value) => value[0])
                    ),
                    ['p-2']
                )
                assert.equal(result.style.file, 'src/card.ts')
                assert.equal(result.style.line, 4)
                const session = await Session.start({ root, store: 'bypass' })
                try {
                    await session.commit(await session.build())
                    const residual = session.transform(
                        path.join(root, 'src/card.ts')
                    )!
                    assert.ok(
                        residual.code.includes(
                            JSON.stringify(result.style.handle)
                        ),
                        residual.code
                    )
                } finally {
                    await session.dispose()
                }
            })

            test('a token includes the values of its resolved theme', async () => {
                const root = edgeProject(edge, FILES)
                const result = await inspected(root, [
                    'inspect-token',
                    'color.surface',
                ])
                assert.deepEqual(result.tokens[0]!.themes, [
                    {
                        id: 'src/card.ts#appTheme',
                        name: 'appTheme',
                        light: '#ffffff',
                        dark: '#111111',
                    },
                ])
            })
        }
    )
