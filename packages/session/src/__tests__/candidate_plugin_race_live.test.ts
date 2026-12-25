import { writeFileSync } from 'node:fs'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const PLUGIN_SOURCE = [
    "import plugin from 'tailwindcss/plugin'",
    "import { readFileSync } from 'node:fs'",
    'export default plugin(({ addUtilities, matchUtilities }) => {',
    "    const t = JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8'))",
    "    addUtilities({ '.brand': { color: t.brand } })",
    '    matchUtilities(',
    '        {',
    '            tok: (v) => ({',
    "                color: JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8')).brand + v,",
    '            }),',
    '        },',
    "        { values: { x: '-x' } }",
    '    )',
    '})',
    '',
].join('\n')

const tokensJson = (brand: string) => JSON.stringify({ brand }) + '\n'

let armed: (() => void) | null = null
const cp = createRequire(import.meta.url)(
    'node:child_process'
) as typeof import('node:child_process')
const originalSpawn = cp.spawn

beforeAll(() => {
    cp.spawn = function patchedSpawn(
        this: unknown,
        ...args: Parameters<typeof cp.spawn>
    ) {
        const child = originalSpawn.apply(this, args)
        if (typeof child.send === 'function') {
            const originalSend = child.send.bind(child)
            child.send = function patchedSend(
                message: Parameters<typeof child.send>[0],
                ...rest: unknown[]
            ) {
                if (
                    armed !== null &&
                    JSON.stringify(message).includes('"kind":"facts"')
                ) {
                    const fire = armed
                    armed = null
                    fire()
                }
                return (originalSend as (...callArgs: unknown[]) => boolean)(
                    message,
                    ...rest
                )
            } as typeof child.send
        }
        return child
    } as typeof cp.spawn
    syncBuiltinESMExports()
})

afterAll(() => {
    armed = null
    cp.spawn = originalSpawn
    syncBuiltinESMExports()
})

for (const edge of EDGES)
    describe('plugin mid-call file save race on Tailwind ' + edge, () => {
        test(
            'refuses with TX0001 when a plugin-read file changes mid-call for addUtilities and matchUtilities candidates',
            // architecture §7: cold session start derives committed knowledge before candidate queries.
            { timeout: 180_000 },
            async () => {
                const { createDevelopmentBuildSession } =
                    await import('../api/development_session.ts')
                const root = edgeProject(edge, {
                    'tx.config.ts':
                        "export default { entries: { plain: { css: './src/plain.css', include: ['./src/app.ts'], output: './dist/plain.css' } } }\n",
                    'src/plain.css':
                        '@import "tailwindcss";\n@plugin "./brand.mjs";\n',
                    'src/brand.mjs': PLUGIN_SOURCE,
                    'src/tokens.json': tokensJson('red'),
                    'src/app.ts': 'export const classes = "flex p-4"\n',
                })
                const tokensPath = path.join(root, 'src/tokens.json')

                for (const candidate of ['brand', 'tok-x'] as const) {
                    const expectedRed = candidate === 'brand' ? 'red' : 'red-x'

                    // Scenario A: save lands mid-call and stays on disk.
                    writeFileSync(tokensPath, tokensJson('red'))
                    const sessionA = createDevelopmentBuildSession({
                        rootDirectory: root,
                        config: { kind: 'file', file: 'tx.config.ts' },
                    })
                    try {
                        await sessionA.start()
                        const warm = await sessionA.candidates('plain', {
                            kinds: ['rules'],
                            candidates: [candidate],
                        })
                        expect(warm.results.rules[0]?.css).toContain(
                            expectedRed
                        )

                        armed = () =>
                            writeFileSync(tokensPath, tokensJson('blue'))
                        await expect(
                            sessionA.candidates('plain', {
                                kinds: ['rules'],
                                candidates: [candidate],
                            })
                        ).rejects.toMatchObject({
                            diagnostic: { code: 'TX0001' },
                        })
                    } finally {
                        armed = null
                        await sessionA.dispose()
                    }

                    // Scenario B: save lands mid-call and is undone immediately after the call.
                    writeFileSync(tokensPath, tokensJson('red'))
                    const sessionB = createDevelopmentBuildSession({
                        rootDirectory: root,
                        config: { kind: 'file', file: 'tx.config.ts' },
                    })
                    try {
                        await sessionB.start()
                        const warm = await sessionB.candidates('plain', {
                            kinds: ['rules'],
                            candidates: [candidate],
                        })
                        expect(warm.results.rules[0]?.css).toContain(
                            expectedRed
                        )

                        armed = () =>
                            writeFileSync(tokensPath, tokensJson('blue'))
                        const midPromise = sessionB.candidates('plain', {
                            kinds: ['rules'],
                            candidates: [candidate],
                        })
                        await expect(midPromise).rejects.toMatchObject({
                            diagnostic: { code: 'TX0001' },
                        })
                        writeFileSync(tokensPath, tokensJson('red'))

                        const afterUndo = await sessionB.candidates('plain', {
                            kinds: ['rules'],
                            candidates: [candidate],
                        })
                        expect(afterUndo.results.rules[0]?.css).toContain(
                            expectedRed
                        )
                    } finally {
                        armed = null
                        await sessionB.dispose()
                    }
                }
            }
        )
    })
