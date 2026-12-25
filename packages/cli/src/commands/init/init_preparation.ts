import { isBlocking, type TxDiagnostic, TxError } from '@tailwind-x/model'
import type { Session, SessionOptions } from '@tailwind-x/session'

/** Init's best-effort preparation: the warnings it printed, or what stopped it. */
export type InitPreparationOutcome =
    | {
          readonly status: 'prepared'
          readonly diagnostics: readonly TxDiagnostic[]
      }
    | {
          readonly status: 'failed'
          readonly diagnostics: readonly TxDiagnostic[]
          /** A failure that is not a TX diagnostic (a crash), as its message. */
          readonly message: string | null
      }

/**
 * `tx init` prepares the project it has just written through the path `tx prepare` takes (the session's `prepare`).
 * Nothing it raises fails init: a diagnostic that stops the preparation, or any other failure, is returned so the
 * scaffold stays and the developer is told to fix it and run `tx prepare`. A fresh scaffold
 * has no authored styles, so a failure here is environmental: no Tailwind, no `@tailwind-x/core` package, a broken
 * stylesheet.
 */
export class InitPreparation {
    readonly #startSession: (options: SessionOptions) => Promise<Session>

    constructor(startSession: (options: SessionOptions) => Promise<Session>) {
        this.#startSession = startSession
    }

    async prepare(configFile: string): Promise<InitPreparationOutcome> {
        let session: Session | null = null
        try {
            session = await this.#startSession({ configFile })
            const { diagnostics } = await session.prepare()
            return diagnostics.some(isBlocking)
                ? { status: 'failed', diagnostics, message: null }
                : { status: 'prepared', diagnostics }
        } catch (error) {
            return error instanceof TxError
                ? {
                      status: 'failed',
                      diagnostics: error.diagnostics,
                      message: null,
                  }
                : {
                      status: 'failed',
                      diagnostics: [],
                      message:
                          error instanceof Error
                              ? error.message
                              : String(error),
                  }
        } finally {
            await session?.dispose().catch(() => undefined)
        }
    }
}
