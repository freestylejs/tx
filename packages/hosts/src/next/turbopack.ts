import { TxError } from '@tailwind-x/model'

/**
 * Whether Next.js selected Turbopack for this command. Next sets `TURBOPACK` in the process environment before it
 * loads `next.config` when Turbopack builds (`next dev` and `next build` in Next 16 without `--webpack`, or with
 * `--turbo`/`--turbopack`); with `--webpack` it is unset.
 */
export function turbopackSelected(
    env: Readonly<Record<string, string | undefined>>
): boolean {
    const mode = env.TURBOPACK
    return mode !== undefined && mode !== '' && mode !== '0' && mode !== 'false'
}

/** TX1811: Turbopack is not a build host of tailwind-x; the message names the fix, the `--webpack` flag (a host prints only the message). */
export function turbopackUnsupported(): TxError {
    return new TxError(
        'TX1811',
        'Turbopack is not a supported build host for tailwind-x; Next.js selected it for this command. Run Next with --webpack',
        {
            suggestedResolution:
                'Run Next with webpack: `next dev --webpack` and `next build --webpack` (Turbopack is the default in Next 16).',
        }
    )
}
