// The packed-library check: in an installed consumer of the two tarballs, the consumer's own `tx package` writes a
// library (linked and precompiled targets), the library is packed and installed as a tarball, and a linked app and a
// TX-free app consume it. The check covers named-import selection, the refusal of a tampered shard (TX1601), the
// session's live and literal folds, and Chromium parity of both apps with Tailwind's own build.
// `PackedLibraryCheck` runs its commands through the `run(command, args, cwd)` and `spawn(command, args, cwd)` of the
// object it is given (`scripts/packed/library.mjs`).
import assert from 'node:assert/strict'
import {
    mkdirSync,
    readdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const NAME = '@acme/packed'

export class PackedLibraryCheck {
    #check

    constructor(check) {
        this.#check = check
    }

    #write(root, files) {
        for (const [file, text] of Object.entries(files)) {
            mkdirSync(join(root, file, '..'), { recursive: true })
            writeFileSync(join(root, file), text)
        }
    }

    #replace(file, text) {
        const temporary = `${file}.trial-tmp`
        writeFileSync(temporary, text)
        renameSync(temporary, file)
    }

    async verify(manager, consumer) {
        const runtimeVersion = JSON.parse(
            readFileSync(
                join(consumer, 'node_modules/@tailwind-x/runtime/package.json'),
                'utf8'
            )
        ).version
        const edge = JSON.parse(
            readFileSync(
                join(consumer, 'node_modules/tailwindcss/package.json'),
                'utf8'
            )
        ).version
        const library = join(consumer, 'library-producer')
        const bin = join(consumer, 'node_modules/.bin/tx')
        this.#write(library, {
            'package.json': JSON.stringify({
                name: NAME,
                version: '0.0.0',
                type: 'module',
                files: ['dist'],
                main: './dist/precompiled/.tx-source/app/src/index.js',
                txManifest: './dist/linked/app.txm',
                dependencies: { '@tailwind-x/runtime': runtimeVersion },
            }),
            'tx.config.ts': `export default { entries: { app: { css: './src/library.css', include: ['./src/**/*.ts'], output: './build/library.css' } }, package: { linked: './dist/linked', precompiled: './dist/precompiled' } }`,
            'src/library.css':
                '@import "tailwindcss";\n@theme { --color-acme: #abcdef; }\n@layer base { .packed-authored { border-top-width: 13px; color: var(--color-acme); } }\n',
            'src/card.ts': `import { tx, type TxStyleHandle } from '@tailwind-x/core'
const styles = tx.create({ base: { padding: 'p-6', color: 'text-red-500' } })
export const roomy = tx.style({ padding: 'p-10' })
export const card = (xstyle?: TxStyleHandle) => tx.className(styles.base, xstyle)
`,
            'src/extra.ts':
                "import { tx } from '@tailwind-x/core'\nconst style = tx.style({ margin: 'mb-9' })\nexport const extra = tx.className(style)\n",
            'src/index.ts':
                "export { card, roomy } from './card.js'\nexport { extra } from './extra.js'\n",
        })
        // Both targets, as the library's config names them, from one revision.
        this.#check.run(bin, ['package'], library)
        const pack = join(consumer, 'library-tarball')
        mkdirSync(pack)
        this.#check.run(manager, ['pack', '--pack-destination', pack], library)
        const tarball = readdirSync(pack).find((file) => file.endsWith('.tgz'))
        assert.ok(tarball, `${manager}: no library tarball`)
        const manifestFile = join(consumer, 'package.json')
        const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
        manifest.dependencies[NAME] = `file:${join(pack, tarball)}`
        writeFileSync(manifestFile, JSON.stringify(manifest))
        this.#check.run(
            manager,
            manager === 'pnpm'
                ? ['install', '--no-frozen-lockfile']
                : ['install'],
            consumer
        )
        const installed = join(consumer, 'node_modules', NAME)
        assert.notEqual(
            realpathSync(installed),
            realpathSync(library),
            'the consumer must use the installed tarball'
        )
        const indexFile = join(installed, 'dist/linked/app.txm')
        const index = JSON.parse(readFileSync(indexFile, 'utf8'))
        const shard = join(
            installed,
            'dist/linked',
            index.modules['src/card.ts'].file
        )
        const saved = readFileSync(shard, 'utf8')
        const linked = this.#app(consumer, 'linked')
        this.#check.run(bin, ['build'], linked)
        const before = readFileSync(join(linked, 'tx-build/app.css'), 'utf8')
        try {
            this.#replace(shard, saved.replace('p-6', 'p-7'))
            const refused = this.#check.spawn(bin, ['build'], linked)
            assert.equal(refused.status, 1, 'tampered packed shard must fail')
            assert.match(refused.stdout + refused.stderr, /TX1601/u)
            assert.equal(
                readFileSync(join(linked, 'tx-build/app.css'), 'utf8'),
                before
            )
        } finally {
            this.#replace(shard, saved)
        }
        this.#check.run(bin, ['build'], linked)
        const linkedCss = readFileSync(join(linked, 'tx-build/app.css'), 'utf8')
        assert.match(linkedCss, /\.p-6\s*\{/u)
        assert.doesNotMatch(
            linkedCss,
            /\.mb-9\s*\{/u,
            'a named import must not select the extra module'
        )
        this.#check.run(
            'node',
            [
                '--input-type=module',
                '-e',
                `
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createDevelopmentBuildSession } from '@tailwind-x/core/session'
const session = createDevelopmentBuildSession({ rootDirectory: process.cwd(), config: { kind: 'file', file: 'tx.config.ts' } })
try {
    await session.start()
    const request = { file: 'src/main.ts', source: readFileSync('src/main.ts', 'utf8'), sourceMap: false }
    const live = session.transform({ ...request, fold: 'live' })
    assert.ok(live && live.foldedCalls > 0)
    assert.deepEqual(live, session.transform({ ...request, fold: 'literal' }))
} finally { await session.dispose() }
`,
            ],
            linked
        )
        const free = this.#app(consumer, 'free')
        const { ChromiumWitness } =
            await import('../packages/testkit/src/browser.ts')
        const browser = await ChromiumWitness.launch()
        try {
            const raw = this.#reference(consumer)
            const elements = [
                { id: 'base', className: 'p-6 text-red-500' },
                { id: 'override', className: 'p-10 text-red-500' },
                { id: 'authored', className: 'packed-authored' },
            ]
            const properties = ['padding-top', 'color', 'border-top-width']
            const expected = await browser.computed(raw, elements, properties)
            for (const app of [linked, free]) {
                this.#check.run('node', ['build.mjs'], app)
                const css = readFileSync(join(app, 'out/main.css'), 'utf8')
                const { classes } = await import(
                    pathToFileURL(join(app, 'out/main.js')).href
                )
                assert.ok(
                    !classes.override.split(' ').includes('p-6'),
                    'xstyle must replace padding'
                )
                const rendered = await browser.computed(
                    css,
                    elements.map((element) => ({
                        id: element.id,
                        className: classes[element.id],
                    })),
                    properties
                )
                assert.deepEqual(
                    rendered,
                    expected,
                    `${manager}: ${app} differs from raw Tailwind`
                )
                if (app === linked)
                    assert.equal(
                        css.match(/\.p-6\s*\{/gu)?.length,
                        1,
                        'linked CSS must replace the marked precompiled utilities'
                    )
            }
        } finally {
            await browser.close()
        }
        process.stdout.write(
            `${manager} Tailwind ${edge}: packed library installed; named selection, tamper refusal, linked and TX-free Chromium parity ok\n`
        )
    }

    #app(consumer, kind) {
        const root = join(consumer, `packed-${kind}`)
        const linked = kind === 'linked'
        this.#write(root, {
            'package.json': JSON.stringify({
                name: `packed-${kind}`,
                private: true,
                type: 'module',
            }),
            'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './tx-build/app.css' } }, packages: ['${NAME}'], trust: { packageAllowlist: ['${NAME}'] } }`,
            'src/app.css': '@import "tailwindcss";\n',
            'src/main.ts': linked
                ? `import './app.css'\nimport { card } from '${NAME}'\nimport { tx } from '@tailwind-x/core'\nconst own = tx.style({ padding: 'p-10' })\nexport const classes = { base: card(), override: card(own), authored: 'packed-authored' }\n`
                : `import { card, roomy } from '${NAME}'\nexport const classes = { base: card(), override: card(roomy), authored: 'packed-authored' }\n`,
            'build.mjs': `import { build } from 'vite'\n${linked ? "import tx from '@tailwind-x/core/vite'\n" : ''}await build({ root: process.cwd(), configFile: false, logLevel: 'silent', plugins: ${linked ? '[tx()]' : '[]'}, build: { outDir: 'out', minify: false, lib: { entry: 'src/main.ts', formats: ['es'], fileName: 'main', cssFileName: 'main' } } })\n`,
        })
        return root
    }

    #reference(consumer) {
        this.#write(consumer, {
            'packed-reference.mjs': `import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { compile } from 'tailwindcss'
const require = createRequire(import.meta.url)
const provider = dirname(require.resolve('tailwindcss/package.json'))
const compiler = await compile('@import "tailwindcss";', { base: process.cwd(), loadStylesheet: async (id, base) => {
    const file = id === 'tailwindcss' ? join(provider, 'index.css') : resolve(base, id)
    return { path: file, base: dirname(file), content: readFileSync(file, 'utf8') }
} })
process.stdout.write(compiler.build(['p-6', 'p-10', 'text-red-500']) + '\\n.packed-authored { border-top-width: 13px; color: #abcdef; }\\n')
`,
        })
        return this.#check.run('node', ['packed-reference.mjs'], consumer)
    }
}
