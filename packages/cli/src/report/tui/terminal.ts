import type { CliContext } from '../../program.ts'
import type { ReportFormat } from '../reporter.ts'
import type { Frame, FrameDrawer, LiveFrame } from './frame.ts'

/**
 * Whether a run draws the TUI: stdout is a terminal **and** the resolved format is `pretty`. A pipe, a file,
 * CI and `--format line|json` take the text reporter and never load Ink, React or clack.
 */
export function interactive(
    context: CliContext,
    format: ReportFormat
): boolean {
    return context.isTTY === true && format === 'pretty'
}

/** The real drawer, loaded on the first frame: `ink_frame.ts` is the lazily imported chunk that holds Ink and React. */
export function loadInkDrawer(): Promise<FrameDrawer> {
    return import('./ink_frame.ts').then(
        ({ InkFrameDrawer }) => new InkFrameDrawer()
    )
}

/**
 * The terminal of one run: frames are drawn in the order given, each after the previous one is on screen. The drawer
 * loads on the first frame; `settled()` resolves once every frame given so far is drawn.
 */
export class Terminal {
    readonly #load: () => Promise<FrameDrawer>
    #drawer: Promise<FrameDrawer> | null = null
    #queue: Promise<void> = Promise.resolve()

    constructor(load: () => Promise<FrameDrawer> = loadInkDrawer) {
        this.#load = load
    }

    draw(frame: Frame): Promise<void> {
        this.#drawer ??= this.#load()
        const drawer = this.#drawer
        // A frame that failed to draw does not hold back the next one.
        this.#queue = this.#queue
            .catch(() => undefined)
            .then(async () => (await drawer).draw(frame))
        return this.#queue
    }

    /**
     * A live frame: drawn in place, updated as the run reports its stages, closed with the final frame. Its calls are
     * queued like frames; `close` settles once the final frame is on screen (and rejects when it cannot be drawn).
     */
    open(frame: Frame): LiveFrame {
        this.#drawer ??= this.#load()
        const drawer = this.#drawer
        const live = this.#queue
            .catch(() => undefined)
            .then(async () => (await drawer).open(frame))
        let pending: Promise<unknown> = live
        this.#queue = live.then(() => undefined)
        return {
            update: (next) => {
                pending = pending
                    .then(async () => (await live).update(next))
                    .catch(() => undefined)
            },
            close: (final) => {
                const closed = pending
                    .catch(() => undefined)
                    .then(async () => (await live).close(final))
                this.#queue = closed
                return closed
            },
        }
    }

    settled(): Promise<void> {
        return this.#queue
    }
}
