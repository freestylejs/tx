/**
 * Typed failures of the user-code host. Each carries the diagnostic code the session reports (architecture §9): a crash, an
 * exit, a missed deadline or a message the protocol rejects stops the host (TX1406), keeps the previous revision and
 * respawns on the next request.
 */
import {
    type HostFailure,
    hostFailureCode,
    type HostFailureCode,
    type HostRequestKind,
    TxError,
} from '@tailwind-x/model'

/**
 * TX0001 config, TX1402 Tailwind/entry/plugin failure, TX1404 design-system API missing, TX1405 Oxide, TX1406 host
 * stopped.
 */
export type HostDiagnosticCode = HostFailureCode

export abstract class TailwindHostError extends TxError {
    declare readonly code: HostDiagnosticCode

    constructor(code: HostDiagnosticCode, message: string) {
        super(code, message)
        this.message = message
    }
}

/** The host gave no answer within the request's deadline; it was killed. */
export class HostDeadlineError extends TailwindHostError {
    declare readonly code: 'TX1406'
    readonly request: HostRequestKind
    readonly deadlineMs: number

    constructor(request: HostRequestKind, deadlineMs: number) {
        super(
            'TX1406',
            `the Tailwind host gave no answer to "${request}" within ${deadlineMs} ms (a plugin or config may loop); it was stopped`
        )
        this.name = 'HostDeadlineError'
        this.request = request
        this.deadlineMs = deadlineMs
    }
}

/** The host process ended (crash, exit, failed spawn) before it answered. */
export class HostExitError extends TailwindHostError {
    declare readonly code: 'TX1406'
    readonly exitCode: number | null
    readonly signal: string | null
    /** The tail of the host's stdout and stderr. */
    readonly output: string

    constructor(detail: HostExitDetail) {
        super(
            'TX1406',
            `the Tailwind host exited (${detail.signal ?? `code ${String(detail.exitCode)}`}) before it answered${detail.output ? `:\n${detail.output}` : ''}`
        )
        this.name = 'HostExitError'
        this.exitCode = detail.exitCode
        this.signal = detail.signal
        this.output = detail.output
    }
}

/** A message on the IPC pipe that the protocol rejects: the host is stopped, as a crashed one is. */
export class HostProtocolError extends TailwindHostError {
    declare readonly code: 'TX1406'

    constructor(message: string) {
        super(
            'TX1406',
            `the Tailwind host sent a message the protocol rejects: ${message}`
        )
        this.name = 'HostProtocolError'
    }
}

/** The host answered with a failure: Tailwind or Oxide missing or unsupported, the entry, a plugin or the config failed. */
export class HostRequestError extends TailwindHostError {
    readonly failure: HostFailure

    constructor(failure: HostFailure) {
        super(hostFailureCode(failure), failure.message)
        this.name = 'HostRequestError'
        this.failure = failure
    }
}

/** A request after `dispose()`: a programming error of the caller, not a user diagnostic. */
export class HostDisposedError extends Error {
    constructor() {
        super('the Tailwind host is disposed')
        this.name = 'HostDisposedError'
    }
}

export interface HostExitDetail {
    readonly exitCode: number | null
    readonly signal: string | null
    readonly output: string
}
