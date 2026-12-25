import { readFileSync } from 'node:fs'
import path from 'node:path'

interface ReportedDiagnostic {
    readonly code: string
    readonly message: string
    readonly location?: {
        readonly file: string
        readonly line: number
        readonly column: number
    }
    readonly suggestedResolution?: string
}

// Vite's own code frame: two lines of context and a gutter of at least three.
const FRAME_CONTEXT_LINES = 2
const FRAME_GUTTER_WIDTH = 3

function relativeFile(root: string, file: string): string {
    const relative = path.relative(root, file)
    return relative && !relative.startsWith('..') && !path.isAbsolute(relative)
        ? relative.split(path.sep).join('/')
        : file
}

/** The source lines around a 1-based location, in Vite's code-frame layout, with the caret under its column. */
function codeFrame(
    root: string,
    location: NonNullable<ReportedDiagnostic['location']>,
    read: ((file: string) => string | undefined) | undefined
): string[] {
    const file = path.isAbsolute(location.file)
        ? location.file
        : path.resolve(root, location.file)
    let source = read?.(file)
    if (source === undefined) {
        try {
            source = readFileSync(file, 'utf8')
        } catch {
            return []
        }
    }
    const lines = source.split(/\r?\n/u)
    if (location.line < 1 || location.line > lines.length) return []
    const first = Math.max(1, location.line - FRAME_CONTEXT_LINES)
    const last = Math.min(lines.length, location.line + FRAME_CONTEXT_LINES)
    const width = Math.max(FRAME_GUTTER_WIDTH, String(last).length + 1)
    const frame: string[] = []
    for (let line = first; line <= last; line += 1) {
        frame.push(`${String(line).padEnd(width)}|  ${lines[line - 1]}`)
        if (line === location.line)
            frame.push(
                `${' '.repeat(width)}|  ${' '.repeat(Math.max(0, location.column - 1))}^`
            )
    }
    return frame
}

/**
 * A failed build as a developer reads it in a terminal or a host's error view: every
 * diagnostic, where it is (project-relative), its code frame, and how to resolve it. A non-TX error is its message.
 * `read` gives the bytes a code frame shows for an absolute file, or `undefined` to read the disk: a host serving other
 * bytes (a Frame) frames those, never the disk's (session reference C3).
 */
export function formatDiagnostics(
    error: unknown,
    root: string,
    prefix = '',
    read?: (file: string) => string | undefined
): string {
    if (typeof error !== 'object' || error === null)
        return `${prefix}${String(error)}`
    const carrier = error as {
        readonly message?: unknown
        readonly diagnostics?: readonly ReportedDiagnostic[]
        readonly diagnostic?: ReportedDiagnostic
    }
    const diagnostics =
        carrier.diagnostics ?? (carrier.diagnostic ? [carrier.diagnostic] : [])
    if (diagnostics.length === 0)
        return `${prefix}${typeof carrier.message === 'string' ? carrier.message : String(error)}`
    const lines: string[] = []
    for (const diagnostic of diagnostics) {
        lines.push(`${prefix}${diagnostic.code}: ${diagnostic.message}`)
        if (diagnostic.location) {
            lines.push(
                `  at ${relativeFile(root, diagnostic.location.file)}:${diagnostic.location.line}:${diagnostic.location.column}`
            )
            for (const line of codeFrame(root, diagnostic.location, read))
                lines.push(`  ${line}`)
        }
        if (diagnostic.suggestedResolution)
            lines.push(`  ${diagnostic.suggestedResolution}`)
    }
    return lines.join('\n')
}
