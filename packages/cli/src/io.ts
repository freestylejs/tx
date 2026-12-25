/** Where the CLI writes: injected so commands are testable without a process. */
export interface CliIo {
    stdout(text: string): void
    stderr(text: string): void
}

/** The process's own streams. */
export const processIo: CliIo = {
    stdout: (text) => {
        process.stdout.write(text)
    },
    stderr: (text) => {
        process.stderr.write(text)
    },
}
