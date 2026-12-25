import { SupersededWork } from './pipeline/superseded.ts'

interface AfterWork {
    work: () => Promise<void>
    readonly done: Promise<void>
    readonly resolve: () => void
    readonly reject: (error: unknown) => void
}

/**
 * The session's one queue (architecture §9 D7): mutations and queries run one after another, in call order. An `apply` waits
 * from its call until it starts; while one waits, a host's work after a commit queued before it is superseded.
 */
export class SessionQueue {
    #tail: Promise<unknown> = Promise.resolve()
    #waiting = 0
    #after: AfterWork | null = null

    /** Runs `work` after everything queued before it; a failure rejects this call alone. */
    run<T>(work: () => Promise<T>): Promise<T> {
        const run = this.#tail.then(work)
        this.#tail = run.catch(() => undefined)
        return run
    }

    /** Runs an `apply`'s work, counted as waiting until it starts. */
    apply<T>(work: () => Promise<T>): Promise<T> {
        this.#waiting += 1
        return this.run(() => {
            this.#waiting -= 1
            return work()
        })
    }

    /** Whether an `apply` waits behind the work running now. */
    readonly superseded = (): boolean => this.#waiting > 0

    /** One coalesced job after commits: a superseded attempt resumes behind the waiting applies, even if they fail. */
    after(work: () => Promise<void>): Promise<void> {
        const prior = this.#after
        if (prior !== null) {
            prior.work = work
            return prior.done
        }
        let resolve!: () => void
        let reject!: (error: unknown) => void
        const done = new Promise<void>((yes, no) => {
            resolve = yes
            reject = no
        })
        const after = { work, done, resolve, reject }
        this.#after = after
        this.#schedule(after)
        return done
    }

    /** Queues an attempt without awaiting its successor from inside the running job. */
    #schedule(after: AfterWork): void {
        void this.run(async () => {
            if (this.superseded()) {
                this.#schedule(after)
                return
            }
            const work = after.work
            try {
                await work()
                if (this.superseded() || after.work !== work) {
                    this.#schedule(after)
                    return
                }
                this.#after = null
                after.resolve()
            } catch (error) {
                if (error instanceof SupersededWork) {
                    this.#schedule(after)
                    return
                }
                this.#after = null
                after.reject(error)
            }
        })
    }

    /** Resolves when queued work and the after-commit work it deferred have settled. */
    async settled(): Promise<void> {
        for (;;) {
            const tail = this.#tail
            await tail
            if (tail === this.#tail) return
        }
    }
}
