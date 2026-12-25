import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import type { TsconfigEditor } from '@tailwind-x/session'
import { DEFAULT_INIT_ANSWERS, type InitAnswers } from './init_answers.ts'
import type { ProjectFiles } from './project_files.ts'

type ProjectHost = 'vite' | 'next' | 'other'

/** What the scaffold wrote and what the developer does next. */
export interface Scaffold {
    readonly configFile: string
    readonly filesCreated: readonly string[]
    readonly filesUpdated: readonly string[]
    readonly nextSteps: readonly string[]
    /** The next steps already name the tsconfig line TX0009 would. */
    readonly envFileAdvised: boolean
}

const CONFIG_NAME = 'tx.config.ts'

/** Preserve explicit full entries immediately; inspect the import graph only when the syntax warrants it. */
async function hasTailwindImport(
    css: string,
    file: string
): Promise<boolean | null> {
    const { parse } = await import('postcss')
    try {
        const root = parse(css)
        // This is only a traversal gate: the parser must still accept the stylesheet,
        // and an import-like string or comment is not evidence of an active import.
        if (!/@(?:import|reference|tailwind)\b/iu.test(css)) return false
        if (
            root.nodes.some(
                (node) =>
                    node.type === 'atrule' &&
                    node.name === 'import' &&
                    /^(["'])tailwindcss\1(?:\s|$)/u.test(node.params)
            )
        )
            return true
        const { TailwindImportGraph } = await import('./stylesheet_imports.ts')
        return new TailwindImportGraph().inspect(root, file)
    } catch {
        return null
    }
}

const toPosix = (file: string) => file.split(path.sep).join('/')

/**
 * An answer as a TypeScript string literal: a quote or a backslash reaches the config as typed. On Windows a typed `\`
 * separator becomes `/`, the separator config paths and source globs are written with.
 */
const literal = (answer: string): string =>
    JSON.stringify(path.sep === '\\' ? answer.replaceAll('\\', '/') : answer)

/**
 * The files `tx init` writes (getting-started, "Initialize"): `tx.config.ts`, the CSS entry (created, or an existing
 * stylesheet with `@import "tailwindcss"` prepended only when parsing establishes its absence; a Next app's
 * `globals.css`), `.gitignore` and the
 * owner tsconfig's include. Nothing else is touched: no bundler config, no build script.
 */
export class InitScaffold {
    readonly #files: ProjectFiles
    readonly #tsconfig: (root: string) => TsconfigEditor

    constructor(
        files: ProjectFiles,
        tsconfig: (root: string) => TsconfigEditor
    ) {
        this.#files = files
        this.#tsconfig = tsconfig
    }

    configFile(root: string): string {
        return path.join(root, CONFIG_NAME)
    }

    /** TX0001 when the project already has a `tx.config.ts`: init never overwrites a config. */
    async assertAbsent(root: string): Promise<void> {
        const file = this.configFile(root)
        if (await this.#files.exists(file))
            throw new TxError(
                'TX0001',
                `${CONFIG_NAME} already exists; tx init writes a new project's config and never replaces one`,
                {
                    location: { file, line: 1, column: 1 },
                    suggestedResolution: `Keep editing ${CONFIG_NAME}, or remove it and run tx init again.`,
                }
            )
    }

    async write(root: string, answers: InitAnswers): Promise<Scaffold> {
        await this.assertAbsent(root)
        const host = await this.#host(root)
        const css = await this.#cssEntry(root, host, answers.cssPath)
        const configFile = this.configFile(root)
        const filesCreated = [CONFIG_NAME]
        const filesUpdated: string[] = []
        const cssAdvice: string[] = []
        await this.#files.write(
            configFile,
            `import { defineConfig } from "@tailwind-x/core/config";\n\nexport default defineConfig({\n  entries: {\n    app: {\n      css: ${literal(css.path)},\n      include: [${literal(includeFor(css.path, answers.includePattern))}],\n      output: ${literal(answers.outputPath)},\n    },\n  },\n});\n`
        )
        const cssFile = path.resolve(root, css.path)
        const cssName = toPosix(path.relative(root, cssFile))
        if (css.source !== null) {
            const imported = await hasTailwindImport(css.source, cssFile)
            if (imported === null) {
                cssAdvice.push(
                    `The CSS parser could not determine a complete Tailwind import in ${cssName}; left it unchanged. Verify the stylesheet and choose the imports that preserve its intended reset policy.`
                )
            } else if (!imported) {
                await this.#files.write(
                    cssFile,
                    `@import "tailwindcss";\n${css.source}`
                )
                filesUpdated.push(cssName)
            }
        } else {
            await this.#files.write(cssFile, '@import "tailwindcss";\n')
            filesCreated.push(cssName)
        }
        const output = ignoredOutput(root, answers.outputPath)
        const ignored = await this.#ignore(root, [
            '/.tx/',
            ...(output ? [output] : []),
        ])
        if (ignored === 'created') filesCreated.push('.gitignore')
        if (ignored === 'updated') filesUpdated.push('.gitignore')
        // The config init writes has no `typegen.output`: the types go to `.tx/`.
        const inclusion = await this.#tsconfig(root).include(
            path.join(root, '.tx', 'env.d.ts')
        )
        if (inclusion.kind === 'updated') filesUpdated.push(inclusion.tsconfig)
        return {
            configFile,
            filesCreated,
            filesUpdated,
            nextSteps: [
                ...cssAdvice,
                ...('advice' in inclusion ? [inclusion.advice] : []),
                ...nextStepsFor(host, css.path),
            ],
            envFileAdvised:
                inclusion.kind === 'inherited' || inclusion.kind === 'excluded',
        }
    }

    async #host(root: string): Promise<ProjectHost> {
        const source = await this.#files.read(path.join(root, 'package.json'))
        if (source === null) return 'other'
        let manifest: unknown
        try {
            manifest = JSON.parse(source)
        } catch {
            return 'other'
        }
        const declared = (name: string) =>
            ['dependencies', 'devDependencies'].some((field) => {
                const group = (manifest as Record<string, unknown> | null)?.[
                    field
                ]
                return (
                    typeof group === 'object' &&
                    group !== null &&
                    Object.hasOwn(group, name)
                )
            })
        if (declared('next')) return 'next'
        if (declared('vite')) return 'vite'
        return 'other'
    }

    /**
     * The CSS entry: a Next app's existing `globals.css` (create-next-app imports Tailwind there), an existing
     * stylesheet the answer names, or a new one. `source` is the existing file's text.
     */
    async #cssEntry(
        root: string,
        host: ProjectHost,
        requested: string
    ): Promise<{ readonly path: string; readonly source: string | null }> {
        if (host === 'next' && requested === DEFAULT_INIT_ANSWERS.cssPath)
            for (const candidate of [
                'src/app/globals.css',
                'app/globals.css',
            ]) {
                const source = await this.#files.read(
                    path.join(root, candidate)
                )
                if (source !== null) return { path: `./${candidate}`, source }
            }
        return {
            path: requested,
            source: await this.#files.read(path.resolve(root, requested)),
        }
    }

    /** Appends the lines `.gitignore` lacks, under a `# tailwind-x` heading; creates it when absent. */
    async #ignore(
        root: string,
        lines: readonly string[]
    ): Promise<'created' | 'updated' | 'unchanged'> {
        const file = path.join(root, '.gitignore')
        const current = await this.#files.read(file)
        const present = new Set(
            (current ?? '').split(/\r?\n/u).map((line) => line.trim())
        )
        const missing = lines.filter((line) => !present.has(line))
        if (missing.length === 0) return 'unchanged'
        const base =
            current === null || current === '' || current.endsWith('\n')
                ? (current ?? '')
                : `${current}\n`
        await this.#files.write(
            file,
            `${base}${base === '' ? '' : '\n'}# tailwind-x\n${missing.join('\n')}\n`
        )
        return current === null ? 'created' : 'updated'
    }
}

/** The default include covers `src`; a Next app without `src/` (the create-next-app default) keeps its routes in `app/`. */
function includeFor(cssPath: string, requested: string): string {
    if (
        requested === DEFAULT_INIT_ANSWERS.includePattern &&
        cssPath === './app/globals.css'
    )
        return './app/**/*.{ts,tsx}'
    return requested
}

/** The output's directory when it is TX's own (the default `tx-build/`); otherwise only the output file. */
function ignoredOutput(root: string, outputPath: string): string | null {
    const output = toPosix(path.relative(root, path.resolve(root, outputPath)))
    if (output === '' || output.startsWith('..')) return null
    const defaultDirectory = path.posix.dirname(
        path.posix.normalize(DEFAULT_INIT_ANSWERS.outputPath)
    )
    return path.posix.dirname(output) === defaultDirectory
        ? `${defaultDirectory}/`
        : `/${output}`
}

function nextStepsFor(host: ProjectHost, css: string): readonly string[] {
    const plugin =
        host === 'vite'
            ? 'Add the Vite plugin: `import tx from "@tailwind-x/core/vite"` and `plugins: [tx()]` in vite.config.ts.'
            : host === 'next'
              ? 'Wrap your Next config: `export default withTailwindX({}, { config: txConfig })` from "@tailwind-x/core/next", and run `next dev --webpack` and `next build --webpack` (Turbopack is not supported).'
              : 'Add the tailwind-x plugin for your bundler (Vite, webpack or Next.js): it compiles the modules that call tx. `tx build` writes only the CSS and the types.'
    return [
        plugin,
        host === 'next'
            ? `Keep importing ${css} from your root layout.`
            : `Import ${css} once from your app entry, for example in src/main.tsx.`,
    ]
}
