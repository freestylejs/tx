/** Whether a dev host's background work should stop: an `apply` waits behind it in the session's queue. */
export type Superseded = () => boolean

export const neverSuperseded: Superseded = () => false

/**
 * Thrown at a background step once a later `apply` waits. This attempt ends quietly, writing nothing; the queue
 * retains pending work to attempt the current commit after the queued applies, including a rejected apply.
 */
export class SupersededWork extends Error {
    constructor() {
        super('superseded by a later apply')
        this.name = 'SupersededWork'
    }
}

/** Stops background work at this step when it is superseded. */
export function stopIfSuperseded(superseded: Superseded): void {
    if (superseded()) throw new SupersededWork()
}
