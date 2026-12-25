import type { StageTiming } from '@tailwind-x/session'
import type { CliIo } from '../../io.ts'
import {
    type InitOutcome,
    type InitReporter,
    initLines,
} from '../../commands/init/init_report.ts'
import { PrettyReporter, type Reporter, type RunReport } from '../reporter.ts'
import { type Frame, type LiveFrame, frameOf } from './frame.ts'
import type { Terminal } from './terminal.ts'

/** The lines `reporter` writes to stdout for one call; what it writes to stderr goes to `io` as it is. */
function captured(io: CliIo, write: (into: CliIo) => void): string[] {
    const out: string[] = []
    write({
        stdout: (text) => out.push(text),
        stderr: (text) => io.stderr(text),
    })
    return out.join('').replace(/\n$/u, '').split('\n')
}

/**
 * Draws a frame; if the terminal cannot draw it (Ink failed to load or render), the frame's text is written to
 * stdout instead, so a report is never lost.
 */
function drawOrWrite(
    terminal: Terminal,
    io: CliIo,
    frame: Frame
): Promise<void> {
    return terminal.draw(frame).catch(() => writeFrame(io, frame))
}

/** A frame as text: its title, then its lines. */
function writeFrame(io: CliIo, frame: Frame): void {
    io.stdout(
        `${[frame.title, ...frame.lines.map((line) => line.text)].join('\n')}\n`
    )
}

/** A live stage row: the `--verbose` stage line (`tx: stage <name> <ms> ms`). */
export function stageRow(timing: StageTiming): string {
    return `tx: stage ${timing.stage} ${timing.ms.toFixed(1)} ms`
}

/**
 * A panel on the terminal: while the command works, a live frame titled `title` lists each stage as it closes;
 * `finish` then replaces it with the final frame, the command's text lines in their tones. Without stages, the final
 * frame is drawn once. If the terminal cannot draw, the final frame's text goes to stdout.
 */
export class LivePanel {
    readonly #io: CliIo
    readonly #terminal: Terminal
    readonly #title: string
    readonly #stages: string[] = []
    #live: LiveFrame | null = null

    constructor(io: CliIo, terminal: Terminal, title: string) {
        this.#io = io
        this.#terminal = terminal
        this.#title = title
    }

    /** A stage closed (`SessionOptions.onStage`): a live row. */
    stage(timing: StageTiming): void {
        this.#stages.push(stageRow(timing))
        const frame: Frame = {
            title: this.#title,
            tone: 'note',
            lines: this.#stages.map((text) => ({ text, tone: 'note' })),
        }
        if (this.#live === null) this.#live = this.#terminal.open(frame)
        else this.#live.update(frame)
    }

    /** The final frame: `lines` toned by the line grammar. */
    finish(lines: readonly string[]): Promise<void> {
        const final = frameOf(this.#title, lines)
        const live = this.#live
        this.#live = null
        this.#stages.length = 0
        return live === null
            ? drawOrWrite(this.#terminal, this.#io, final)
            : live.close(final).catch(() => writeFrame(this.#io, final))
    }

    /** Resolves once every frame given so far is on screen. */
    settled(): Promise<void> {
        return this.#terminal.settled().catch(() => undefined)
    }
}

/**
 * The report of `check`, `build`, `prepare` and `package` on a terminal: a live panel titled `tx <command>`
 * whose final frame holds exactly the lines the pretty text reporter prints (progress per entry, diagnostics with
 * their fixes, explain notes, the summary). An include that matches no file still goes to stderr first.
 */
export class TuiReporter implements Reporter {
    readonly #io: CliIo
    readonly #panel: LivePanel

    constructor(io: CliIo, terminal: Terminal, command: string) {
        this.#io = io
        this.#panel = new LivePanel(io, terminal, `tx ${command}`)
    }

    stage(timing: StageTiming): void {
        this.#panel.stage(timing)
    }

    report(run: RunReport): void {
        void this.#panel.finish(
            captured(this.#io, (into) => new PrettyReporter(into).report(run))
        )
    }

    settled(): Promise<void> {
        return this.#panel.settled()
    }
}

/**
 * `tx init` on a terminal: an `init` panel first, so the questions are asked below it, then the outcome in the text
 * report's lines; a refusal or a cancel is a panel in the error tone.
 */
export class TuiInitReporter implements InitReporter {
    readonly #io: CliIo
    readonly #terminal: Terminal

    constructor(io: CliIo, terminal: Terminal) {
        this.#io = io
        this.#terminal = terminal
    }

    start(): Promise<void> {
        return drawOrWrite(this.#terminal, this.#io, {
            title: 'tx init',
            tone: 'note',
            lines: [],
        })
    }

    done(outcome: InitOutcome): Promise<void> {
        const frame = frameOf('tx init', initLines(outcome))
        return drawOrWrite(this.#terminal, this.#io, {
            ...frame,
            tone: outcome.preparation.status === 'prepared' ? 'ok' : 'warning',
        })
    }

    stopped(lines: readonly string[]): Promise<void> {
        return drawOrWrite(this.#terminal, this.#io, {
            title: 'tx init',
            tone: 'error',
            lines: lines.map((text) => ({ text, tone: 'error' })),
        })
    }
}
