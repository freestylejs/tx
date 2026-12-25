import { Buffer } from 'node:buffer'
import { createRequire } from 'node:module'
import { TxError } from '@tailwind-x/model'
import type { transform as LightningTransform } from 'lightningcss'

/** The minifier `build.minify` names: a dependency of this package, as a bundler's minifier is of the bundler. */
const MINIFIER = 'lightningcss'

/**
 * `build.minify` (configuration reference, `build`): LightningCSS minifies the CSS file a one-shot build writes, the
 * CSS Tailwind printed, without changing its rules. It is loaded on the first minification, so a build that does not
 * minify never loads its native binding. A failure is a TX0001 diagnostic of the entry, and nothing is written.
 */
export class CssMinifier {
    #transform: typeof LightningTransform | null = null

    minify(css: string, entryId: string): string {
        try {
            this.#transform ??= (
                createRequire(import.meta.url)(MINIFIER) as {
                    readonly transform: typeof LightningTransform
                }
            ).transform
            const { code } = this.#transform({
                filename: `${entryId}.css`,
                code: Buffer.from(css, 'utf8'),
                minify: true,
            })
            return Buffer.from(code).toString('utf8')
        } catch (error) {
            const reason =
                error instanceof Error ? error.message : String(error)
            throw new TxError(
                'TX0001',
                `build.minify: ${MINIFIER} could not minify the CSS of entry ${entryId}: ${reason}`,
                {
                    entryId,
                    details: { key: 'build.minify' },
                    suggestedResolution:
                        'Install the project again so lightningcss and its native binding are present, or turn build.minify off.',
                }
            )
        }
    }
}
