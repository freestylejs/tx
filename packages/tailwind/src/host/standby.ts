import type { LevelOneOptions } from '@tailwind-x/model'
import { HostExitError } from './errors.ts'

/** What a standby is readied with (`standby`). */
export interface StandbyRequest {
    readonly root: string
    readonly options: LevelOneOptions
}

export const standbyReplaced = (output: string): HostExitError =>
    new HostExitError({ exitCode: null, signal: 'SIGKILL', output })

export const sameStandby = (a: StandbyRequest, b: StandbyRequest): boolean =>
    a.root === b.root &&
    (a.options.prefix ?? null) === (b.options.prefix ?? null) &&
    a.options.stored?.key === b.options.stored?.key &&
    a.options.stored?.read === b.options.stored?.read
