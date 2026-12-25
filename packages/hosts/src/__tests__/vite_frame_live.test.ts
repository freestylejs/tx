/**
 * Live tier: a Frame over a real proposal (session reference §14, Frame) on the Tailwind edges. A preview
 * tool's Development Build Session proposes an unsaved edit; a real Vite dev server under the app's live plugins and
 * `tailwindXFrame()` serves the proposal's CSS and transforms and the batch's bytes, and no app session starts. A
 * file outside the batch that moves on disk makes the Frame refuse it (TX0001), and Chromium renders the proposed
 * style.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    createDevelopmentBuildSession,
    cssRoutes,
    Session,
    type TxDevelopmentBuildSession,
    type TxProposal,
    type TxProposalBatch,
} from '@tailwind-x/session'
import { ChromiumWitness, type Edge, edgeProject } from '@tailwind-x/testkit'
import {
    createServer,
    defaultClientConditions,
    mergeConfig,
    type ViteDevServer,
} from 'vite'
import { afterAll, beforeAll, describe, test } from 'vitest'
import type { HostSessionOptions } from '../session_port.ts'
import { tailwindXFrame } from '../vite/frame.ts'
import { TxVitePlugin } from '../vite/vite_plugin.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const RUNTIME = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../runtime'
)

const CARD = `import { tx } from '@tailwind-x/core'

const s = tx.create({ card: { padding: 'p-6', backgroundColor: 'bg-sky-100' } })
export const card = tx.className(s.card)
`

const BADGE = `import { tx } from '@tailwind-x/core'

const s = tx.create({ badge: { borderRadius: 'rounded-lg' } })
export const badge = tx.className(s.badge)
`

const MAIN = `import './app.css'
import { card } from './card.js'
import { badge } from './badge.js'

document.getElementById('card')!.className = card
document.getElementById('badge')!.className = badge
`

const HTML = `<!doctype html>
<html><body>
<div id="card">card</div><div id="badge">badge</div><div id="control" class="p-6 bg-amber-200">control</div>
<script type="module" src="/src/main.ts"></script>
</body></html>
`

function projectOn(edge: Edge): string {
    const root = fs.realpathSync(
        edgeProject(edge, {
            'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n`,
            'index.html': HTML,
            'src/app.css': '@import "tailwindcss";\n',
            'src/card.ts': CARD,
            'src/badge.ts': BADGE,
            'src/main.ts': MAIN,
        })
    )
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

type Proposed = Extract<TxProposal, { readonly kind: 'proposed' }>

/** The app's live plugins over the real session; each start is recorded. */
function appPlugins(starts: HostSessionOptions[]) {
    return new TxVitePlugin({}, (options) => {
        starts.push(options)
        return Session.start({ ...options, css: 'served' })
    }).plugins()
}

let browser: ChromiumWitness
beforeAll(async () => {
    browser = await ChromiumWitness.launch()
}, 60_000)
afterAll(async () => {
    await browser?.close()
})

for (const edge of EDGES)
    describe(`a Frame on Tailwind ${edge}`, { timeout: 300_000 }, () => {
        test("serves the proposal's CSS and transforms and the batch's bytes; no app session starts", async () => {
            const root = projectOn(edge)
            const card = path.join(root, 'src/card.ts')
            const batch: TxProposalBatch = {
                changes: [
                    {
                        kind: 'update',
                        file: card,
                        source: CARD.replace('bg-sky-100', 'bg-amber-200'),
                    },
                ],
            }
            const session: TxDevelopmentBuildSession =
                createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
            const starts: HostSessionOptions[] = []
            const cacheDir = fs.mkdtempSync(
                path.join(os.tmpdir(), 'tx-frame-cache-')
            )
            let server: ViteDevServer | null = null
            try {
                await session.start()
                const proposal = (await session.propose(batch)) as Proposed
                assert.equal(proposal.kind, 'proposed')
                assert.deepEqual(proposal.routes, cssRoutes(session.current()))
                server = await createServer(
                    mergeConfig(
                        {
                            root,
                            configFile: false,
                            logLevel: 'silent',
                            plugins: appPlugins(starts),
                            resolve: {
                                conditions: [
                                    '@tailwind-x/source',
                                    ...defaultClientConditions,
                                ],
                            },
                            server: { host: '127.0.0.1', port: 0 },
                        },
                        { cacheDir, ...tailwindXFrame({ proposal, batch }) }
                    )
                )
                await server.listen()

                const css = await server.transformRequest('/src/app.css')
                assert.ok(css!.code.includes('bg-amber-200'))
                assert.ok(!css!.code.includes('bg-sky-100'))
                const module = await server.transformRequest('/src/card.ts')
                assert.doesNotMatch(module!.code, /\btx\.create/u)
                assert.match(module!.code, /p-6 bg-amber-200/u)

                // Chromium renders the proposed style: the card's background is the control's amber.
                const url = server.resolvedUrls!.local[0]!
                const styles = await browser.pageComputed(
                    url,
                    ['card', 'badge', 'control'],
                    [
                        'background-color',
                        'padding-top',
                        'border-top-left-radius',
                    ]
                )
                assert.equal(
                    styles.card!['background-color'],
                    styles.control!['background-color']
                )
                assert.notEqual(
                    styles.card!['background-color'],
                    'rgba(0, 0, 0, 0)'
                )
                assert.equal(styles.card!['padding-top'], '24px')
                assert.notEqual(styles.badge!['border-top-left-radius'], '0px')

                // A file outside the batch moves on disk: the Frame is outdated for it.
                const badge = path.join(root, 'src/badge.ts')
                fs.writeFileSync(
                    badge,
                    BADGE.replace('rounded-lg', 'rounded-none')
                )
                const graph = server.environments.client.moduleGraph
                const node = graph.getModuleById(badge)
                if (node) graph.invalidateModule(node)
                await assert.rejects(
                    server.transformRequest('/src/badge.ts'),
                    /TX0001/u
                )
                assert.deepEqual(starts, [], 'no app session started')
            } finally {
                await server?.close()
                await session.dispose()
                fs.rmSync(cacheDir, { recursive: true, force: true })
            }
        })
    })
