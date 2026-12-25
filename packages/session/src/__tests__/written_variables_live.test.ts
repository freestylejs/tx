/**
 * Live tier: a variable the Tailwind child writes itself is its own state, not an input (architecture §6 reload), on both
 * Tailwind edges. A plugin that loads `.env` with `import "dotenv/config"`, a legacy JavaScript config through
 * `@config` that calls `require("dotenv").config()`, and a plugin using Node's own `process.loadEnvFile()` (which
 * reads the file natively) build at start and at every apply with the value `.env` gives; an edit of `.env` rebuilds
 * the entry; a value the session's environment already has wins, as dotenv leaves a set variable alone; and a source
 * proposal whose matcher reads the variable builds, equal to the apply of its batch.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const BRAND = 'TX_WRITTEN_BRAND'

/** dotenv's contract, as far as these projects use it: `.env`'s `KEY=value` lines, set where the environment has none. */
const DOTENV = {
    'node_modules/dotenv/package.json': JSON.stringify({
        name: 'dotenv',
        version: '0.0.0-fixture',
        main: './lib/main.js',
        exports: { '.': './lib/main.js', './config': './config.js' },
    }),
    'node_modules/dotenv/lib/main.js': `const fs = require('node:fs')
const path = require('node:path')
function config(options = {}) {
    const file = options.path ?? path.resolve(process.cwd(), '.env')
    const parsed = {}
    for (const line of fs.readFileSync(file, 'utf8').split('\\n')) {
        const match = /^\\s*([\\w.-]+)\\s*=\\s*(.*?)\\s*$/.exec(line)
        if (match !== null) parsed[match[1]] = match[2]
    }
    for (const [key, value] of Object.entries(parsed))
        if (!Object.prototype.hasOwnProperty.call(process.env, key)) process.env[key] = value
    return { parsed }
}
module.exports = { config }
`,
    'node_modules/dotenv/config.js': "require('./lib/main.js').config()\n",
}

const CONFIG = `export default { entries: { app: { css: './app.css', include: ['./app.ts'], output: './dist/app.css' } } }\n`

const envOf = (color: string) => `${BRAND}=${color}\n`

/** A plugin that loads `.env` and reads the variable while it loads. */
const AT_LOAD = {
    'app.css': '@import "tailwindcss";\n@plugin "./brand.mjs";\n',
    'brand.mjs': `import 'dotenv/config'
const brand = process.env.${BRAND} ?? 'red'
export default { handler({ addUtilities }) { addUtilities({ '.brand-ink': { color: brand } }) } }
`,
    'app.ts': 'export const className = "brand-ink"\n',
}

/** A plugin that loads `.env` with Node's own loader, which reads the file natively. */
const NODE_LOADER = {
    'app.css': '@import "tailwindcss";\n@plugin "./brand.mjs";\n',
    'brand.mjs': `process.loadEnvFile()
const brand = process.env.${BRAND} ?? 'red'
export default { handler({ addUtilities }) { addUtilities({ '.brand-ink': { color: brand } }) } }
`,
    'app.ts': 'export const className = "brand-ink"\n',
}

/** A Tailwind v3 config through `@config` that loads `.env` itself. */
const LEGACY = {
    'app.css': '@import "tailwindcss";\n@config "./tailwind.config.cjs";\n',
    'tailwind.config.cjs': `require('dotenv').config()
module.exports = { theme: { extend: { colors: { brand: process.env.${BRAND} || 'red' } } } }
`,
    'app.ts': 'export const className = "text-brand"\n',
}

/** A plugin that loads `.env` and reads the variable while an `ink-x` class compiles. */
const IN_MATCHER = {
    'app.css': '@import "tailwindcss";\n@plugin "./brand.mjs";\n',
    'brand.mjs': `import 'dotenv/config'
export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => ({ 'text-decoration-color': process.env.${BRAND} ?? 'red' }) }, { values: {} }) } }
`,
    'app.ts': 'export const className = "ink-x-[1]"\n',
}

function projectOf(edge: Edge, files: Record<string, string>, color: string) {
    return fs.realpathSync(
        edgeProject(edge, {
            'tx.config.ts': CONFIG,
            '.env': envOf(color),
            ...DOTENV,
            ...files,
        })
    )
}

function sessionOf(root: string) {
    const session = createDevelopmentBuildSession({
        rootDirectory: root,
        config: { kind: 'file', file: 'tx.config.ts' },
    })
    const committed = () => session.current().entries.get('app')!.artifacts.css
    return { session, committed }
}

for (const edge of EDGES)
    describe(`a variable the Tailwind child writes on Tailwind ${edge}`, () => {
        test('a plugin loading .env with dotenv builds at start and at every apply; an edit of .env rebuilds', async () => {
            delete process.env[BRAND]
            const root = projectOf(edge, AT_LOAD, 'blue')
            const { session, committed } = sessionOf(root)
            try {
                await session.start()
                assert.match(committed(), /\.brand-ink\s*\{\s*color: blue/u)
                const source = path.join(root, 'app.ts')
                fs.writeFileSync(
                    source,
                    'export const className = "brand-ink"\n// edited\n'
                )
                await session.apply({
                    changes: [{ kind: 'update', file: source }],
                })
                assert.match(committed(), /\.brand-ink\s*\{\s*color: blue/u)
                const env = path.join(root, '.env')
                fs.writeFileSync(env, envOf('green'))
                await session.apply({
                    changes: [{ kind: 'update', file: env }],
                })
                assert.match(committed(), /\.brand-ink\s*\{\s*color: green/u)
                const answer = await session.candidates('app', {
                    kinds: ['classify'],
                    candidates: ['brand-ink'],
                })
                assert.match(
                    answer.results.classify[0]?.css ?? '',
                    /color: green/u
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test("a plugin loading .env with Node's process.loadEnvFile builds with its value; an edit of .env rebuilds", async () => {
            delete process.env[BRAND]
            const root = projectOf(edge, NODE_LOADER, 'blue')
            const { session, committed } = sessionOf(root)
            try {
                await session.start()
                assert.match(committed(), /\.brand-ink\s*\{\s*color: blue/u)
                const env = path.join(root, '.env')
                fs.writeFileSync(env, envOf('green'))
                await session.apply({
                    changes: [{ kind: 'update', file: env }],
                })
                assert.match(committed(), /\.brand-ink\s*\{\s*color: green/u)
                const answer = await session.candidates('app', {
                    kinds: ['classify'],
                    candidates: ['brand-ink'],
                })
                assert.match(
                    answer.results.classify[0]?.css ?? '',
                    /color: green/u
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test('a legacy config through @config loading .env with dotenv builds with its value', async () => {
            delete process.env[BRAND]
            const root = projectOf(edge, LEGACY, 'blue')
            const { session, committed } = sessionOf(root)
            try {
                await session.start()
                assert.match(committed(), /\.text-brand\s*\{\s*color: blue/u)
                const env = path.join(root, '.env')
                fs.writeFileSync(env, envOf('green'))
                await session.apply({
                    changes: [{ kind: 'update', file: env }],
                })
                assert.match(committed(), /\.text-brand\s*\{\s*color: green/u)
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test("a value the session's environment has wins over .env, as dotenv leaves it alone", async () => {
            process.env[BRAND] = 'purple'
            const root = projectOf(edge, AT_LOAD, 'blue')
            const { session, committed } = sessionOf(root)
            try {
                await session.start()
                assert.match(committed(), /\.brand-ink\s*\{\s*color: purple/u)
            } finally {
                delete process.env[BRAND]
                await session.dispose()
            }
        }, 240_000)

        test('a source proposal whose matcher reads the variable builds, equal to the apply of its batch', async () => {
            delete process.env[BRAND]
            const root = projectOf(edge, IN_MATCHER, 'blue')
            const { session, committed } = sessionOf(root)
            try {
                await session.start()
                const file = path.join(root, 'app.ts')
                const source = 'export const className = "ink-x-[2]"\n'
                const proposal = await session.propose({
                    changes: [{ kind: 'update', file, source }],
                })
                assert.equal(
                    proposal.kind,
                    'proposed',
                    JSON.stringify(proposal)
                )
                const css =
                    proposal.kind === 'proposed' ? proposal.css('app') : ''
                assert.match(
                    css,
                    /\.ink-x-\\\[2\\\]\s*\{\s*text-decoration-color: blue/u
                )
                fs.writeFileSync(file, source)
                await session.apply({ changes: [{ kind: 'update', file }] })
                assert.equal(committed(), css)
            } finally {
                await session.dispose()
            }
        }, 240_000)
    })
