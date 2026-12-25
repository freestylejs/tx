import { rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const PLUGIN_SOURCE = [
    "import plugin from 'tailwindcss/plugin'",
    "import { readlinkSync } from 'node:fs'",
    "import path from 'node:path'",
    "import { fileURLToPath } from 'node:url'",
    'const dir = path.dirname(fileURLToPath(import.meta.url))',
    'const readBrand = () => path.basename(readlinkSync(path.join(dir, "theme-link")), ".txt")',
    'const readTag = () => readlinkSync(path.join(dir, "tag-link"))',
    'export default plugin(({ addUtilities, matchUtilities }) => {',
    '    const brand = readBrand()',
    '    const tag = readTag()',
    "    addUtilities({ '.link-brand': { color: brand }, '.link-tag': { content: '\"' + tag + '\"' } })",
    '    matchUtilities(',
    '        {',
    '            lbrand: (v) => ({ color: readBrand() + v }),',
    "            ltag: (v) => ({ content: '\"' + readTag() + v + '\"' }),",
    '        },',
    "        { values: { x: '-x' } }",
    '    )',
    '})',
    '',
].join('\n')

function pointLink(linkPath: string, target: string): void {
    rmSync(linkPath, { force: true })
    symlinkSync(target, linkPath)
}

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
    describe('plugin readlinkSync symlink race on Tailwind ' + edge, () => {
        test(
            'refuses with TX0001 when a symlink read via fs.readlinkSync is retargeted between calls or mid-call',
            // architecture §7: cold session start derives committed knowledge before candidate queries.
            { timeout: 180_000 },
            async () => {
                const { createDevelopmentBuildSession } =
                    await import('../api/development_session.ts')
                const root = edgeProject(edge, {
                    'tx.config.ts':
                        "export default { entries: { plain: { css: './src/plain.css', include: ['./src/app.ts'], output: './dist/plain.css' } } }\n",
                    'src/plain.css':
                        '@import "tailwindcss";\n@plugin "./link_plugin.mjs";\n',
                    'src/link_plugin.mjs': PLUGIN_SOURCE,
                    'src/app.ts': 'export const classes = "flex p-4"\n',
                })
                writeFileSync(path.join(root, 'src/red.txt'), 'red\n')
                writeFileSync(path.join(root, 'src/blue.txt'), 'blue\n')
                const themeLink = path.join(root, 'src/theme-link')
                const tagLink = path.join(root, 'src/tag-link')

                // 1. Symlink pointing to an existing target: retargeted between calls and mid-call.
                pointLink(themeLink, 'red.txt')
                pointLink(tagLink, 'v1')
                const sessionA = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await sessionA.start()
                    const warm = await sessionA.candidates('plain', {
                        kinds: ['rules'],
                        candidates: ['link-brand', 'lbrand-x'],
                    })
                    expect(warm.results.rules[0]?.css).toContain('red')
                    expect(warm.results.rules[1]?.css).toContain('red-x')

                    // Mid-call retarget of existing-target symlink -> TX0001
                    armed = () => pointLink(themeLink, 'blue.txt')
                    await expect(
                        sessionA.candidates('plain', {
                            kinds: ['rules'],
                            candidates: ['lbrand-x'],
                        })
                    ).rejects.toMatchObject({
                        diagnostic: { code: 'TX0001' },
                    })

                    // Subsequent call while link stays retargeted -> still TX0001 (not stale)
                    await expect(
                        sessionA.candidates('plain', {
                            kinds: ['rules'],
                            candidates: ['link-brand'],
                        })
                    ).rejects.toMatchObject({
                        diagnostic: { code: 'TX0001' },
                    })
                } finally {
                    armed = null
                    await sessionA.dispose()
                }

                // 2. Dangling symlink (target does not exist on disk): retargeted mid-call.
                pointLink(themeLink, 'red.txt')
                pointLink(tagLink, 'v1')
                const sessionB = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await sessionB.start()
                    const warm = await sessionB.candidates('plain', {
                        kinds: ['rules'],
                        candidates: ['link-tag', 'ltag-x'],
                    })
                    expect(warm.results.rules[0]?.css).toContain('"v1"')
                    expect(warm.results.rules[1]?.css).toContain('"v1-x"')

                    armed = () => pointLink(tagLink, 'v2')
                    await expect(
                        sessionB.candidates('plain', {
                            kinds: ['rules'],
                            candidates: ['ltag-x'],
                        })
                    ).rejects.toMatchObject({
                        diagnostic: { code: 'TX0001' },
                    })
                } finally {
                    armed = null
                    await sessionB.dispose()
                }
            }
        )
    })
