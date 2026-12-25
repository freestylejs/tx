// The packed-consumer steps (architecture §5, I16) every manager runs over one fresh consumer of the two tarballs: `tx
// version` and the ESM entry, `tx prepare` and the consumer's own `tsc`, `tx build` and `vite build`,
// `@tailwind-x/core/session`, webpack, PostCSS and `withTailwindX`, the CLI dev loop, `@tailwind-x/core/eslint`, and the built
// page in Chromium.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { consumerEnv } from './shell.mjs'

const join = path.join

export function writeFiles(dir, files) {
    for (const [name, text] of Object.entries(files)) {
        mkdirSync(path.dirname(join(dir, name)), { recursive: true })
        writeFileSync(join(dir, name), text)
    }
}

/**
 * An authoring call that reaches the browser uncompiled leaves `tx.<call>` or an import of `@tailwind-x/core` in the built
 * JavaScript. Every packed Vite build (the sample app and the example apps) is held to this.
 */
export function assertCompiled(js) {
    const found =
        /\btx\.(?:create|style|className|props|compose|recipe|slotRecipe|condition|css|defineTokens|createTheme|createThemeOverride|packageTokens|defineStyleContract)\b|from\s*['"]@tailwind-x\/core/u.exec(
            js
        )
    if (found !== null)
        throw new Error(`the built JS still calls tx: ${found[0]}`)
}

/** The steps over one consumer; each throws what it found wrong. */
export class PackedSteps {
    #manager
    #tarballs
    #dir

    constructor(manager, tarballs, dir) {
        this.#manager = manager
        this.#tarballs = tarballs
        this.#dir = dir
    }

    get dir() {
        return this.#dir
    }

    run(command, args, cwd = this.#dir) {
        const result = this.spawn(command, args, cwd)
        if (result.status !== 0)
            throw new Error(
                `${command} ${args.join(' ')} failed in ${cwd}\n${result.stdout}\n${result.stderr}`
            )
        return result.stdout
    }

    spawn(command, args, cwd = this.#dir) {
        return spawnSync(command, args, {
            cwd,
            encoding: 'utf8',
            env: consumerEnv(),
            maxBuffer: 64 * 1024 * 1024,
        })
    }

    /**
     * The consumer: private, ESM, both tarballs, and what getting-started installs beside tailwind-x, with Tailwind and
     * Oxide at `edge` (default the latest).
     */
    create(typescript, edge = '4.3.5') {
        mkdirSync(this.#dir, { recursive: true })
        const files = Object.fromEntries(
            Object.entries(this.#tarballs).map(([name, file]) => [
                name,
                `file:${file}`,
            ])
        )
        const manifest = {
            name: `tx-consumer-${this.#manager.id}`,
            private: true,
            type: 'module',
            dependencies: files,
            devDependencies: {
                tailwindcss: edge,
                '@tailwindcss/oxide': edge,
                vite: '8.2.1',
                webpack: '5.109.2',
                postcss: '8.5.32',
                typescript,
                eslint: '9.39.5',
            },
        }
        writeFileSync(
            join(this.#dir, 'package.json'),
            `${JSON.stringify(manifest, null, 4)}\n`
        )
        this.#manager.overrideRuntime(this.#dir, this.#tarballs)
        writeFileSync(
            join(this.#dir, 'check.mjs'),
            [
                "import { createRequire } from 'node:module'",
                "import { tx } from '@tailwind-x/core'",
                "import { props } from '@tailwind-x/runtime/merge'",
                "if (typeof props !== 'function') throw new Error('runtime props missing')",
                "if (typeof tx !== 'object' || tx === null) throw new Error('tailwind-x exports no tx')",
                "console.log(createRequire(import.meta.url)('@tailwind-x/core/package.json').version)",
                '',
            ].join('\n')
        )
    }

    install() {
        this.run(this.#manager.install[0], this.#manager.install.slice(1))
    }

    /** `tx version` equals the package version, and the ESM entry imports one runtime. */
    entry(expected) {
        const printed = this.run(this.#tx(), ['version']).trim()
        if (printed !== expected)
            throw new Error(
                `tx version printed ${printed}, expected ${expected}`
            )
        const imported = this.run('node', ['check.mjs']).trim()
        if (imported !== expected)
            throw new Error(`the facade reported ${imported}`)
        return `tx version ${printed}; ESM import ok; one runtime`
    }

    #tx() {
        return join(this.#dir, 'node_modules/.bin/tx')
    }

    /** A create-vite style app over the installed tarballs: `tx build` and `vite build` from the packed bundle. */
    viteApp() {
        writeFiles(this.#dir, {
            'tx.config.ts':
                "import { defineConfig } from '@tailwind-x/core/config'\n\nexport default defineConfig({\n    entries: {\n        app: {\n            css: './src/styles.css',\n            include: ['./src/**/*.ts'],\n            output: './tx-build/styles.css',\n        },\n    },\n})\n",
            'vite.config.ts':
                "import tx from '@tailwind-x/core/vite'\n\nexport default { plugins: [tx()] }\n",
            // The controls carry Tailwind's own class lists for the intended results.
            'index.html':
                '<!doctype html>\n<html><body><div id="fixed"></div><div id="picked"></div><div id="control-fixed" class="p-6 bg-sky-100"></div><div id="control-picked" class="p-6 bg-amber-200 rounded-lg"></div><div id="restyled"></div><div id="control-restyled" class="p-6 bg-amber-200"></div><script type="module" src="/src/main.ts"></script></body></html>\n',
            'src/styles.css': '@import "tailwindcss";\n',
            'src/card.ts':
                "import { tx, type TxStyleHandle } from '@tailwind-x/core'\n\nexport const s = tx.create({\n    card: { padding: 'p-6', backgroundColor: 'bg-sky-100' },\n    on: { backgroundColor: 'bg-amber-200' },\n})\n\nexport const fixed = tx.className(s.card)\nexport const pick = (on: boolean) => tx.className(s.card, on && s.on)\nexport const restyle = (xstyle?: TxStyleHandle) => tx.className(s.card, xstyle)\n",
            'src/main.ts':
                "import './styles.css'\nimport { fixed, pick, restyle, s } from './card.js'\n\ndocument.querySelector('#fixed')!.className = fixed\ndocument.querySelector('#picked')!.className = `${pick(true)} rounded-lg`\ndocument.querySelector('#restyled')!.className = restyle(s.on)\n",
        })
        const names = ['p-6', 'bg-sky-100', 'bg-amber-200', 'rounded-lg']
        this.run(this.#tx(), ['build'])
        const built = readFileSync(
            join(this.#dir, 'tx-build/styles.css'),
            'utf8'
        )
        for (const name of names)
            if (!built.includes(`.${name}`))
                throw new Error(`tx build CSS lacks .${name}`)
        this.run(join(this.#dir, 'node_modules/.bin/vite'), ['build'])
        const assets = join(this.#dir, 'dist/assets')
        const read = (suffix) =>
            readdirSync(assets)
                .filter((file) => file.endsWith(suffix))
                .map((file) => readFileSync(join(assets, file), 'utf8'))
                .join('\n')
        const css = read('.css')
        const js = read('.js')
        for (const name of names)
            if (!css.includes(`.${name}`))
                throw new Error(`vite build CSS lacks .${name}`)
        assertCompiled(js)
        if (!js.includes('p-6 bg-sky-100') || !js.includes('__txStyle'))
            throw new Error('the built JS lacks the residual')
        return 'tx build and vite build ok'
    }

    /**
     * `tx prepare`, then the consumer's own `tsc --noEmit` over a tsconfig that includes `.tx/env.d.ts` and the app:
     * the keys type-check, a wrong key under `@ts-expect-error` is rejected, and a tsconfig over a file with the
     * wrong key alone fails naming it. `@tailwind-x/runtime/merge` types resolve.
     */
    types() {
        const compilerOptions = {
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            target: 'ES2022',
            lib: ['ES2022', 'DOM'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            noUncheckedSideEffectImports: false,
            types: [],
        }
        writeFiles(this.#dir, {
            // `types/` and `wrong/` are outside the entry's `include`: only tsc reads them.
            'tsconfig.json': `${JSON.stringify({ compilerOptions, include: ['src', 'types', '.tx/env.d.ts'] }, null, 4)}\n`,
            'tsconfig.wrong.json': `${JSON.stringify({ compilerOptions, include: ['wrong', '.tx/env.d.ts'] }, null, 4)}\n`,
            'types/expect_error.ts':
                "import type { ResidualStyleInput } from '@tailwind-x/runtime/merge'\nimport { tx } from '@tailwind-x/core'\n\nexport const emptyRuntimeInput: ResidualStyleInput = false\n// @ts-expect-error a key that does not exist\nexport const wrong = tx.style({ paddding: 'p-4' })\n// @ts-expect-error a class of another key\nexport const other = tx.style({ padding: 'bg-sky-100' })\n",
            'wrong/key.ts':
                "import { tx } from '@tailwind-x/core'\n\nexport const wrong = tx.style({ paddding: 'p-4' })\n",
        })
        const prepared = this.run(this.#tx(), ['prepare', '--format', 'line'])
        if (prepared !== 'tx: ok\n')
            throw new Error(`tx prepare reported\n${prepared}`)
        const tsc = join(this.#dir, 'node_modules/.bin/tsc')
        this.run(tsc, ['--noEmit', '-p', 'tsconfig.json'])
        const wrong = this.spawn(tsc, ['--noEmit', '-p', 'tsconfig.wrong.json'])
        if (
            wrong.status === 0 ||
            !/wrong\/key\.ts.*paddding/su.test(wrong.stdout)
        )
            throw new Error(
                `tsc did not reject the wrong key\n${wrong.stdout}\n${wrong.stderr}`
            )
        return 'tx prepare and tsc ok; the wrong key is rejected'
    }

    /**
     * The declarations `tsc` emits for a library's exported styles, after `types`: with `.tx/env.d.ts` they name only
     * the package's public paths and a consumer without `.tx/` reads them; without it every error is the one that says
     * to run `tx prepare`, none that a type cannot be named.
     */
    declarations() {
        const compilerOptions = {
            strict: true,
            declaration: true,
            emitDeclarationOnly: true,
            target: 'ES2022',
            lib: ['ES2022', 'DOM'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            types: [],
        }
        const config = (extra) =>
            `${JSON.stringify({ compilerOptions: { ...compilerOptions, ...extra.compilerOptions }, files: extra.files }, null, 4)}\n`
        writeFiles(this.#dir, {
            'library/styles.ts':
                "import { tx } from '@tailwind-x/core'\n\nexport const styles = tx.create({ base: { padding: 'p-6' } })\nexport const button = tx.recipe({ base: styles.base, variants: { tone: { quiet: styles.base } } })\nexport const tokens = tx.defineTokens({ color: { brand: tx.token() } })\nexport const contract = tx.defineStyleContract('@acme/box', { keys: ['padding'] })\n",
            'library/use.ts':
                "import { tx } from '@tailwind-x/core'\nimport { styles } from './out/styles.js'\n\nexport const name: string = tx.className(styles.base)\n",
            'tsconfig.library.json': config({
                compilerOptions: { rootDir: 'library', outDir: 'library/out' },
                files: ['.tx/env.d.ts', 'library/styles.ts'],
            }),
            'tsconfig.fresh.json': config({
                compilerOptions: {
                    rootDir: 'library',
                    outDir: 'library/fresh',
                },
                files: ['library/styles.ts'],
            }),
            'tsconfig.use.json': config({
                compilerOptions: { emitDeclarationOnly: false, noEmit: true },
                files: ['library/use.ts'],
            }),
        })
        const tsc = join(this.#dir, 'node_modules/.bin/tsc')
        this.run(tsc, ['-p', 'tsconfig.library.json'])
        const emitted = readFileSync(
            join(this.#dir, 'library/out/styles.d.ts'),
            'utf8'
        )
        const named = new Set(
            [...emitted.matchAll(/import\("([^"]+)"\)/gu)].map(
                (match) => match[1]
            )
        )
        if (
            [...named].toSorted().join() !==
            '@tailwind-x/core,@tailwind-x/core/internal'
        )
            throw new Error(`the declarations name other modules\n${emitted}`)
        this.run(tsc, ['-p', 'tsconfig.use.json'])
        const fresh = this.spawn(tsc, ['-p', 'tsconfig.fresh.json'])
        const errors = fresh.stdout
            .split('\n')
            .filter((line) => /error TS\d+/u.test(line))
        if (
            errors.length === 0 ||
            errors.some(
                (line) => !line.includes('__tx_types_missing__run_tx_prepare__')
            )
        )
            throw new Error(
                `before tx prepare, tsc does not name the remedy alone\n${fresh.stdout}`
            )
        return `a library's declarations name ${[...named].join(' and ')}; before tx prepare all ${errors.length} errors name the remedy`
    }

    /**
     * `@tailwind-x/core/session`: its declarations ship, and over the Vite app a tool's session starts, proposes an
     * unsaved edit whose CSS has the new class, routes its CSS as `cssRoutes` does, and reads the file's evidence,
     * all without writing the edit.
     */
    session() {
        const declarations = readFileSync(
            join(this.#dir, 'node_modules/@tailwind-x/core/dist/session.d.ts'),
            'utf8'
        )
        if (!declarations.includes('TxDevelopmentBuildSession'))
            throw new Error('@tailwind-x/core/session ships no declarations')
        writeFileSync(
            join(this.#dir, 'session.mjs'),
            [
                "import { readFileSync } from 'node:fs'",
                "import { join } from 'node:path'",
                "import { buildProjectOnce, createDevelopmentBuildSession, cssRoutes, fileEvidence } from '@tailwind-x/core/session'",
                "if (typeof buildProjectOnce !== 'function') throw new Error('no buildProjectOnce')",
                'const root = process.cwd()',
                "const card = join(root, 'src/card.ts')",
                "const session = createDevelopmentBuildSession({ rootDirectory: root, config: { kind: 'file', file: 'tx.config.ts' } })",
                'try {',
                '    await session.start()',
                "    const source = readFileSync(card, 'utf8').replace('bg-sky-100', 'bg-rose-300')",
                "    const proposal = await session.propose({ changes: [{ kind: 'update', file: card, source }] })",
                "    if (proposal.kind !== 'proposed') throw new Error(`propose settled ${proposal.kind}`)",
                '    const [route] = proposal.routes',
                "    if (!proposal.css(route.entryId).includes('.bg-rose-300')) throw new Error('the proposed CSS lacks .bg-rose-300')",
                "    if (JSON.stringify(proposal.routes) !== JSON.stringify(cssRoutes(session.current()))) throw new Error('routes differ from cssRoutes')",
                "    if (!fileEvidence(session.current(), root, card)?.rows.length) throw new Error('no evidence for src/card.ts')",
                "    if (readFileSync(card, 'utf8').includes('bg-rose-300')) throw new Error('propose wrote the edit')",
                '} finally {',
                '    await session.dispose()',
                '}',
                '',
            ].join('\n')
        )
        this.run('node', ['session.mjs'])
        return '@tailwind-x/core/session starts, proposes and reads evidence'
    }

    /**
     * `@tailwind-x/core/webpack`, `@tailwind-x/core/postcss` and `@tailwind-x/core/next` in an app of their own: a webpack build runs
     * both pre-loaders and emits the CSS asset; the PostCSS root becomes `tx build`'s CSS; `withTailwindX` composes a
     * webpack hook and throws TX1811 under Turbopack.
     */
    hosts() {
        const app = join(this.#dir, 'host-app')
        writeFiles(app, {
            'tx.config.ts':
                "export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.js'], output: './assets/app.css' } } }\n",
            'src/app.css': '@import "tailwindcss";\n',
            'src/card.js':
                "import { tx } from '@tailwind-x/core'\n\nexport const s = tx.create({\n    card: { padding: 'p-6', backgroundColor: 'bg-sky-100' },\n})\n",
            'src/main.js':
                "import css from './app.css'\nimport { tx } from '@tailwind-x/core'\nimport { s } from './card.js'\n\nexport const card = tx.className(s.card)\nexport { css }\n",
            'webpack.mjs':
                "import webpack from 'webpack'\nimport TailwindXWebpackPlugin from '@tailwind-x/core/webpack'\n\n" +
                "const compiler = webpack({ mode: 'production', context: process.cwd(), entry: './src/main.js',\n" +
                "    output: { path: `${process.cwd()}/out`, filename: 'main.js', library: { type: 'module' } },\n" +
                "    experiments: { outputModule: true }, module: { rules: [{ test: /\\.css$/u, type: 'asset/source' }] },\n" +
                "    plugins: [new TailwindXWebpackPlugin({ config: './tx.config.ts' })] })\n" +
                "compiler.run((error, stats) => {\n    if (error || stats.hasErrors()) { console.error(error ?? stats.toString('errors-only')); process.exitCode = 1 }\n    compiler.close(() => {})\n})\n",
            'postcss.mjs':
                "import { readFileSync, writeFileSync } from 'node:fs'\nimport postcss from 'postcss'\nimport tailwindX from '@tailwind-x/core/postcss'\n\n" +
                "const from = 'src/app.css'\nconst result = await postcss([tailwindX({ config: 'tx.config.ts', entryId: 'app' })]).process(readFileSync(from, 'utf8'), { from })\n" +
                "writeFileSync('postcss.css', result.css)\n",
            'next.mjs':
                "import withTailwindX from '@tailwind-x/core/next'\n\nconst config = withTailwindX({ reactStrictMode: true }, { config: './tx.config.ts' })\n" +
                "if (typeof config.webpack !== 'function' || config.reactStrictMode !== true) throw new Error('withTailwindX composed no webpack hook')\n" +
                "process.env.TURBOPACK = '1'\nlet code = null\ntry { withTailwindX({}, { config: './tx.config.ts' }) } catch (error) { code = error.diagnostic?.code }\n" +
                "if (code !== 'TX1811') throw new Error(`withTailwindX under Turbopack threw ${code}`)\n",
        })
        this.run('node', ['webpack.mjs'], app)
        const asset = readFileSync(join(app, 'out/assets/app.css'), 'utf8')
        const js = readFileSync(join(app, 'out/main.js'), 'utf8')
        for (const name of ['p-6', 'bg-sky-100'])
            if (!asset.includes(`.${name}`) || !js.includes(`.${name}`))
                throw new Error(`the webpack build lacks .${name}`)
        if (!js.includes('p-6 bg-sky-100') || /tx\.create\(/u.test(js))
            throw new Error('the webpack bundle lacks the residual')
        this.run(this.#tx(), ['build'], app)
        this.run('node', ['postcss.mjs'], app)
        if (
            readFileSync(join(app, 'postcss.css'), 'utf8') !==
            readFileSync(join(app, 'assets/app.css'), 'utf8')
        )
            throw new Error("the PostCSS root is not tx build's CSS")
        this.run('node', ['next.mjs'], app)
        return '@tailwind-x/core/webpack, @tailwind-x/core/postcss and @tailwind-x/core/next ok'
    }

    /** The CLI dev loop: `tx check --format json`, valid against the schema the package exports, and `tx explain`. */
    async cli() {
        const { schemaErrors } = await import(
            new URL(
                '../../packages/cli/src/__tests__/support/schema.ts',
                import.meta.url
            ).href
        )
        const schema = JSON.parse(
            this.run('node', [
                '--input-type=module',
                '-e',
                "import schema from '@tailwind-x/core/diagnostics.schema.json' with { type: 'json' }; process.stdout.write(JSON.stringify(schema))",
            ])
        )
        const checked = this.run(this.#tx(), ['check', '--format', 'json'])
        const document = JSON.parse(checked)
        const errors = schemaErrors(document, schema, schema)
        if (errors.length > 0 || document.ok !== true)
            throw new Error(
                `tx check --format json\n${checked}\n${errors.join('\n')}`
            )
        const explained = this.run(this.#tx(), ['explain', 'TX1209'])
        if (!explained.startsWith('### TX1209: '))
            throw new Error(`tx explain TX1209 printed\n${explained}`)
        return 'tx check json (valid against @tailwind-x/core/diagnostics.schema.json) and tx explain ok'
    }

    /** `@tailwind-x/core/eslint` under ESLint 9's flat config reports TX1003 for a `tx.style()` inside a function. */
    lints() {
        writeFiles(this.#dir, {
            'eslint.config.js':
                "import txLint from '@tailwind-x/core/eslint'\n\nexport default [{ files: ['lint/**/*.js'], ...txLint.configs.recommended }]\n",
            'lint/inside.js':
                "import { tx } from '@tailwind-x/core'\n\nexport function card() {\n    return tx.style({ padding: 'p-4' })\n}\n",
        })
        const result = this.spawn(join(this.#dir, 'node_modules/.bin/eslint'), [
            '--format',
            'json',
            'lint',
        ])
        const found = JSON.parse(result.stdout || '[]')
            .flatMap((file) => file.messages)
            .map(
                (message) =>
                    `${message.ruleId} ${message.message.slice(0, 7)} ${message.line}:${message.column}`
            )
        if (
            result.status !== 1 ||
            found.join('\n') !== 'tailwind-x/module-scope-markers TX1003: 4:12'
        )
            throw new Error(
                `eslint reported ${found.join('; ') || 'nothing'} (exit ${result.status})\n${result.stderr}`
            )
        return '@tailwind-x/core/eslint reports TX1003'
    }

    /** The built page in Chromium: each TX element computes what Tailwind's own classes compute (I7). */
    async renders() {
        const { ChromiumWitness } = await import(
            new URL('../../packages/testkit/src/browser.ts', import.meta.url)
                .href
        )
        const port = 41_000 + Math.floor(Math.random() * 2000)
        const preview = spawn(
            join(this.#dir, 'node_modules/.bin/vite'),
            ['preview', '--port', String(port), '--strictPort'],
            { cwd: this.#dir, stdio: 'ignore', env: consumerEnv() }
        )
        const browser = await ChromiumWitness.launch()
        try {
            const url = `http://localhost:${port}/`
            for (let tries = 0; ; tries += 1) {
                if (
                    await fetch(url).then(
                        (response) => response.ok,
                        () => false
                    )
                )
                    break
                if (tries > 100) throw new Error('vite preview did not start')
                await new Promise((resolve) => setTimeout(resolve, 100))
            }
            const properties = [
                'padding-top',
                'background-color',
                'border-top-left-radius',
            ]
            const ids = ['fixed', 'picked', 'restyled']
            const computed = await browser.pageComputed(
                url,
                [...ids, ...ids.map((id) => `control-${id}`)],
                properties
            )
            for (const id of ids)
                for (const property of properties)
                    if (
                        computed[id][property] !==
                        computed[`control-${id}`][property]
                    )
                        throw new Error(
                            `#${id} ${property} is ${computed[id][property]}, Tailwind's own classes give ${computed[`control-${id}`][property]}`
                        )
            if (computed.picked['padding-top'] !== '24px')
                throw new Error('the page did not render the styles')
        } finally {
            await browser.close()
            preview.kill()
        }
        return 'the built page renders the styles'
    }
}

/** The steps in order, as `[name, run]`: every manager runs every one. */
export function stepsOf(steps, expected) {
    return [
        ['install', () => steps.install()],
        ['entry', () => steps.entry(expected)],
        ['vite', () => steps.viteApp()],
        ['types', () => steps.types()],
        ['declarations', () => steps.declarations()],
        ['session', () => steps.session()],
        ['hosts', () => steps.hosts()],
        ['cli', () => steps.cli()],
        ['eslint', () => steps.lints()],
        ['renders', () => steps.renders()],
    ]
}
