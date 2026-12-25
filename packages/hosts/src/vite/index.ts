import type { Plugin } from 'vite'
import { startHostSession } from '../session_factory.ts'
import { type TxViteOptions, TxVitePlugin } from './vite_plugin.ts'

export { type TailwindXFrameInput, tailwindXFrame } from './frame.ts'
export { type TxViteOptions, TxVitePlugin } from './vite_plugin.ts'

/**
 * `@tailwind-x/core/vite`: the app's live plugins, each absent under a config that
 * declares a Frame. The session serves the CSS, so it writes no `output` file.
 */
export function tx(options: TxViteOptions = {}): Plugin[] {
    return new TxVitePlugin(options, startHostSession).plugins()
}
