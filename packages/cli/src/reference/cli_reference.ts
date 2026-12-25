import { type CliCommand, CliProgram, DEFAULT_COMMANDS } from '../program.ts'

/** What `tx <args>` prints on stdout, help and usage included (the program never starts a session for help). */
async function printed(
    commands: readonly CliCommand[],
    args: readonly string[]
): Promise<string> {
    let out = ''
    await new CliProgram(
        {
            version: '0.0.0',
            io: {
                stdout: (text) => {
                    out += text
                },
                stderr: () => {},
            },
            env: {},
            isTTY: false,
            startSession: () => {
                throw new Error('help starts no session')
            },
        },
        commands
    ).run(args)
    return out
}

/** The command names `tx --help` lists, in its order, without `help`. */
function commandNames(help: string): string[] {
    const [, list = ''] = help.split(/^Commands:\n/mu)
    return list
        .split('\n')
        .map((line) => /^ {2}(\S+)/u.exec(line)?.[1])
        .filter((name): name is string => name !== undefined && name !== 'help')
}

const fence = (text: string) => `\`\`\`text\n${text.trimEnd()}\n\`\`\`\n`

/**
 * `docs/reference/cli.md`: every command of the `tx` program as its own help prints it, so the reference is the
 * program. `pnpm docs:cli` rewrites the page; a test holds them equal byte for byte.
 */
export async function renderCliReference(
    commands: readonly CliCommand[] = DEFAULT_COMMANDS
): Promise<string> {
    const root = await printed(commands, ['--help'])
    const sections = [
        '# CLI reference\n',
        '<!-- Rendered from the tx program by `pnpm docs:cli`; do not edit by hand. -->\n',
        'Each section is what `tx <command> --help` prints. What a command does, its output formats and its exit codes are in the [integrations guide](../guides/integrations.md#cli); every diagnostic is in the [diagnostics reference](diagnostics.md).\n',
        '## `tx`\n',
        fence(root),
    ]
    for (const name of commandNames(root))
        sections.push(
            `## \`tx ${name}\`\n`,
            fence(await printed(commands, [name, '--help']))
        )
    return sections.join('\n')
}
