/**
 * One entry's precompiled files and the package around them, over Tailwind builds recorded from
 * both edges: the marked foundation (with the layers modules declare early), each module's marked additive CSS, the
 * JavaScript with its CSS imports, the authored companion, `tx-build.json` routes with digests, TX1905 for a non-additive module and TX1906.
 */
import { sha256 } from '@tailwind-x/model'
import { parse } from 'postcss'
import type { Edge } from '@tailwind-x/testkit'
import { describe, expect, test } from 'vitest'
import {
    type PrecompiledEntryInput,
    PrecompiledEntryWriter,
} from '../package/precompiled/precompiled_entry.ts'
import { PrecompiledPackager } from '../package/precompiled/precompiled_packager.ts'
import { OxcTypeStripper } from '../package/precompiled/type_stripper.ts'
import { RECORDED_EDGES, recorded } from './support/tailwind_css.ts'

const writer = new PrecompiledEntryWriter(
    (css) => parse(css),
    new OxcTypeStripper()
)
const identity = { name: '@acme/ui', version: '1.2.3' }
const MARKER = '/*! tx-precompiled @acme/ui@1.2.3 */\n'

const CARD = `import { mergeAssignments } from '@tailwind-x/runtime/merge'\nexport const card = (on: boolean) => mergeAssignments(on ? 'p-6' : '')\n`
const LABEL = `import { card } from './card.js'\nexport const label: string = 'plain'\nexport { card }\n`

/** An entry whose `css()` answers with a recorded build per candidate set. */
function entry(
    edge: Edge,
    builds: Record<string, string>
): PrecompiledEntryInput {
    return {
        entryId: 'app',
        identity,
        authoredCss: async () => ({ css: '', tokenReads: [] }),
        modules: [
            {
                moduleId: 'src/label.ts',
                candidates: [],
                code: LABEL,
                resolved: new Map([['./card.js', 'src/card.ts']]),
            },
            {
                moduleId: 'src/card.ts',
                candidates: ['p-6'],
                code: CARD,
                resolved: new Map([['@tailwind-x/runtime/merge', null]]),
            },
        ],
        css: async (candidates) => {
            const css = builds[candidates.join(' ')]
            if (css === undefined)
                throw new Error(`no recorded build for ${candidates.join(' ')}`)
            return recorded(edge, css)
        },
    }
}

for (const edge of RECORDED_EDGES)
    describe(`precompiled entry on Tailwind ${edge}`, () => {
        test('the files: marked foundation, marked module CSS, JavaScript importing it, routes with digests', async () => {
            const written = await writer.write(
                entry(edge, { '': 'foundation', 'p-6': 'module-small' })
            )
            expect(written.diagnostics).toEqual([])
            expect([...written.files.keys()].sort()).toEqual([
                'foundation.css',
                'src/card.css',
                'src/card.js',
                'src/label.js',
            ])
            const foundation = written.files.get('foundation.css')!
            const card = written.files.get('src/card.css')!
            expect(foundation.startsWith(MARKER)).toBe(true)
            expect(card.startsWith(MARKER)).toBe(true)
            expect(card).toMatch(/\.p-6/u)
            expect(card).not.toMatch(/box-sizing/u)
            expect(written.files.get('src/card.js')).toBe(
                `import "../foundation.css";\nimport "./card.css";\nimport { mergeAssignments } from "@tailwind-x/runtime/merge";\nexport const card = (on) => mergeAssignments(on ? "p-6" : "");\n`
            )
            expect(written.files.get('src/label.js')).toBe(
                `import { card } from "./card.js";\nexport const label = "plain";\nexport { card };\n`
            )
            expect(written.route).toEqual({
                foundation: {
                    css: 'foundation.css',
                    cssDigest: sha256(foundation),
                },
                modules: [
                    {
                        moduleId: 'src/card.ts',
                        js: 'src/card.js',
                        jsDigest: sha256(written.files.get('src/card.js')!),
                        css: 'src/card.css',
                        cssDigest: sha256(card),
                    },
                    {
                        moduleId: 'src/label.ts',
                        js: 'src/label.js',
                        jsDigest: sha256(written.files.get('src/label.js')!),
                    },
                ],
            })
            expect([...written.packages]).toEqual(['@tailwind-x/runtime/merge'])
        })

        test('a module Tailwind orders before an authored foundation utility is TX1905 naming it', async () => {
            const written = await writer.write(
                entry(edge, {
                    '': 'authored-foundation',
                    'p-6': 'authored-module',
                })
            )
            expect(
                written.diagnostics.map((item) => [
                    item.code,
                    item.details?.module,
                ])
            ).toEqual([['TX1905', 'src/card.ts']])
        })
    })

describe('the precompiled package', () => {
    const packager = new PrecompiledPackager(writer)
    const builds = { '': 'foundation', 'p-6': 'module-small' }

    test('files under .tx-source/<entry>/, tx-build.json, the owned subtree and the pretty route', async () => {
        const result = await packager.package(
            [entry('4.3.5', builds)],
            identity,
            {
                dependencies: { '@tailwind-x/runtime': '^1.0.0' },
                peerDependencies: {},
            },
            'dist'
        )
        expect(result.diagnostics).toEqual([])
        expect(result.owned).toEqual(['.tx-source/app'])
        expect([...result.files.keys()].sort()).toEqual([
            '.tx-source/app/foundation.css',
            '.tx-source/app/src/card.css',
            '.tx-source/app/src/card.js',
            '.tx-source/app/src/label.js',
            'tx-build.json',
        ])
        const build = JSON.parse(result.files.get('tx-build.json') as string)
        expect(build).toMatchObject({
            format: 1,
            txAbi: 1,
            target: 'precompiled',
            package: identity,
            entries: [
                {
                    directory: '.tx-source/app',
                    foundation: { css: 'foundation.css' },
                },
            ],
        })
        expect(result.packaged).toEqual([
            {
                entry: 'app',
                digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/u),
                path: 'dist/.tx-source/app',
            },
        ])
    })

    test('runtime imports without @tailwind-x/runtime in dependencies or peerDependencies are TX1906', async () => {
        const undeclared = await packager.package(
            [entry('4.3.5', builds)],
            identity,
            { dependencies: {}, peerDependencies: {} },
            'dist'
        )
        expect(undeclared.diagnostics.map((item) => item.code)).toEqual([
            'TX1906',
        ])
        const peer = await packager.package(
            [entry('4.3.5', builds)],
            identity,
            {
                dependencies: {},
                peerDependencies: { '@tailwind-x/runtime': '^1.0.0' },
            },
            'dist'
        )
        expect(peer.diagnostics).toEqual([])
    })
})

describe('the authored companion', () => {
    test('when there is one, the foundation names it and tx-build.json routes it', async () => {
        const base = recorded('4.3.5', 'foundation')
        const written = await writer.write({
            ...entry('4.3.5', { '': 'foundation', 'p-6': 'module-small' }),
            authoredCss: async () => ({
                css: '@layer components {\n  .btn {\n    padding: 1rem;\n  }\n}\n',
                tokenReads: [],
            }),
            css: async (candidates) =>
                `${candidates.length === 0 ? base : recorded('4.3.5', 'module-small')}@layer components {\n  .btn {\n    padding: 1rem;\n  }\n}\n`,
        })
        expect(written.files.get('foundation.css')!.split('\n')[0]).toBe(
            '/*! tx-precompiled @acme/ui@1.2.3 authored=foundation.authored.css */'
        )
        const authored = written.files.get('foundation.authored.css')!
        expect(authored).toBe(
            '@layer components {\n  .btn {\n    padding: 1rem;\n  }\n}\n'
        )
        expect(written.route.foundation?.authored).toEqual({
            css: 'foundation.authored.css',
            cssDigest: sha256(authored),
        })
    })
})
