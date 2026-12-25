import fs from 'node:fs'
import { isBlocking } from '@tailwind-x/model'
import type { TxWatchPlan } from '@tailwind-x/session'
import type { Compilation, Compiler, Module, WebpackError } from 'webpack'
import { formatDiagnostics } from '../diagnostics.ts'
import { startHostSession } from '../session_factory.ts'
import { assetNameOf } from './assets.ts'
import { RevisionValues } from './revision_values.ts'
import { txRules } from './rules.ts'
import { type TxWebpackOptions, WebpackSessionHost } from './session_host.ts'

const NAME = 'TailwindXWebpackPlugin'

let sharedHost: WebpackSessionHost | null = null

/**
 * `@tailwind-x/core/webpack` (integrations guide, "Webpack"): the session compiles, webpack owns modules and emission. Before
 * each compilation the session builds (a one-shot `run`) or applies the watch report; the JS/TS pre-loader serves
 * residuals, the CSS pre-loader an entry's committed CSS, and `processAssets` emits each entry's CSS under its
 * configured `output` name. The watch plan is the compilation's file and context dependencies. A failed revision is the
 * compilation's error and keeps the committed one.
 */
export class TailwindXWebpackPlugin {
    readonly #host: WebpackSessionHost
    readonly #values = new RevisionValues()

    constructor(options: TxWebpackOptions) {
        if (
            options?.config === undefined ||
            options.config === null ||
            (typeof options.config !== 'string' &&
                typeof options.config !== 'object')
        )
            throw new TypeError(
                '@tailwind-x/core/webpack: the config option (a config object or file path) is required'
            )
        this.#host =
            sharedHost ?? new WebpackSessionHost(options, startHostSession)
    }

    apply(compiler: Compiler): void {
        const host = this.#host
        const logger = compiler.getInfrastructureLogger('tailwind-x')
        host.locate(compiler.context, (error) =>
            logger.error(formatDiagnostics(error, host.root))
        )
        const rules = (compiler.options.module.rules ??= [])
        rules.unshift(...txRules(host.id, (file) => host.isEntryCss(file)))

        compiler.hooks.beforeRun.tapPromise(NAME, () =>
            host.begin(compiler, null)
        )
        compiler.hooks.watchRun.tapPromise(NAME, (watching) =>
            host.begin(compiler, {
                modified: watching.modifiedFiles,
                removed: watching.removedFiles,
            })
        )
        compiler.hooks.thisCompilation.tap(NAME, (compilation) =>
            this.#compilation(compiler, compilation)
        )
        compiler.hooks.done.tapPromise(NAME, async () => {
            if (!compiler.watchMode) await host.release(compiler)
        })
        compiler.hooks.failed.tap(NAME, () => void host.release(compiler))
        compiler.hooks.watchClose.tap(NAME, () => void host.release(compiler))
        compiler.hooks.shutdown.tapPromise(NAME, () => host.release(compiler))
    }

    #compilation(compiler: Compiler, compilation: Compilation): void {
        const host = this.#host
        const { webpack } = compiler
        if (host.failure !== null)
            compilation.errors.push(
                this.#error(webpack, formatDiagnostics(host.failure, host.root))
            )
        const session = host.session
        const revision = session?.current ?? null
        this.#values.follow(compiler, compilation, host.id, revision, (name) =>
            host.libraryVersion(revision, name)
        )
        const libraryValue = (module: Module) =>
            this.#libraryValue(compiler, compilation, host, module)
        compilation.hooks.succeedModule.tap(NAME, libraryValue)
        compilation.hooks.failedModule.tap(NAME, libraryValue)
        if (!session) return
        this.#watch(compilation, session.watchPlan())
        if (!session.current) return
        for (const entry of session.current.entries.values())
            for (const diagnostic of entry.diagnostics)
                if (!isBlocking(diagnostic))
                    compilation.warnings.push(
                        this.#error(
                            webpack,
                            formatDiagnostics(
                                { diagnostics: [diagnostic] },
                                host.root,
                                '[tailwind-x] '
                            )
                        )
                    )
        compilation.hooks.processAssets.tap(
            {
                name: NAME,
                stage: webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL,
            },
            () => {
                // The revision the loaders served: one may have applied an edit after this compilation began.
                for (const [entryId, entry] of session.current?.entries ?? []) {
                    const name = assetNameOf(host.root, entry.spec.output)
                    const source = new webpack.sources.RawSource(
                        session.css(entryId)
                    )
                    if (compilation.getAsset(name))
                        compilation.updateAsset(name, source)
                    else compilation.emitAsset(name, source)
                }
            }
        )
    }

    /**
     * The session's plan as the compilation's dependencies, with or without a commit: a failed first build's plan names
     * what would resolve it (a linked package's missing index).
     */
    #watch(compilation: Compilation, plan: TxWatchPlan): void {
        // A planned file that does not exist (a resolution candidate) is watched for its creation, as webpack's own are.
        for (const file of plan.files)
            if (fs.existsSync(file)) compilation.fileDependencies.add(file)
            else compilation.missingDependencies.add(file)
        // Each context sits at its include glob's static base: webpack watches that directory, not the whole project.
        for (const context of plan.contexts)
            compilation.contextDependencies.add(context.directory)
    }

    /** Records the package decision under which a marked CSS module was built, including a refused build. */
    #libraryValue(
        compiler: Compiler,
        compilation: Compilation,
        host: WebpackSessionHost,
        module: Module
    ): void {
        const { webpack } = compiler
        if (!(module instanceof webpack.NormalModule)) return
        const file = module.resourceResolveData?.path ?? module.resource
        if (typeof file !== 'string') return
        const decision = host.libraryDecision(file)
        if (decision === null) {
            const previousKey = this.#values.forgetLibrary(
                compiler,
                host.id,
                file
            )
            if (previousKey === null) return
            const existing: unknown = module.buildInfo?.valueDependencies
            if (existing instanceof Map) existing.delete(previousKey)
            return
        }
        const dependency = this.#values.trackLibrary(
            compiler,
            host.id,
            file,
            decision.packageName,
            decision.value
        )
        compilation.valueCacheVersions.set(dependency.key, dependency.version)
        const info = module.buildInfo
        if (info === undefined) return
        const existing: unknown = info.valueDependencies
        const values =
            existing instanceof Map ? existing : new Map<string, string>()
        if (dependency.previousKey !== null)
            values.delete(dependency.previousKey)
        values.set(dependency.key, dependency.version)
        info.valueDependencies = values
    }

    /** A webpack error whose text is the diagnostics as a developer reads them, not the engine's stack. */
    #error(webpack: Compiler['webpack'], message: string): WebpackError {
        const error = new webpack.WebpackError(message)
        error.stack = message
        return error
    }
}

/** Internal factory for multi-compiler hosts (Next.js) and tests sharing one session host. */
export function createWebpackPlugin(
    options: TxWebpackOptions,
    host: WebpackSessionHost
): TailwindXWebpackPlugin {
    sharedHost = host
    try {
        return new TailwindXWebpackPlugin(options)
    } finally {
        sharedHost = null
    }
}
