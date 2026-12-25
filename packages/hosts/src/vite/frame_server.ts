import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import type { Plugin, ResolvedConfig, UserConfig } from 'vite'

/** The name every Frame plugin starts with; any other `tailwind-x:` plugin is refused under a Frame. */
export const FRAME_PLUGIN = 'tailwind-x:frame:'

/** What marks a Frame's plugins as one Frame's: the same token on each plugin's `api`. */
export interface FrameApi {
    readonly tailwindXFrame: object
}

export function refused(message: string): TxError {
    return new TxError('TX0001', message)
}

/**
 * `tailwind-x:frame:server` (session reference §14): last among the config hooks,
 * it turns watch and HMR off in place (a returned `watch: null` is dropped
 * when the app's config has a `server` block), and when the config resolves
 * it refuses what a Frame cannot serve under: a command other than `serve`,
 * watch or HMR turned back on, Vite's default or no `cacheDir`, any other
 * `tailwind-x:` plugin, and more than one Frame.
 */
export class FrameServerPlugin {
    readonly #api: FrameApi
    readonly #resolved: (root: string) => void

    constructor(api: FrameApi, resolved: (root: string) => void) {
        this.#api = api
        this.#resolved = resolved
    }

    plugin(): Plugin {
        let cacheDirDeclared = false
        return {
            name: `${FRAME_PLUGIN}server`,
            enforce: 'post',
            api: this.#api,
            config: (config: UserConfig) => {
                config.server ??= {}
                config.server.watch = null
                config.server.hmr = false
                cacheDirDeclared = config.cacheDir !== undefined
            },
            configResolved: (config: ResolvedConfig) => {
                this.#check(config, cacheDirDeclared)
                this.#resolved(config.root)
            },
        }
    }

    #check(config: ResolvedConfig, cacheDirDeclared: boolean): void {
        if (config.command !== 'serve')
            throw refused(
                `A Frame is a dev server: vite ${config.command} is refused.`
            )
        if (config.server.watch !== null || config.server.hmr !== false)
            throw refused(
                'A Frame runs no watch and no HMR, but a plugin turned server.watch or server.hmr back on.'
            )
        if (!cacheDirDeclared || isDefaultCacheDir(config))
            throw refused(
                "A Frame needs its own throwaway cacheDir, never Vite's default."
            )
        const frames = new Set<object>()
        for (const plugin of config.plugins) {
            if (!plugin.name.startsWith('tailwind-x:')) continue
            const frame = (plugin.api as Partial<FrameApi> | undefined)
                ?.tailwindXFrame
            if (plugin.name.startsWith(FRAME_PLUGIN) && frame !== undefined)
                frames.add(frame)
            else
                throw refused(
                    `A Frame serves alone, but the plugin ${plugin.name} is active: use the app's TX version and no other TX plugin.`
                )
        }
        if (frames.size > 1)
            throw refused('The Vite config declares more than one Frame.')
    }
}

/** Vite's default: `node_modules/.vite` of the nearest package, or `.vite` under the root. */
function isDefaultCacheDir(config: ResolvedConfig): boolean {
    const directory = path.resolve(config.cacheDir)
    return (
        directory === path.resolve(config.root, '.vite') ||
        directory.endsWith(`${path.sep}node_modules${path.sep}.vite`)
    )
}
