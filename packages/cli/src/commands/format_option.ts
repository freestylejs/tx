import { Option } from 'commander'
import type { CliContext } from '../program.ts'
import { REPORT_FORMATS, type ReportFormat } from '../report/reporter.ts'

/** `--format pretty|line|json` (the CLI reference). */
export function formatOption(): Option {
    return new Option(
        '--format <format>',
        'pretty, line or json (default: pretty on a terminal, line otherwise; TX_FORMAT sets it)'
    )
}

const isFormat = (value: string): value is ReportFormat =>
    (REPORT_FORMATS as readonly string[]).includes(value)

/** The flag, else `TX_FORMAT`, else `pretty` on a terminal and `line` otherwise; `json` is never the default. */
export function resolveFormat(
    flag: string | undefined,
    context: CliContext
): ReportFormat | { readonly error: string } {
    const chosen = flag ?? context.env?.TX_FORMAT
    if (chosen === undefined || chosen === '')
        return context.isTTY ? 'pretty' : 'line'
    if (isFormat(chosen)) return chosen
    return {
        error: `${flag === undefined ? 'TX_FORMAT=' : '--format '}${chosen} is not a format; use pretty, line or json`,
    }
}
