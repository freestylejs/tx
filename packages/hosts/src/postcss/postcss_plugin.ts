import path from 'node:path'
import {
    isBlocking,
    type TxConfigInput,
    type TxDiagnostic,
} from '@tailwind-x/model'
import type { Helpers, Parser, Plugin, Root } from 'postcss'
import { formatDiagnostics } from '../diagnostics.ts'
import type { HostSession, HostSessionFactory } from '../session_port.ts'
import { watchMessages } from './watch_messages.ts'

/** What `onBuild` receives: the committed entry's CSS, its candidates and its diagnostics. */
export interface TxPostcssBuild {
    readonly css: string
    readonly candidates: readonly string[]
    readonly diagnostics: readonly TxDiagnostic[]
}

export interface TxPostcssOptions {
    /** A config object (as `defineConfig` returns) or a config-file path, relative to `root`. */
    readonly config: string | TxConfigInput
    /** The entry this stylesheet is: its root is the entry's CSS. */
    readonly entryId: string
    /** Files that replace the entry's `include` patterns. */
    readonly sourceFiles?: readonly string[]
    /** The project root; default the working directory. */
    readonly root?: string
    /** Called with the committed entry after a successful build. */
    readonly onBuild?: (build: TxPostcssBuild) => void
}

/**
 * The PostCSS host (integrations guide, "PostCSS"): one one-shot session per root. The entry is built from the root it
 * was given (`cssOverrides`; its imports still resolve from the file's directory), committed and typed; only then is
 * the root replaced with the committed CSS, and the watch plan is emitted as `dependency` and `dir-dependency`
 * messages. A failed compile throws its diagnostics and keeps the prior root and the prior generated set.
 */
export class TxPostcssHost {
    readonly #options: TxPostcssOptions
    readonly #start: HostSessionFactory

    constructor(options: TxPostcssOptions, start: HostSessionFactory) {
        if (typeof options?.entryId !== 'string' || options.entryId === '')
            throw new TypeError(
                '@tailwind-x/core/postcss: the entryId option is required'
            )
        if (options.config === undefined || options.config === null)
            throw new TypeError(
                '@tailwind-x/core/postcss: the config option is required'
            )
        this.#options = options
        this.#start = start
    }

    plugin(): Plugin {
        return {
            postcssPlugin: 'tailwind-x',
            Once: (root, helpers) => this.#build(root, helpers),
        }
    }

    async #build(root: Root, helpers: Helpers): Promise<void> {
        const directory = path.resolve(this.#options.root ?? process.cwd())
        const { config, entryId, sourceFiles } = this.#options
        let session: HostSession | null = null
        try {
            session = await this.#start({
                root: directory,
                ...(typeof config === 'string'
                    ? { configFile: path.resolve(directory, config) }
                    : { config }),
                entries: [entryId],
                ...(sourceFiles
                    ? { sourceFiles: { [entryId]: sourceFiles } }
                    : {}),
                cssOverrides: { [entryId]: root.toString() },
            })
            await session.apply([])
            await session.renderTypes()
            const entry = session.current!.entries.get(entryId)!
            const css = session.css(entryId)
            replaceRoot(root, css, helpers.postcss.parse)
            helpers.result.messages.push(...watchMessages(session.watchPlan()))
            for (const diagnostic of entry.diagnostics)
                if (!isBlocking(diagnostic))
                    helpers.result.warn(
                        `${diagnostic.code}: ${diagnostic.message}`,
                        { plugin: 'tailwind-x' }
                    )
            this.#options.onBuild?.({
                css,
                candidates: entry.candidates,
                diagnostics: entry.diagnostics,
            })
        } catch (error) {
            // The diagnostics stay on the error; its message is every diagnostic with its place and fix.
            if (error instanceof Error && 'diagnostics' in error)
                error.message = formatDiagnostics(error, directory)
            throw error
        } finally {
            await session?.dispose()
        }
    }
}

/** Replaces the root's nodes with a detached parse of `css`; on a failure the prior nodes are put back. */
export function replaceRoot(root: Root, css: string, parse: Parser): void {
    const prior = root.nodes.slice()
    const after = root.raws.after
    const replacement = parse(css, { from: root.source?.input.file })
    try {
        root.removeAll()
        root.append(replacement.nodes)
        root.raws.after = replacement.raws.after ?? ''
    } catch (error) {
        root.removeAll()
        root.append(prior)
        root.raws.after = after ?? ''
        throw error
    }
}
