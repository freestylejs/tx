/**
 * A terminal frame (architecture §5, the TUI): a titled panel of the lines the text reporter prints, each with the
 * tone it is drawn in. The panel shows the same facts as the text, so a frame is data built from those lines; only
 * the drawing (`ink_frame.ts`) needs Ink and React.
 */
export type Tone = 'error' | 'warning' | 'ok' | 'note' | 'plain'

export interface FrameLine {
    readonly text: string
    readonly tone: Tone
}

export interface Frame {
    readonly title: string
    /** The title's tone: the run's outcome. */
    readonly tone: Tone
    readonly lines: readonly FrameLine[]
}

/** A text line's tone, from the `line` grammar (integrations guide, "Output formats"). */
export function toneOf(text: string): Tone {
    if (
        /: error( TX\d{4})?: |: error(,|$)/u.test(text) ||
        /^tx: \d+ errors?, /u.test(text)
    )
        return text.startsWith('tx: 0 errors, ') ? 'warning' : 'error'
    if (/: warning TX\d{4}: /u.test(text)) return 'warning'
    if (/: fix TX\d{4}: /u.test(text) || /: note: /u.test(text)) return 'note'
    if (/^tx: (cycle \d+: )?ok$/u.test(text) || /: ok(,|$)/u.test(text))
        return 'ok'
    return 'plain'
}

/** A frame of text lines, each toned by its grammar; the title takes the worst tone of its lines. */
export function frameOf(title: string, lines: readonly string[]): Frame {
    const toned = lines.map((text) => ({ text, tone: toneOf(text) }))
    const tones = new Set(toned.map((line) => line.tone))
    return {
        title,
        tone: tones.has('error')
            ? 'error'
            : tones.has('warning')
              ? 'warning'
              : 'ok',
        lines: toned,
    }
}

/** A frame drawn in place while a run works (its stage rows), then replaced by its final frame. */
export interface LiveFrame {
    update(frame: Frame): void
    /** Draws `frame` in place of the live one and leaves it on screen. */
    close(frame: Frame): Promise<void>
}

/** Draws frames on the terminal; `ink_frame.ts` is the real one, loaded on first use. */
export interface FrameDrawer {
    /** Draws `frame` once and leaves it on screen. */
    draw(frame: Frame): Promise<void>
    open(frame: Frame): LiveFrame
}
