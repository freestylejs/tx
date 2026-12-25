/**
 * Live tier: the Vite host under Vitest 5 with `fsModuleCache: true` on both Tailwind edges.
 * Module A imports a style module B through TX; after editing B only and running Vitest again
 * with the persisted module cache, A must observe B's new classes.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { defaultClientConditions } from 'vite'
import { describe, test } from 'vitest'
import { startVitest } from 'vitest/node'
import { tx } from '../vite/index.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const RUNTIME = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../runtime'
)

const stylesOf = (padding: string, background: string): string =>
    `import { tx } from '@tailwind-x/core'

export const s = tx.create({
    card: { padding: '${padding}', backgroundColor: '${background}' },
})
`

const PANEL = `import { tx } from '@tailwind-x/core'
import { s } from './styles.js'

export const cardClass = tx.className(s.card)
`

const PANEL_TEST = `import fs from 'node:fs'
import path from 'node:path'
import { test } from 'vitest'
import { cardClass } from './panel.js'

test('records card classes', () => {
    fs.writeFileSync(path.join(process.cwd(), 'card-class.txt'), cardClass)
})
`

function projectOn(edge: Edge): string {
    const root = edgeProject(edge, {
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n`,
        'src/app.css': '@import "tailwindcss";\n',
        'src/styles.ts': stylesOf('p-4', 'bg-sky-100'),
        'src/panel.ts': PANEL,
        'src/panel.test.ts': PANEL_TEST,
    })
    fs.mkdirSync(path.join(root, 'node_modules/@tailwind-x'), {
        recursive: true,
    })
    fs.symlinkSync(
        RUNTIME,
        path.join(root, 'node_modules/@tailwind-x/runtime'),
        'dir'
    )
    return root
}

async function runVitest(root: string, cacheDir: string): Promise<string> {
    const outFile = path.join(root, 'card-class.txt')
    fs.rmSync(outFile, { force: true })
    const prevCwd = process.cwd()
    process.chdir(root)
    let vitest: Awaited<ReturnType<typeof startVitest>> | undefined
    try {
        vitest = await startVitest(
            'test',
            ['src/panel.test.ts'],
            {
                root,
                config: false,
                watch: false,
                maxWorkers: 1,
                fsModuleCache: true,
                fsModuleCachePath: cacheDir,
                reporters: [],
            },
            {
                root,
                logLevel: 'silent',
                plugins: [tx()],
                resolve: {
                    conditions: [
                        '@tailwind-x/source',
                        ...defaultClientConditions,
                    ],
                },
            }
        )
        assert.ok(vitest !== undefined, 'startVitest returned undefined')
        const failed = vitest.state
            .getTestModules()
            .filter((mod) => mod.state() === 'failed')
        assert.equal(failed.length, 0, 'inner Vitest run failed')
    } finally {
        await vitest?.close()
        process.chdir(prevCwd)
    }
    return fs.readFileSync(outFile, 'utf8')
}

for (const edge of EDGES)
    describe(`Vite host under Vitest fsModuleCache on Tailwind ${edge}`, () => {
        test(
            'module A sees module B’s new TX classes on rerun with fsModuleCache enabled',
            async () => {
                const root = projectOn(edge)
                const cacheDir = path.join(root, '.vitest-cache')

                const first = await runVitest(root, cacheDir)
                assert.match(first, /\bp-4\b/u)
                assert.match(first, /\bbg-sky-100\b/u)
                assert.equal(fs.existsSync(cacheDir), true)

                // Edit ONLY module B (styles.ts); module A (panel.ts) and the test file stay byte-identical.
                fs.writeFileSync(
                    path.join(root, 'src/styles.ts'),
                    stylesOf('p-8', 'bg-emerald-200')
                )

                const second = await runVitest(root, cacheDir)
                assert.match(second, /\bp-8\b/u)
                assert.match(second, /\bbg-emerald-200\b/u)
                assert.doesNotMatch(second, /\bp-4\b/u)
                assert.doesNotMatch(second, /\bbg-sky-100\b/u)
            },
            // architecture §7: cold host builds on each installed edge.
            120_000
        )
    })
