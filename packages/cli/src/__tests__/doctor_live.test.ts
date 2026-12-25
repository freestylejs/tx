/**
 * `tx doctor` through the real session on both Tailwind edges (live tier): Tailwind and Oxide as the
 * user-code host loads them, the config and entries, every supported host row, TX0009, and script-order advice that
 * the json carries only when there is some. A missing Tailwind is TX1402 and a missing Oxide TX1405, exit 1.
 * With Tailwind reachable only through `NODE_PATH` (what a pnpm bin shim exports), doctor and a build agree that
 * Tailwind is not installed.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Session } from '@tailwind-x/session'
import {
    type Edge,
    edgePackage,
    edgeProject,
    linkPackage,
    tempProject,
} from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const FILES = {
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: 'p-4' })\n`,
}

async function tx(args: readonly string[], cwd: string) {
    const out: string[] = []
    const err: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => err.push(text),
        },
        cwd,
        env: {},
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(args)
    return { code, out: out.join(''), err: err.join('') }
}

interface DoctorDocument {
    ok: boolean
    command: string
    config: string
    entries: string[]
    tailwind: { status: string; version?: string; reason?: string } | null
    oxide: { status: string; version?: string } | null
    hosts: { name: string; status: string; range: string }[] | null
    diagnostics: { code: string; severity: string }[]
    advice?: string[]
}

async function doctor(cwd: string) {
    const run = await tx(['doctor', '--format', 'json'], cwd)
    return { ...run, document: JSON.parse(run.out) as DoctorDocument }
}

const codes = (document: DoctorDocument) =>
    document.diagnostics.map((item) => `${item.code} ${item.severity}`)

for (const edge of EDGES)
    describe(`tx doctor on Tailwind ${edge}`, { timeout: 180_000 }, () => {
        test('a healthy project: Tailwind and Oxide found, every host row, no advice key; exit 0', async () => {
            const root = edgeProject(edge, FILES)
            const { code, document, err } = await doctor(root)
            assert.equal(code, 0, err)
            assert.equal(document.ok, true)
            assert.equal(document.command, 'doctor')
            assert.equal(document.config, 'tx.config.ts')
            assert.deepEqual(document.entries, ['app'])
            assert.deepEqual(document.tailwind?.status, 'found')
            assert.equal(document.tailwind?.version, edge)
            assert.equal(document.oxide?.status, 'found')
            assert.deepEqual(document.hosts?.map((host) => host.name).sort(), [
                'eslint',
                'next',
                'vite',
                'webpack',
            ])
            for (const host of document.hosts ?? [])
                assert.ok(
                    ['supported', 'unsupported', 'not installed'].includes(
                        host.status
                    ),
                    host.status
                )
            assert.deepEqual(document.diagnostics, [])
            assert.equal('advice' in document, false)
            const line = await tx(['doctor', '--format', 'line'], root)
            assert.equal(line.code, 0)
            assert.match(
                line.out,
                new RegExp(
                    `^tx doctor: tailwindcss ${edge.replaceAll('.', '[.]')} at `,
                    'mu'
                )
            )
            assert.match(
                line.out,
                /^tx doctor: config tx\.config\.ts, entries app$/mu
            )
            assert.match(line.out, /\ntx: ok\n$/u)
        })

        test('script-order advice and TX0009 are reported without failing', async () => {
            const root = edgeProject(edge, {
                ...FILES,
                'package.json':
                    '{ "private": true, "scripts": { "build": "tsc -b && vite build" } }\n',
                'tsconfig.json': '{ "include": ["src"] }\n',
            })
            const { code, document } = await doctor(root)
            assert.equal(code, 0)
            assert.deepEqual(document.advice, [
                'scripts.build runs tsc before tailwind-x prepares its types; likely needs: "tx prepare && tsc -b && vite build"',
            ])
            assert.deepEqual(codes(document), ['TX0009 warning'])
        })

        test('a missing Oxide is TX1405, exit 1', async () => {
            const root = edgeProject(edge, FILES)
            fs.rmSync(path.join(root, 'node_modules/@tailwindcss/oxide'), {
                force: true,
                recursive: true,
            })
            const { code, document } = await doctor(root)
            assert.equal(code, 1)
            assert.equal(document.ok, false)
            assert.equal(document.tailwind?.status, 'found')
            assert.equal(document.oxide?.status, 'failed')
            assert.deepEqual(codes(document), ['TX1405 error'])
        })
    })

describe('tx doctor without Tailwind', { timeout: 180_000 }, () => {
    test('a missing Tailwind is TX1402, exit 1', async () => {
        const root = tempProject(FILES)
        const { code, document } = await doctor(root)
        assert.equal(code, 1)
        assert.equal(document.tailwind?.status, 'failed')
        assert.ok(
            codes(document).includes('TX1402 error'),
            codes(document).join()
        )
    })

    test('Tailwind reachable only through NODE_PATH is not installed, for doctor and for a build alike', async () => {
        const root = tempProject(FILES)
        // What a pnpm bin shim exports: a directory holding Tailwind and Oxide, outside the project's node_modules.
        const store = tempProject({})
        for (const name of ['tailwindcss', '@tailwindcss/oxide'])
            linkPackage(store, name, edgePackage('4.3.5', name))
        const previous = process.env.NODE_PATH
        process.env.NODE_PATH = path.join(store, 'node_modules')
        try {
            const { code, document } = await doctor(root)
            assert.equal(code, 1)
            assert.equal(document.tailwind?.status, 'failed')
            assert.ok(
                codes(document).includes('TX1402 error'),
                codes(document).join()
            )
            const build = await tx(['build', '--format', 'line'], root)
            assert.equal(build.code, 1)
            assert.match(build.out, /error TX1402: /u)
        } finally {
            if (previous === undefined) delete process.env.NODE_PATH
            else process.env.NODE_PATH = previous
        }
    })

    test('a missing config is TX0001, exit 1, with no environment', async () => {
        const { code, document } = await doctor(tempProject({}))
        assert.equal(code, 1)
        assert.equal(document.tailwind, null)
        assert.equal(document.hosts, null)
        assert.deepEqual(codes(document), ['TX0001 error'])
    })
})
