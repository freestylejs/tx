// Where the playground keeps things: the repository it packs, and the home
// directory that holds engines, cells and sessions outside the workspace.
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** The repository root: `app/playground/server` is three levels below it. */
export const REPOSITORY = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    '..'
)

/** The playground's own directory (`app/playground`). */
export const APP_DIRECTORY = path.join(REPOSITORY, 'app', 'playground')

/**
 * `TX_PLAYGROUND_HOME`, else `~/.cache/tailwind-x-playground`. Engines, cells
 * and sessions live below it, never inside the workspace.
 */
export function playgroundHome(
    env: Readonly<Record<string, string | undefined>> = process.env
): string {
    const given = env.TX_PLAYGROUND_HOME
    return given && given.length > 0
        ? path.resolve(given)
        : path.join(os.homedir(), '.cache', 'tailwind-x-playground')
}
