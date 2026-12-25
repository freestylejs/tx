import type { PluginCreator } from 'postcss'
import { startHostSession } from '../session_factory.ts'
import { type TxPostcssOptions, TxPostcssHost } from './postcss_plugin.ts'

export {
    replaceRoot,
    type TxPostcssBuild,
    TxPostcssHost,
    type TxPostcssOptions,
} from './postcss_plugin.ts'
export { type WatchMessage, watchMessages } from './watch_messages.ts'

/** `@tailwind-x/core/postcss`: the PostCSS plugin for one entry. */
export const tailwindXPostcss: PluginCreator<TxPostcssOptions> = Object.assign(
    (options?: TxPostcssOptions) =>
        new TxPostcssHost(
            options as TxPostcssOptions,
            startHostSession
        ).plugin(),
    { postcss: true as const }
)
