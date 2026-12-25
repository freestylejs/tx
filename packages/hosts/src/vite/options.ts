import { TxError, type TxConfigInput } from '@tailwind-x/model'
import type { StoreMode } from '@tailwind-x/session'
import type { PlatformPath } from '../requests.ts'
import type { HostSessionOptions } from '../session_port.ts'

export interface TxViteOptions {
    /** A config file relative to the Vite root (default `tx.config.ts`), or in-memory config data. */
    readonly config?: string | TxConfigInput
    /** The session's knowledge store mode (default `read-write`). */
    readonly cacheMode?: StoreMode
}

/** Live Vite options select the same file or data config path as every host. */
export function liveSessionOptions(
    root: string,
    options: TxViteOptions,
    platform: PlatformPath
): HostSessionOptions {
    const { config, cacheMode } = options
    if (
        cacheMode !== undefined &&
        cacheMode !== 'read-write' &&
        cacheMode !== 'read-only' &&
        cacheMode !== 'bypass'
    )
        throw new TxError(
            'TX0001',
            'cacheMode must be read-write, read-only or bypass'
        )
    return {
        root,
        ...(typeof config === 'string'
            ? { configFile: platform.resolve(root, config) }
            : config === undefined
              ? {}
              : { config }),
        ...(cacheMode === undefined ? {} : { cacheMode }),
    }
}
