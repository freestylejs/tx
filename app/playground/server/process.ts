// Child processes without blocking the server's event loop.
import { spawn } from 'node:child_process'
import { consumerEnv } from '../../../scripts/packed/shell.mjs'

export interface RunResult {
    readonly code: number
    readonly output: string
}

/** The environment of an application's own process: no package manager's script-runner state. */
export function applicationEnv(
    extra: Readonly<Record<string, string>> = {}
): NodeJS.ProcessEnv {
    return Object.fromEntries(
        Object.entries(consumerEnv(extra)).flatMap(([name, value]) =>
            typeof value === 'string' ? [[name, value]] : []
        )
    )
}

/** Runs `command` to its end and returns its exit code and combined output. */
export function runAsync(
    command: string,
    argv: readonly string[],
    cwd: string,
    env: NodeJS.ProcessEnv = applicationEnv()
): Promise<RunResult> {
    return new Promise((resolve) => {
        const child = spawn(command, argv, {
            cwd,
            env,
            stdio: ['ignore', 'pipe', 'pipe'],
        })
        let output = ''
        const collect = (chunk: Buffer) => {
            output += chunk.toString()
        }
        child.stdout.on('data', collect)
        child.stderr.on('data', collect)
        child.on('error', (error) =>
            resolve({ code: 1, output: `${error.message}\n${output}` })
        )
        child.on('close', (code) => resolve({ code: code ?? 1, output }))
    })
}
