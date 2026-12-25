import { type CliContext, CliProgram } from '@tailwind-x/cli'
import { describe, expect, test } from 'vitest'

function capture() {
    const out: string[] = []
    const err: string[] = []
    return {
        io: {
            stdout: (text: string) => out.push(text),
            stderr: (text: string) => err.push(text),
        },
        out,
        err,
    }
}

const noSession: CliContext['startSession'] = () => {
    throw new Error('no session in this test')
}

describe('tx', () => {
    test('tx version and tx --version print the version and exit 0', async () => {
        for (const args of [['version'], ['--version'], ['-V']]) {
            const { io, out } = capture()
            expect(
                await new CliProgram({
                    version: '1.2.3',
                    io,
                    startSession: noSession,
                }).run(args)
            ).toBe(0)
            expect(out.join('')).toBe('1.2.3\n')
        }
    })

    test('an unknown command is a usage error: exit 2 with a message on stderr', async () => {
        const { io, out, err } = capture()
        expect(
            await new CliProgram({
                version: '1.2.3',
                io,
                startSession: noSession,
            }).run(['nope'])
        ).toBe(2)
        expect(out.join('')).toBe('')
        expect(err.join('')).toMatch(/unknown command 'nope'/u)
    })
})
