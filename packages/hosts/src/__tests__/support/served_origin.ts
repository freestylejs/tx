import type { ViteDevServer } from 'vite'

/**
 * The origin a listening dev server was bound to. Live tests ask the system for a free port (`port: 0`), so files that
 * run in parallel never contend for one fixed port.
 */
export function servedOrigin(server: ViteDevServer): string {
    const address = server.httpServer?.address()
    if (
        address === null ||
        address === undefined ||
        typeof address === 'string'
    )
        throw new Error('the dev server is not listening on a TCP port')
    return `http://127.0.0.1:${address.port}`
}
