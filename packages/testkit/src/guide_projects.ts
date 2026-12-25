/**
 * The executable guides' markers. A fenced block whose info string has `file=<path>` is a file of the
 * guide's project `main`, or of `project=<name>`. `expect=TXnnnn` on any block of a project makes it a failure example:
 * its build must fail with that code. `css=<class>,<class>` names classes the built CSS must hold a rule for. A block
 * with `run=tx` holds `tx` command lines, run in order against the project after its build; each must exit 0, unless
 * the block says `expect=TXnnnn`, when it must fail with that code; a `#` starts a comment.
 */
import { type FencedBlock, fencedBlocks } from './markdown.ts'

/** One `run=tx` block: its command lines (without `tx`), and the code it must fail with, if any. */
export interface GuideRun {
    readonly commands: readonly (readonly string[])[]
    readonly expected: string | null
    readonly line: number
}

export interface GuideProject {
    readonly name: string
    /** The project's files by path, as the guide writes them. */
    readonly files: Readonly<Record<string, string>>
    /** The code the project's build must fail with, or `null` when it builds. */
    readonly expected: string | null
    /** Classes the built CSS must hold a rule for. */
    readonly css: readonly string[]
    readonly runs: readonly GuideRun[]
}

interface Draft {
    files: Record<string, string>
    expected: string | null
    css: string[]
    runs: GuideRun[]
}

const marker = (info: string, name: string): string | null =>
    new RegExp(`(?:^|\\s)${name}=(\\S+)`, 'u').exec(info)?.[1] ?? null

/** A `tx` command line split into its arguments: words, or double-quoted strings. */
export function commandArguments(line: string): string[] {
    const words = [...line.matchAll(/"([^"]*)"|(\S+)/gu)].map(
        (match) => match[1] ?? match[2]!
    )
    if (words[0] !== 'tx') throw new Error(`not a tx command line: ${line}`)
    return words.slice(1)
}

function runOf(block: FencedBlock, expected: string | null): GuideRun {
    return {
        commands: block.text
            .split('\n')
            .map((line) => line.replace(/(?:^|\s)#.*$/u, '').trim())
            .filter((line) => line !== '')
            .map(commandArguments),
        expected,
        line: block.line,
    }
}

/** The projects a guide's marked blocks describe, by name, in the order they first appear. */
export function guideProjects(markdown: string): Map<string, GuideProject> {
    const drafts = new Map<string, Draft>()
    for (const block of fencedBlocks(markdown)) {
        const file = marker(block.info, 'file')
        const run = marker(block.info, 'run')
        if (file === null && run === null) continue
        if (run !== null && run !== 'tx')
            throw new Error(`line ${block.line}: run=${run} is not run=tx`)
        const name = marker(block.info, 'project') ?? 'main'
        let draft = drafts.get(name)
        if (!draft) {
            draft = { files: {}, expected: null, css: [], runs: [] }
            drafts.set(name, draft)
        }
        const expected = marker(block.info, 'expect')
        if (expected !== null && !/^TX\d{4}$/u.test(expected))
            throw new Error(`line ${block.line}: expect=${expected}`)
        if (run !== null) {
            draft.runs.push(runOf(block, expected))
            continue
        }
        draft.files[file!] = block.text
        if (expected !== null) draft.expected = expected
        draft.css.push(...(marker(block.info, 'css')?.split(',') ?? []))
    }
    return new Map(
        [...drafts].map(([name, draft]) => [name, { name, ...draft }])
    )
}
