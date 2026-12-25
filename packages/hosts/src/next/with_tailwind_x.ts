import path from 'node:path'
import type { TxConfigInput } from '@tailwind-x/model'
import { startHostSession } from '../session_factory.ts'
import { createWebpackPlugin } from '../webpack/plugin.ts'
import {
    type TxWebpackOptions,
    WebpackSessionHost,
} from '../webpack/session_host.ts'
import { turbopackSelected, turbopackUnsupported } from './turbopack.ts'

export interface TxNextOptions {
    /** A config object (as `defineConfig` returns) or a config-file path, relative to `root`. */
    readonly config: string | TxConfigInput
    /** Per entry: files that replace its `include` patterns (list every module that uses tailwind-x). */
    readonly sourceFiles?: Readonly<Record<string, readonly string[]>>
    /** The project root; default the Next.js project directory. */
    readonly root?: string
}

/** What tailwind-x reads of Next's webpack context. */
interface WebpackContext {
    /** The Next.js project directory. */
    readonly dir: string
}

interface WebpackConfig {
    plugins?: unknown[]
}

/**
 * Next's webpack hook, matched structurally: `next`'s own types (and their global `process.env` augmentation) stay out
 * of this package. Any hook is assignable to it.
 */
type NextWebpack = (config: never, context: never) => unknown

/** The part of a `NextConfig` tailwind-x composes; any `NextConfig` is one. */
export interface NextConfigLike {
    readonly webpack?: NextWebpack | null
}

/**
 * `@tailwind-x/core/next` (integrations guide, "Next.js"): Next.js over the webpack host. Every compiler Next builds (client,
 * server, edge) gets the webpack plugin, and all of them share one session. Turbopack is no build host of tailwind-x:
 * when Next selects it, `TX1811` is thrown before a config is returned.
 */
export function withTailwindX<Config extends NextConfigLike>(
    nextConfig: Config,
    options: TxNextOptions
): Config {
    if (turbopackSelected(process.env)) throw turbopackUnsupported()
    if (options?.config === undefined || options.config === null)
        throw new TypeError(
            '@tailwind-x/core/next: the config option (a config object or file path) is required'
        )
    const previous = nextConfig.webpack
    let host: WebpackSessionHost | null = null
    const withPlugin = (
        config: WebpackConfig,
        context: WebpackContext
    ): WebpackConfig => {
        const hostOptions: TxWebpackOptions = {
            ...options,
            root: path.resolve(context.dir, options.root ?? '.'),
        }
        host ??= new WebpackSessionHost(hostOptions, startHostSession)
        config.plugins = [
            ...(config.plugins ?? []),
            createWebpackPlugin(hostOptions, host),
        ]
        return config
    }
    const webpack = (config: WebpackConfig, context: WebpackContext) => {
        if (turbopackSelected(process.env)) throw turbopackUnsupported()
        const resolved: unknown = previous
            ? previous(config as never, context as never)
            : config
        return isThenable(resolved)
            ? resolved.then((value) =>
                  withPlugin(value as WebpackConfig, context)
              )
            : withPlugin(resolved as WebpackConfig, context)
    }
    return { ...nextConfig, webpack }
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as { then?: unknown }).then === 'function'
    )
}
