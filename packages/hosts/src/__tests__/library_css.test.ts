/**
 * A linked library's precompiled CSS in a TX app (library reference F): the marker `tx package`
 * writes, the replace-or-keep decision over the build's entries, TX1602 for a package some entries link and for another
 * release, and the two hosts that own CSS loading (Vite's delivery `load`, the webpack CSS loader's bridge). Plain
 * PostCSS has no hook into the bundle's CSS imports: it keeps the library's CSS (a documented limit), so it has no case.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { describe, expect, test, vi } from 'vitest'
import {
    LibraryCss,
    type LinkedPackage,
    precompiledMarkerOf,
} from '../library_css.ts'
import type {
    HostEntryRevision,
    HostSession,
    HostSessionRevision,
} from '../session_port.ts'
import { CssRoutes } from '../vite/routing.ts'
import { DeliveryPlugin, type TxServing } from '../vite/serving.ts'
import { TxVitePlugin } from '../vite/vite_plugin.ts'
import { WebpackSessionHost } from '../webpack/session_host.ts'

const UI: LinkedPackage = {
    name: '@acme/ui',
    version: '1.2.3',
    root: '/app/node_modules/@acme/ui',
}

const linking = (
    entries: Readonly<Record<string, readonly LinkedPackage[]>>
) => ({
    linkedPackages: () => new Map(Object.entries(entries)),
})

/** A library's `dist/` with a marked foundation and its companion, as the precompiled target of `tx package` writes them. */
function library(): { foundation: string; module: string; companion: string } {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'tx-library-css-'))
    const companion = path.join(dist, 'foundation.authored.css')
    fs.writeFileSync(companion, '@font-face { font-family: Acme; }\n')
    const foundation = path.join(dist, 'foundation.css')
    fs.writeFileSync(
        foundation,
        '/*! tx-precompiled @acme/ui@1.2.3 authored=foundation.authored.css */\n*{margin:0}\n'
    )
    const module = path.join(dist, 'button.css')
    fs.writeFileSync(
        module,
        '/*! tx-precompiled @acme/ui@1.2.3 */\n.bg-brand{color:red}\n'
    )
    return { foundation, module, companion }
}

const read = (file: string) => fs.readFileSync(file, 'utf8')

function refusal(decide: () => unknown): TxError {
    let caught: unknown = null
    try {
        decide()
    } catch (error) {
        caught = error
    }
    expect(caught).toBeInstanceOf(TxError)
    return caught as TxError
}

describe('the precompiled marker', () => {
    test('names a scoped package, its version and its companion; any other CSS has none', () => {
        expect(
            precompiledMarkerOf(
                '/*! tx-precompiled @acme/ui@1.2.3-beta.1 authored=foundation.authored.css */\n.a{}'
            )
        ).toEqual({
            name: '@acme/ui',
            version: '1.2.3-beta.1',
            authored: 'foundation.authored.css',
        })
        expect(precompiledMarkerOf('/*! tx-precompiled ui@2.0.0 */')).toEqual({
            name: 'ui',
            version: '2.0.0',
            authored: null,
        })
        for (const css of [
            '.a{}',
            '\n/*! tx-precompiled ui@2.0.0 */',
            '/* tx-precompiled ui@2.0.0 */',
        ])
            expect(precompiledMarkerOf(css)).toBeNull()
    })
})

describe('replace or keep', () => {
    test('linked by every entry: the companion when the marker names one, else nothing', () => {
        const files = library()
        const css = new LibraryCss(linking({ app: [UI], admin: [UI] }))
        expect(css.decide(files.foundation, read(files.foundation))).toEqual({
            kind: 'replace',
            css: '@font-face { font-family: Acme; }\n',
            companion: files.companion,
        })
        expect(css.decide(files.module, read(files.module))).toEqual({
            kind: 'replace',
            css: '',
            companion: null,
        })
    })

    test('unmarked CSS, and CSS of a package no entry links, are kept', () => {
        const files = library()
        const css = new LibraryCss(linking({ app: [], admin: [] }))
        expect(css.decide(files.module, read(files.module))).toEqual({
            kind: 'keep',
        })
        expect(
            new LibraryCss(linking({ app: [UI] })).decide(
                '/app/src/app.css',
                '.a{}'
            )
        ).toEqual({ kind: 'keep' })
    })

    test('linked by some entries only: TX1602 naming both sets', () => {
        const files = library()
        const error = refusal(() =>
            new LibraryCss(linking({ app: [UI], admin: [] })).decide(
                files.module,
                read(files.module)
            )
        )
        expect(error.diagnostic.code).toBe('TX1602')
        expect(error.diagnostic.message).toMatch(
            /@acme\/ui@1\.2\.3, which the entries app link and admin do not/u
        )
    })

    test('another release than the linked one, or a missing companion: TX1602', () => {
        const files = library()
        const older = { ...UI, version: '1.2.2' }
        expect(
            refusal(() =>
                new LibraryCss(linking({ app: [older] })).decide(
                    files.module,
                    read(files.module)
                )
            ).diagnostic.message
        ).toMatch(/the build links @acme\/ui@1\.2\.2: .*different releases/u)
        fs.rmSync(files.companion)
        expect(
            refusal(() =>
                new LibraryCss(linking({ app: [UI] })).decide(
                    files.foundation,
                    read(files.foundation)
                )
            ).diagnostic.message
        ).toMatch(/does not ship/u)
        expect(
            refusal(() =>
                new LibraryCss(linking({ app: [UI] })).decide(
                    files.foundation,
                    '/*! tx-precompiled @acme/ui@1.2.3 authored=../../secret.css */'
                )
            ).diagnostic.code
        ).toBe('TX1602')
    })
})

/** The delivery plugin's `load`, called as Vite calls it, with a context that records watched files. */
const loadOf = (serving: TxServing) =>
    new DeliveryPlugin('tailwind-x:css', serving).plugin().load as unknown as (
        this: { addWatchFile(file: string): void },
        id: string
    ) => Promise<{ code: string } | null>

function revisionOf(
    entries: Readonly<Record<string, readonly LinkedPackage[]>>
): HostSessionRevision {
    return {
        entries: new Map(
            Object.entries(entries).map(
                ([id, packages]): [string, HostEntryRevision] => [
                    id,
                    {
                        spec: {
                            id,
                            css: `/app/${id}.css`,
                            output: `/dist/${id}.css`,
                        },
                        texts: new Map(),
                        inputs: new Set(),
                        links: new Map(),
                        candidates: [],
                        css: '',
                        tailwind: { version: '4.3.5' },
                        linked: { packages },
                        diagnostics: [],
                        program: { files: new Map() },
                    },
                ]
            )
        ),
        diagnostics: [],
        stages: [],
        wallMs: 0,
    }
}

describe('webpack library cache values', () => {
    const kit = { name: '@acme/kit', version: '1.0.0', root: '/lib1' }
    const next = { ...kit, version: '2.0.0', root: '/lib2' }
    const host = new WebpackSessionHost(
        { config: 'tx.config.ts' },
        async () => {
            throw new Error('session not needed')
        }
    )
    const value = (
        entries: Readonly<Record<string, readonly LinkedPackage[]>>
    ) => host.libraryVersion(revisionOf(entries), kit.name)

    test('distinguishes a second linked release of the same package within one entry', () => {
        expect(value({ app: [kit] })).not.toBe(value({ app: [kit, next] }))
    })

    test('is canonical across entry order, linked record order and duplicate versions', () => {
        expect(value({ app: [kit, next], admin: [kit] })).toBe(
            value({ admin: [kit], app: [next, kit, kit] })
        )
    })

    test('tracks entry coverage and ignores unrelated package records', () => {
        expect(value({ app: [kit], admin: [] })).not.toBe(
            value({ app: [kit], admin: [kit] })
        )
        expect(value({ app: [kit] })).not.toBe(value({ app: [kit], admin: [] }))
        expect(value({ app: [kit], admin: [] })).not.toBe(
            value({ app: [kit], dashboard: [] })
        )
        expect(value({ app: [kit, UI] })).toBe(value({ app: [kit] }))
        expect(value({ app: [UI], admin: [] })).toBe('none')
        expect(host.libraryVersion(null, kit.name)).toBe('none')
    })
})

describe('the hosts', () => {
    test('unrelated module and asset loads do not await the CSS serving or project its routes', async () => {
        let routeReads = 0
        const revision = {
            entries: new Map(),
            diagnostics: [],
            stages: [],
            wallMs: 0,
        }
        const session: HostSession = {
            root: '/app',
            config: { file: '/app/tx.config.ts' },
            generatedRoot: '/app/.tx',
            current: revision,
            rejected: null,
            apply: async () => revision,
            renderTypes: async () => {},
            afterCommit: async () => {},
            configuredEntries: () => {
                routeReads++
                return Array.from({ length: 10 }, (_, index) => ({
                    id: `entry-${index}`,
                    css: `/app/src/entry-${index}.pcss`,
                }))
            },
            watchPlan: () => ({ files: [], contexts: [] }),
            transform: () => null,
            css: (entry) => `/* ${entry} */`,
            dispose: async () => {},
        }
        const serving = new TxVitePlugin({}, async () => session)
        const ready = vi.spyOn(serving, 'ready')
        const load = loadOf(serving)
        const context = { addWatchFile: () => {} }
        const unrelated = async () => {
            for (let index = 0; index < 1000; index++)
                expect(
                    await load.call(context, `/app/src/asset-${index}.js`)
                ).toBeNull()
        }
        await unrelated()
        expect(ready).not.toHaveBeenCalled()
        expect(routeReads).toBe(0)
        for (const query of ['', '?direct'])
            expect(
                await load.call(context, '/app/src/entry-9.pcss' + query)
            ).toEqual({
                code: '/* entry-9 */',
                map: null,
            })
        await unrelated()
        expect(ready).toHaveBeenCalledTimes(2)
        expect(routeReads).toBe(1)
    })

    test("Vite's delivery load serves the replacement and watches the companion", async () => {
        const files = library()
        const watched: string[] = []
        const routes = new CssRoutes([
            { entryId: 'app', cssEntry: '/app/src/app.css' },
        ])
        const serving: TxServing = {
            ready: async () => {},
            entryOfCssFile: (file) => routes.entryOf(file),
            css: () => '/* entry */',
            libraryCss: (file) =>
                new LibraryCss(linking({ app: [UI] })).decide(file, read(file)),
        }
        const load = loadOf(serving)
        const context = { addWatchFile: (file: string) => watched.push(file) }
        expect(await load.call(context, '/app/src/app.css')).toEqual({
            code: '/* entry */',
            map: null,
        })
        expect(await load.call(context, files.foundation)).toEqual({
            code: '@font-face { font-family: Acme; }\n',
            map: null,
        })
        expect(watched).toEqual([files.companion])
        expect(await load.call(context, `${files.module}?inline`)).toBeNull()
        // A Frame's serving has no linked packages: every other file is kept.
        const { libraryCss: _, ...frame } = serving
        expect(await loadOf(frame).call(context, files.module)).toBeNull()
    })

    test("webpack's CSS loader bridge replaces it, with the companion as a dependency", async () => {
        const files = library()
        const session = {
            root: '/app',
            config: { file: '/app/tx.config.ts' },
            current: {
                entries: new Map([
                    [
                        'app',
                        {
                            spec: { css: '/app/src/app.css' },
                            linked: { packages: [UI] },
                            texts: new Map(),
                            program: { files: new Map() },
                        },
                    ],
                ]),
            },
            configuredEntries: () => [],
            apply: async () => {},
            renderTypes: async () => {},
            dispose: async () => {},
            linkedPackages: () => new Map([['app', [UI]]]),
        } as unknown as HostSession
        const host = new WebpackSessionHost(
            { config: 'tx.config.ts' },
            async () => session
        )
        const holder = {}
        await host.begin(holder, null)
        expect(host.failure).toBeNull()
        expect(
            await host.library(files.foundation, read(files.foundation))
        ).toEqual({
            css: '@font-face { font-family: Acme; }\n',
            dependencies: [files.companion],
        })
        expect(host.libraryDecision(files.foundation)).toEqual({
            packageName: UI.name,
            value: host.libraryVersion(session.current, UI.name),
        })
        expect(host.libraryDecision(files.foundation)).toBeNull()
        expect(await host.library('/app/src/x.css', '.a{}')).toBeNull()
        expect(host.libraryDecision('/app/src/x.css')).toBeNull()
        await host.release(holder)
    })
})
