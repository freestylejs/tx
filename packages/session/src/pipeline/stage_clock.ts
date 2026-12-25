/**
 * Stage timings (architecture §11 I15: stage lines sum to at most the wall time).
 * Stages are consecutive wall-clock intervals: starting a stage ends the one
 * before, so work that runs in parallel inside a stage (both children
 * spawning, the store read) is counted once, as the stage's wall time. A
 * stage may carry notes (a child's own compute time, counts) that are shown
 * but never summed.
 */
export interface StageTiming {
    readonly stage: string
    readonly ms: number
    readonly notes: Readonly<Record<string, number | string>>
}

export class StageClock {
    readonly #now: () => number
    readonly #started: number
    readonly #stages: StageTiming[] = []
    #current: {
        stage: string
        start: number
        notes: Record<string, number | string>
    } | null = null

    readonly #observe: ((timing: StageTiming) => void) | undefined

    /** `observe` hears each stage as it closes (a live progress display); it never changes a timing. */
    constructor(
        now: () => number = () => performance.now(),
        observe?: (timing: StageTiming) => void
    ) {
        this.#now = now
        this.#started = now()
        this.#observe = observe
    }

    /** Ends the current stage and starts `stage`. */
    start(stage: string): void {
        const now = this.#now()
        this.#close(now)
        this.#current = { stage, start: now, notes: {} }
    }

    /**
     * Starts `stage` again when no stage is running: a stage that started inside another ended it, and the rest of
     * that work keeps its name, noted `resumed after` the stage that ended it, instead of going untimed. A running
     * stage is left as it is.
     */
    resume(stage: string): void {
        if (this.#current !== null) return
        const interrupted = this.#stages.at(-1)?.stage
        this.start(stage)
        if (interrupted !== undefined) this.note('resumed after', interrupted)
    }

    /** Adds a note to the current stage. */
    note(name: string, value: number | string): void {
        if (this.#current) this.#current.notes[name] = value
    }

    /** Runs `work` as stage `stage`. */
    async stage<T>(stage: string, work: () => Promise<T> | T): Promise<T> {
        this.start(stage)
        try {
            return await work()
        } finally {
            this.#close(this.#now())
        }
    }

    /** The closed stages and the wall time since the clock started. */
    finish(): { stages: readonly StageTiming[]; wallMs: number } {
        const now = this.#now()
        this.#close(now)
        return { stages: [...this.#stages], wallMs: now - this.#started }
    }

    #close(now: number): void {
        if (!this.#current) return
        const timing: StageTiming = {
            stage: this.#current.stage,
            ms: now - this.#current.start,
            notes: this.#current.notes,
        }
        this.#stages.push(timing)
        this.#current = null
        this.#observe?.(timing)
    }
}

/** Milliseconds as a stage notes them, to a tenth. */
export const round = (ms: number): number => Math.round(ms * 10) / 10
