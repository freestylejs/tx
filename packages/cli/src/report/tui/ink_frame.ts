/**
 * The Ink drawing of a frame. This module and the modules it imports are the only ones that load Ink and
 * React; `terminal.ts` imports it lazily, so a run off a terminal, or with `--format line|json`, never loads them.
 */
import { Box, render, Text } from 'ink'
import { createElement as h, type ReactElement } from 'react'
import type { Frame, FrameDrawer, LiveFrame, Tone } from './frame.ts'

const COLORS: Readonly<Partial<Record<Tone, string>>> = {
    error: 'red',
    warning: 'yellow',
    ok: 'green',
    note: 'cyan',
}

/** The `color` prop of a tone; a plain line takes the terminal's own. */
const colorOf = (tone: Tone) => {
    const color = COLORS[tone]
    return color === undefined ? {} : { color }
}

/** The panel of one frame: the title, bold in the run's tone, then each line in its own. */
export function FramePanel({ frame }: { readonly frame: Frame }): ReactElement {
    return h(
        Box,
        { flexDirection: 'column' },
        h(Text, { bold: true, ...colorOf(frame.tone) }, frame.title),
        ...frame.lines.map((line, index) =>
            h(Text, { key: index, ...colorOf(line.tone) }, line.text)
        )
    )
}

/** The output streams a frame is drawn on: the process's own unless a test gives its own. */
export interface InkStreams {
    readonly stdout: NodeJS.WriteStream
    readonly stdin?: NodeJS.ReadStream
}

/**
 * Draws frames with Ink. A static frame is rendered, unmounted and left on screen, so the next output starts below
 * it; a live frame is rerendered in place on each update, and its final frame is left on screen when it closes.
 */
export class InkFrameDrawer implements FrameDrawer {
    readonly #streams: InkStreams

    constructor(streams: InkStreams = { stdout: process.stdout }) {
        this.#streams = streams
    }

    async draw(frame: Frame): Promise<void> {
        await this.open(frame).close(frame)
    }

    open(frame: Frame): LiveFrame {
        const instance = render(h(FramePanel, { frame }), {
            stdout: this.#streams.stdout,
            ...(this.#streams.stdin ? { stdin: this.#streams.stdin } : {}),
            exitOnCtrlC: false,
            patchConsole: false,
        })
        return {
            update: (next) => instance.rerender(h(FramePanel, { frame: next })),
            close: async (final) => {
                instance.rerender(h(FramePanel, { frame: final }))
                instance.unmount()
                await instance.waitUntilExit()
            },
        }
    }
}
