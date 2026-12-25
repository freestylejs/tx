/**
 * Live tier: `.tx/` types through the real session and children on the Tailwind edges (architecture §3.2 prepare, §8; I8,
 * I9, I11 subsets). Prepare writes the entry and catalogue layers; a second prepare rewrites nothing; a configured
 * entry left out of `--entry` keeps its types; an entry removed from the config loses them; two roots give identical
 * bytes; a build's committed revision renders the same types; and a project type-checks against them.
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

const entriesConfig = (ids: readonly string[]) =>
    `export default {
    defaultEntry: 'app',
    entries: {
${ids
    .map(
        (id) =>
            `        ${id}: { css: './src/${id}.css', include: ['./src/${id}/**/*.ts'], output: './dist/${id}.css' },`
    )
    .join('\n')}
    },
}
`

function projectOn(edge: Edge): string {
    return edgeProject(edge, {
        'package.json': '{ "name": "@acme/web", "version": "1.0.0" }\n',
        'tx.config.ts': entriesConfig(['app', 'admin']),
        'src/app.css': '@import "tailwindcss";\n',
        'src/admin.css':
            '@import "tailwindcss";\n@theme { --color-brand: #123456; }\n',
        'src/app/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: 'p-4' })\n`,
        'src/admin/panel.ts': `import { tx } from '@tailwind-x/core/entries/admin'\n\nexport const panel = tx.style({ backgroundColor: 'bg-brand' })\n`,
        '.tx/notes.txt': 'not generated\n',
    })
}

/** Every file under the generated root: its bytes and mtime, by project-relative path. */
function generated(root: string): Map<string, { text: string; mtime: number }> {
    const out = new Map<string, { text: string; mtime: number }>()
    const directory = path.join(root, '.tx')
    for (const file of fs.readdirSync(directory, { recursive: true })) {
        const full = path.join(directory, String(file))
        if (!fs.statSync(full).isFile()) continue
        out.set(path.relative(root, full).split(path.sep).join('/'), {
            text: fs.readFileSync(full, 'utf8'),
            mtime: fs.statSync(full).mtimeMs,
        })
    }
    return out
}

const textsOf = (files: ReturnType<typeof generated>) =>
    new Map([...files].map(([file, { text }]) => [file, text]))

async function prepare(root: string, entries?: readonly string[]) {
    const session = await Session.start({
        root,
        ...(entries ? { entries } : {}),
    })
    try {
        return await session.prepare()
    } finally {
        await session.dispose()
    }
}

/** TypeScript's diagnostics for `cases` in `root`, with `.tx/env.d.ts` and the facade sources. */
function typeCheck(root: string, cases: Record<string, string>): string[] {
    for (const [file, text] of Object.entries(cases))
        fs.writeFileSync(path.join(root, file), text)
    const program = ts.createProgram(
        [
            ...Object.keys(cases).map((file) => path.join(root, file)),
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
        const text = ts.flattenDiagnosticMessageText(
            diagnostic.messageText,
            '\n'
        )
        if (!diagnostic.file || diagnostic.start === undefined) return text
        const { line } = diagnostic.file.getLineAndCharacterOfPosition(
            diagnostic.start
        )
        return `${path.relative(root, diagnostic.file.fileName)}:${line + 1}: ${text}`
    })
}

for (const edge of EDGES)
    describe(`.tx/ types on Tailwind ${edge}`, () => {
        test('prepare writes both layers; a second prepare rewrites nothing; --entry keeps the others; a removed entry goes', async () => {
            const root = projectOn(edge)
            const first = await prepare(root)
            assert.deepEqual(first.entries, ['admin', 'app'])
            assert.equal(first.removed.length, 0)
            assert.ok(
                first.stages.some(
                    (stage) => stage.notes.catalogue === 'rendered'
                ),
                'the first prepare renders the catalogue layer'
            )
            assert.equal(fs.existsSync(path.join(root, 'dist')), false)
            const files = generated(root)
            const env = files.get('.tx/env.d.ts')!.text
            assert.match(env, /readonly entryId: "app";/u)
            assert.match(env, /readonly origin: "@acme\/web@1\.0\.0";/u)
            assert.match(env, /readonly "admin": /u)
            assert.ok(files.has('.tx/types/entries.d.ts'))
            assert.ok(files.has('.tx/types/app/schema.d.ts'))
            assert.ok(files.has('.tx/types/admin/schema.d.ts'))
            assert.equal(files.get('.tx/notes.txt')!.text, 'not generated\n')
            const catalogues = new Set(
                [...files.keys()]
                    .filter((file) => file.startsWith('.tx/types/catalogue/'))
                    .map((file) => file.split('/')[3])
            )
            assert.equal(catalogues.size, 2, 'two states, two catalogues')

            const second = await prepare(root)
            assert.equal(second.written.length, 0)
            assert.ok(
                second.stages.some(
                    (stage) => stage.notes.catalogue === 'store'
                ),
                'a fresh process reads the catalogue layer from the store'
            )
            assert.deepEqual(generated(root), files)

            const only = await prepare(root, ['admin'])
            assert.deepEqual(only.entries, ['admin', 'app'])
            assert.deepEqual(only.written, [])
            assert.deepEqual(generated(root), files)

            fs.writeFileSync(
                path.join(root, 'tx.config.ts'),
                entriesConfig(['app'])
            )
            const fewer = await prepare(root)
            assert.deepEqual(fewer.entries, ['app'])
            const after = generated(root)
            assert.equal(after.has('.tx/types/admin/schema.d.ts'), false)
            assert.equal(
                fs.existsSync(path.join(root, '.tx/types/admin')),
                false
            )
            assert.ok(fewer.removed.length >= 4, fewer.removed.join('\n'))
            assert.doesNotMatch(after.get('.tx/env.d.ts')!.text, /"admin"/u)
            assert.equal(after.get('.tx/notes.txt')!.text, 'not generated\n')
        }, 240_000)

        test("two roots give identical bytes, and a build's revision renders the same types", async () => {
            const one = projectOn(edge)
            const two = projectOn(edge)
            await prepare(one)
            const session = await Session.start({ root: two, store: 'bypass' })
            try {
                const revision = await session.build()
                await session.commit(revision)
                await session.renderTypes()
            } finally {
                await session.dispose()
            }
            assert.notEqual(one, two)
            const built = textsOf(generated(two))
            // A commit that writes CSS records its outputs beside the types.
            const records = [...built.keys()].filter((file) =>
                /^\.tx\/\.internal\/outputs\.[0-9a-f]{16}\.json$/u.test(file)
            )
            assert.equal(records.length, 1)
            for (const record of records) built.delete(record)
            assert.deepEqual(built, textsOf(generated(one)))
        }, 240_000)
    })

describe('a project type-checks against its prepared types (I8 subset)', () => {
    test('each entry takes its own classes; the wrong entry, key or class is an error', async () => {
        const root = projectOn('4.3.5')
        await prepare(root)
        const diagnostics = typeCheck(root, {
            'src/check.ts': `import { tx } from '@tailwind-x/core'
import { tx as admin } from '@tailwind-x/core/entries/admin'

export const card = tx.style({ padding: ['p-4', 'md:p-6'], $hover: { color: 'text-white' } })
export const panel = admin.style({ backgroundColor: 'bg-brand/50' })
export const name: string = tx.className(card)
// @ts-expect-error bg-brand is admin's: app's Tailwind has no brand color
tx.style({ backgroundColor: 'bg-brand' })
// @ts-expect-error a class of another key
admin.style({ padding: 'bg-brand' })
// @ts-expect-error a class Tailwind does not have
tx.style({ padding: 'p-nope' })
`,
        })
        assert.deepEqual(diagnostics, [])
    }, 240_000)
})
