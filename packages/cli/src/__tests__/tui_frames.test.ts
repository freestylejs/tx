/**
 * The TUI (architecture §5): on a terminal with `pretty`, a panel holds exactly the lines the pretty text reporter
 * prints, each in its tone; Ink draws it (checked here on ink-testing-library's terminal); a drawer that fails falls
 * back to the text; the init panel shows init's text lines; the three questions take their defaults, and a cancel
 * answers `null`, so init exits 1 and writes nothing.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import type { Session } from '@tailwind-x/session'
import { tempProject } from '@tailwind-x/testkit'
import { render } from 'ink-testing-library'
import { createElement } from 'react'
import { describe, test } from 'vitest'
import { DEFAULT_INIT_ANSWERS } from '../commands/init/init_answers.ts'
import { InitCommand, TEXT_INIT_PARTS } from '../commands/init/init_command.ts'
import { initLines, type InitOutcome } from '../commands/init/init_report.ts'
import { ClackPrompter, type ClackPort } from '../commands/init/prompts.ts'
import { CheckCommand } from '../commands/check.ts'
import { CliProgram, type CliContext } from '../program.ts'
import { type Frame, frameOf, toneOf } from '../report/tui/frame.ts'
import { FramePanel } from '../report/tui/ink_frame.ts'
import { interactive, Terminal } from '../report/tui/terminal.ts'
import { TuiInitReporter, TuiReporter } from '../report/tui/tui_reporter.ts'
import { PrettyReporter, type RunReport } from '../report/reporter.ts'

const ROOT = '/project'

const RUN: RunReport = {
    command: 'build',
    version: '0.0.0',
    root: ROOT,
    elapsedMs: 12,
    scope: { entries: [], all: true },
    entries: [{ id: 'app', status: 'error', candidates: 3 }],
    diagnostics: [
        {
            code: 'TX1209',
            message: 'paddng is not an authoring key',
            location: { file: `${ROOT}/src/Button.tsx`, line: 4, column: 13 },
            suggestedResolution: 'Use padding.',
        },
        {
            code: 'TX0009',
            message: 'tsconfig.json does not include .tx/env.d.ts',
        },
    ],
    fallbackFile: `${ROOT}/tx.config.ts`,
}

function recorder() {
    const out: string[] = []
    const err: string[] = []
    return {
        out,
        err,
        io: {
            stdout: (text: string) => out.push(text),
            stderr: (text: string) => err.push(text),
        },
    }
}

/** A terminal whose frames are recorded instead of drawn: `draw` and a live frame's `close` record the frame on screen. */
function recordingTerminal(fail = false) {
    const frames: Frame[] = []
    /** Each live frame's sequence: what it opened with, each update, then what it closed with. */
    const live: Frame[][] = []
    const shown = (frame: Frame) => {
        if (fail) return Promise.reject(new Error('no terminal'))
        frames.push(frame)
        return Promise.resolve()
    }
    const terminal = new Terminal(() =>
        Promise.resolve({
            draw: shown,
            open: (frame: Frame) => {
                const sequence = [frame]
                live.push(sequence)
                return {
                    update: (next: Frame) => void sequence.push(next),
                    close: (final: Frame) => {
                        sequence.push(final)
                        return shown(final)
                    },
                }
            },
        })
    )
    return { frames, live, terminal }
}

const context = (isTTY: boolean, env: Record<string, string> = {}) =>
    ({ isTTY, env }) as unknown as CliContext

describe('the TUI', () => {
    test('draws only on a terminal whose format is pretty', () => {
        assert.equal(interactive(context(true), 'pretty'), true)
        assert.equal(interactive(context(true), 'line'), false)
        assert.equal(interactive(context(true), 'json'), false)
        assert.equal(interactive(context(false), 'pretty'), false)
    })

    test('a run panel holds exactly the pretty text lines, each in its tone', async () => {
        const text = recorder()
        new PrettyReporter(text.io).report(RUN)
        const lines = text.out.join('').replace(/\n$/u, '').split('\n')
        const tui = recorder()
        const { frames, terminal } = recordingTerminal()
        const reporter = new TuiReporter(tui.io, terminal, 'build')
        reporter.report(RUN)
        await reporter.settled()
        assert.deepEqual(tui.out, [])
        assert.equal(frames.length, 1)
        assert.equal(frames[0]!.title, 'tx build')
        assert.equal(frames[0]!.tone, 'error')
        assert.deepEqual(
            frames[0]!.lines.map((line) => line.text),
            lines
        )
        assert.deepEqual(
            frames[0]!.lines.map((line) => line.tone),
            ['error', 'warning', 'error', 'note', 'error']
        )
    })

    test('stages are live rows while the run works; the final frame is the pretty text', async () => {
        const text = recorder()
        new PrettyReporter(text.io).report(RUN)
        const lines = text.out.join('').replace(/\n$/u, '').split('\n')
        const { frames, live, terminal } = recordingTerminal()
        const reporter = new TuiReporter(recorder().io, terminal, 'build')
        reporter.stage({ stage: 'config', ms: 1.25, notes: {} })
        reporter.stage({ stage: 'types', ms: 30, notes: { files: 2 } })
        reporter.report(RUN)
        await reporter.settled()
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(live.length, 1)
        assert.deepEqual(
            live[0]!.map((frame) => frame.lines.map((line) => line.text)),
            [
                ['tx: stage config 1.3 ms'],
                ['tx: stage config 1.3 ms', 'tx: stage types 30.0 ms'],
                lines,
            ]
        )
        assert.deepEqual(
            frames.map((frame) => frame.lines.map((line) => line.text)),
            [lines]
        )
    })

    test('line tones follow the line grammar', () => {
        assert.equal(toneOf('src/a.ts:1:2: error TX1209: x'), 'error')
        assert.equal(toneOf('tx.config.ts: error: spawn failed'), 'error')
        assert.equal(toneOf('tx build app: error'), 'error')
        assert.equal(toneOf('tx: 0 errors, 1 warning'), 'warning')
        assert.equal(toneOf('a.ts:1:2: warning TX0009: x'), 'warning')
        assert.equal(toneOf('a.ts:1:2: fix TX0009: y'), 'note')
        assert.equal(toneOf('tx: ok'), 'ok')
        assert.equal(toneOf('tx check app: ok, 3 classes'), 'ok')
        assert.equal(toneOf('  created tx.config.ts'), 'plain')
        assert.equal(frameOf('t', ['tx: ok']).tone, 'ok')
    })

    test('Ink draws the panel: the title and every line on the terminal', () => {
        const frame = frameOf('tx check', [
            'src/a.ts:1:2: error TX1209: paddng is not an authoring key',
            'tx: 1 error, 0 warnings',
        ])
        const { lastFrame, unmount } = render(
            createElement(FramePanel, { frame })
        )
        const shown = lastFrame() ?? ''
        unmount()
        assert.ok(shown.includes('tx check'), shown)
        for (const line of frame.lines)
            assert.ok(shown.includes(line.text), shown)
    })

    test('a terminal that cannot draw falls back to the text', async () => {
        const tui = recorder()
        const { terminal } = recordingTerminal(true)
        const reporter = new TuiReporter(tui.io, terminal, 'build')
        reporter.report({ ...RUN, diagnostics: [], entries: [] })
        await reporter.settled()
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(tui.out.join(''), 'tx build\ntx: ok\n')
    })

    test("the init panel shows init's text lines", async () => {
        const outcome: InitOutcome = {
            root: ROOT,
            filesCreated: ['tx.config.ts'],
            filesUpdated: ['.gitignore'],
            preparation: {
                status: 'failed',
                lines: ['tx.config.ts: error TX1402: no Tailwind'],
            },
            nextSteps: ['Fix the error above, then run `tx prepare`.'],
            advice: [],
        }
        const { frames, terminal } = recordingTerminal()
        const reporter = new TuiInitReporter(recorder().io, terminal)
        await reporter.start()
        await reporter.done(outcome)
        assert.deepEqual(
            frames.map((frame) => frame.title),
            ['tx init', 'tx init']
        )
        assert.deepEqual(
            frames[1]!.lines.map((line) => line.text),
            initLines(outcome)
        )
        assert.equal(frames[1]!.tone, 'warning')
    })
})

describe('tx on a terminal', () => {
    test('run() resolves only once the final frame is on screen', async () => {
        const shown: Frame[] = []
        // A terminal that takes its time: the frame is on screen 50 ms after it is asked for.
        const terminal = new Terminal(() =>
            Promise.resolve({
                draw: (frame: Frame) =>
                    new Promise<void>((resolve) =>
                        setTimeout(() => {
                            shown.push(frame)
                            resolve()
                        }, 50)
                    ),
                open: () => {
                    throw new Error('no stages in this run')
                },
            })
        )
        const code = await new CliProgram(
            {
                version: '0.0.0',
                io: recorder().io,
                cwd: tempProject({}),
                env: {},
                isTTY: true,
                terminal,
                startSession: () =>
                    Promise.reject(
                        new TxError('TX0001', 'tx.config.ts is missing')
                    ),
            },
            [new CheckCommand()]
        ).run(['check'])
        assert.equal(code, 1)
        assert.deepEqual(
            shown.map((frame) => frame.title),
            ['tx check']
        )
        assert.match(
            shown[0]!.lines[0]!.text,
            /error TX0001: tx\.config\.ts is missing/u
        )
    })
})

describe('the init questions', () => {
    function clack(replies: readonly (string | symbol)[]): {
        port: ClackPort
        asked: string[]
    } {
        const asked: string[] = []
        const queue = [...replies]
        return {
            asked,
            port: {
                text: (options) => {
                    asked.push(`${options.message}=${options.initialValue}`)
                    return Promise.resolve(queue.shift()!)
                },
                isCancel: (value): value is symbol => typeof value === 'symbol',
            },
        }
    }

    test('three questions with the defaults; an answer cleared to nothing takes its default', async () => {
        const { port, asked } = clack(['./app.css', '', '  ./out.css '])
        const answers = await new ClackPrompter(() =>
            Promise.resolve(port)
        ).answers(DEFAULT_INIT_ANSWERS)
        assert.deepEqual(asked, [
            'CSS input path=./src/styles.css',
            'Source include pattern=./src/**/*.{ts,tsx}',
            'CSS output path=./tx-build/styles.css',
        ])
        assert.deepEqual(answers, {
            cssPath: './app.css',
            includePattern: './src/**/*.{ts,tsx}',
            outputPath: './out.css',
        })
    })

    test('a cancel at any question answers null: init exits 1 and writes nothing', async () => {
        const root = tempProject({ 'package.json': '{ "private": true }\n' })
        const before = fs.readdirSync(root, { recursive: true }).sort()
        const { port } = clack(['./src/styles.css', Symbol('cancel')])
        const { frames, terminal } = recordingTerminal()
        const text = recorder()
        const command = new InitCommand({
            ...TEXT_INIT_PARTS,
            interfaceFor: (cli) => ({
                prompter: new ClackPrompter(() => Promise.resolve(port)),
                reporter: new TuiInitReporter(cli.io, terminal),
            }),
        })
        const code = await new CliProgram(
            {
                version: '0.0.0',
                io: text.io,
                cwd: root,
                env: {},
                isTTY: true,
                startSession: () =>
                    Promise.reject(
                        new Error('not started')
                    ) as Promise<Session>,
            },
            [command]
        ).run(['init'])
        assert.equal(code, 1)
        assert.deepEqual(
            fs.readdirSync(root, { recursive: true }).sort(),
            before
        )
        assert.equal(fs.existsSync(path.join(root, 'tx.config.ts')), false)
        assert.deepEqual(
            frames.map((frame) => [
                frame.tone,
                frame.lines.map((line) => line.text),
            ]),
            [
                ['note', []],
                ['error', ['tx init cancelled; nothing was written']],
            ]
        )
    })
})
