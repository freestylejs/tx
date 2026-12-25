import {
    compareUtf8,
    renderDiagnosticsReference,
    TX_DIAGNOSTIC_CATALOG,
    type TxDiagnosticCatalogEntry,
} from '@tailwind-x/model'
import { type Command, Option } from 'commander'
import type { CliCommand, CliContext, CliExit } from '../program.ts'
import { REPORT_FORMATS, type ReportFormat } from '../report/reporter.ts'

/**
 * `tx explain <code>` and `tx explain` (integrations guide, "Output formats"): what a code means, its usual causes, how
 * to fix it and an example, from the model's diagnostics catalogue. `pretty` prints the code's section of the
 * diagnostics reference itself (`docs/reference/diagnostics.md`, rendered from the same catalogue), so the terminal and
 * the page say the same thing; `line` prints one field per line and `json` the catalogue entry. An unknown code exits
 * 1 with the nearest codes.
 */

const CATALOG = TX_DIAGNOSTIC_CATALOG as Readonly<
    Record<string, TxDiagnosticCatalogEntry>
>
const CODES: readonly string[] = Object.keys(CATALOG).sort(compareUtf8)

/** Each code's section of the reference page, as the page writes it. */
let sections: ReadonlyMap<string, string> | null = null

export function referenceSection(code: string): string | undefined {
    if (sections === null) {
        const map = new Map<string, string>()
        const page = renderDiagnosticsReference()
        for (const part of page.split(/\n(?=#{2,3} )/u)) {
            const match = /^### (TX\d{4}):/u.exec(part)
            if (match) map.set(match[1]!, part.replace(/\n+$/u, ''))
        }
        sections = map
    }
    return sections.get(code)
}

/** The range a code is listed under: TX0xxx, then TX1xxx by hundreds. */
const rangeOf = (code: string) =>
    code.startsWith('TX0') ? 'TX0xxx' : `${code.slice(0, 4)}xx`

const single = (text: string) => text.replace(/\r?\n/gu, '\\n')

function fieldLines(entry: TxDiagnosticCatalogEntry): string[] {
    const at = `${entry.code}:`
    return [
        `${at} title: ${single(entry.title)}`,
        `${at} summary: ${single(entry.summary)}`,
        ...(entry.reserved
            ? [`${at} reserved: ${single(entry.reserved)}`]
            : []),
        ...entry.causes.map((cause) => `${at} cause: ${single(cause)}`),
        `${at} fix: ${single(entry.fix)}`,
        ...(entry.example
            ? [
                  `${at} wrong: ${single(entry.example.wrong)}`,
                  `${at} right: ${single(entry.example.right)}`,
              ]
            : []),
        ...(entry.guide ? [`${at} guide: ${entry.guide}`] : []),
    ]
}

/** The closest codes by edit distance (an adjacent swap is one edit), at most three. */
export function nearestCodes(code: string): string[] {
    const ranked = CODES.map((candidate) => ({
        candidate,
        distance: distance(code, candidate),
    })).sort(
        (left, right) =>
            left.distance - right.distance ||
            compareUtf8(left.candidate, right.candidate)
    )
    const best = ranked[0]!.distance
    return ranked
        .filter((item) => item.distance === best)
        .slice(0, 3)
        .map((item) => item.candidate)
}

function distance(left: string, right: string): number {
    const d = Array.from({ length: left.length + 1 }, (_, row) =>
        Array.from({ length: right.length + 1 }, (_unused, column) =>
            row === 0 ? column : column === 0 ? row : 0
        )
    )
    for (let row = 1; row <= left.length; row++)
        for (let column = 1; column <= right.length; column++) {
            const cost = left[row - 1] === right[column - 1] ? 0 : 1
            d[row]![column] = Math.min(
                d[row - 1]![column]! + 1,
                d[row]![column - 1]! + 1,
                d[row - 1]![column - 1]! + cost
            )
            if (
                row > 1 &&
                column > 1 &&
                left[row - 1] === right[column - 2] &&
                left[row - 2] === right[column - 1]
            )
                d[row]![column] = Math.min(
                    d[row]![column]!,
                    d[row - 2]![column - 2]! + 1
                )
        }
    return d[left.length]![right.length]!
}

export class ExplainCommand implements CliCommand {
    register(program: Command, context: CliContext, exit: CliExit): void {
        program
            .command('explain')
            .description(
                'Print what a TX code means, its causes, its fix and an example; without a code, list every code'
            )
            .argument('[code]', 'a TXnnnn code')
            .addOption(
                new Option(
                    '--format <format>',
                    'pretty (the reference text), line or json; TX_FORMAT sets it'
                )
            )
            .action(
                (code: string | undefined, options: { format?: string }) => {
                    const chosen = options.format ?? context.env?.TX_FORMAT
                    const format =
                        chosen === undefined || chosen === ''
                            ? 'pretty'
                            : (REPORT_FORMATS as readonly string[]).includes(
                                    chosen
                                )
                              ? (chosen as ReportFormat)
                              : null
                    if (format === null) {
                        context.io.stderr(
                            `${options.format === undefined ? 'TX_FORMAT=' : '--format '}${chosen} is not a format; use pretty, line or json\n`
                        )
                        exit(2)
                        return
                    }
                    exit(
                        code === undefined
                            ? this.#list(format, context)
                            : this.#one(code, format, context)
                    )
                }
            )
    }

    #list(format: ReportFormat, context: CliContext): number {
        if (format === 'json') {
            const codes = CODES.map((code) => ({
                code,
                title: CATALOG[code]!.title,
            }))
            context.io.stdout(`${JSON.stringify({ format: 1, codes })}\n`)
            return 0
        }
        const lines: string[] = []
        let range = ''
        for (const code of CODES) {
            if (format === 'pretty' && rangeOf(code) !== range) {
                if (range !== '') lines.push('')
                range = rangeOf(code)
                lines.push(range)
            }
            lines.push(`${code}  ${CATALOG[code]!.title}`)
        }
        context.io.stdout(`${lines.join('\n')}\n`)
        return 0
    }

    #one(requested: string, format: ReportFormat, context: CliContext): number {
        const code = requested.toUpperCase()
        const entry = CATALOG[code]
        if (entry === undefined) {
            const nearest = nearestCodes(code)
            if (format === 'json')
                context.io.stdout(
                    `${JSON.stringify({ format: 1, unknown: requested, nearest })}\n`
                )
            else
                context.io.stderr(
                    `tx: ${requested} is not a TX code; nearest: ${nearest.join(', ')}\n`
                )
            return 1
        }
        if (format === 'json')
            context.io.stdout(`${JSON.stringify({ format: 1, ...entry })}\n`)
        else
            context.io.stdout(
                `${format === 'line' ? fieldLines(entry).join('\n') : referenceSection(code)!}\n`
            )
        return 0
    }
}
