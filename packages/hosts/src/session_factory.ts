import { Session } from '@tailwind-x/session'
import type { HostSession, HostSessionOptions } from './session_port.ts'

/** The real session for a host: the host serves or emits the CSS itself, so the session writes no `output` file. */
export function startHostSession(
    options: HostSessionOptions
): Promise<HostSession> {
    return Session.start({
        root: options.root,
        ...(options.configFile === undefined
            ? {}
            : { configFile: options.configFile }),
        ...(options.config === undefined ? {} : { config: options.config }),
        ...(options.cacheMode === undefined
            ? {}
            : { store: options.cacheMode }),
        ...(options.entries === undefined ? {} : { entries: options.entries }),
        ...(options.sourceFiles === undefined
            ? {}
            : { sourceFiles: options.sourceFiles }),
        ...(options.cssOverrides === undefined
            ? {}
            : { cssOverrides: options.cssOverrides }),
        ...(options.onStage === undefined ? {} : { onStage: options.onStage }),
        css: 'served',
    })
}
