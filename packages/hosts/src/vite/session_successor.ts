import type { TxFileId, TxWatchPlan } from '@tailwind-x/session'
import type { HostSession, HostSessionRevision } from '../session_port.ts'
import { CssRoutes } from './routing.ts'

export function sessionRoutes(session: HostSession): CssRoutes {
    return new CssRoutes(
        session
            .configuredEntries()
            .map(({ id, css }) => ({ entryId: id, cssEntry: css })),
        session.config.file
    )
}

export type Successor =
    | {
          readonly status: 'committed'
          readonly session: HostSession
          readonly revision: HostSessionRevision
          readonly routes: CssRoutes
      }
    | {
          readonly status: 'failed'
          readonly error: unknown
          readonly refused: HostSessionRevision | null
          readonly plan: TxWatchPlan
      }

/** An isolated config attempt: neither its routes nor its watch plan replace the active session before commit. */
export async function buildSuccessor(
    open: () => Promise<HostSession>
): Promise<Successor> {
    let candidate: HostSession | null = null
    try {
        candidate = await open()
        const routes = sessionRoutes(candidate)
        const revision = await candidate.apply([])
        return { status: 'committed', session: candidate, revision, routes }
    } catch (error) {
        try {
            return {
                status: 'failed',
                error,
                refused: candidate?.rejected ?? null,
                plan: repairPlan(candidate),
            }
        } finally {
            await candidate?.dispose()
        }
    }
}

/** Even if an attempt cannot describe its inputs, changing its config must allow a retry. */
function repairPlan(candidate: HostSession | null): TxWatchPlan {
    if (candidate === null) return { files: [], contexts: [] }
    try {
        return candidate.watchPlan()
    } catch {
        return { files: [candidate.config.file as TxFileId], contexts: [] }
    }
}
