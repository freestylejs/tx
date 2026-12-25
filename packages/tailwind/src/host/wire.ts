import type { ReadSet } from '@tailwind-x/model'

/** The read set `#call`'s preflight check verified against disk in the current call. */
export interface VerifiedHostReads {
    readonly root: string
    readonly readSet: ReadSet
    readonly pid: number
}

export const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)
