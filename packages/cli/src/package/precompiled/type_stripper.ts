import { TxError } from '@tailwind-x/model'

/** Removes TypeScript syntax from a module, keeping JSX and everything else as written. */
export interface TypeStripper {
    strip(fileName: string, code: string): Promise<string>
}

interface OxcTransform {
    transform(
        fileName: string,
        code: string,
        options: Record<string, unknown>
    ): Promise<{
        readonly code: string
        readonly errors: readonly { readonly message: string }[]
    }>
}

/**
 * Type stripping with oxc-transform, pinned to oxc-parser's version and loaded on first use, so only
 * `tx package` loads it. JSX is preserved and no source map is made. A module it cannot transform is TX1601: the
 * package has content tx package cannot emit.
 */
export class OxcTypeStripper implements TypeStripper {
    #oxc: Promise<OxcTransform> | null = null

    async strip(fileName: string, code: string): Promise<string> {
        this.#oxc ??=
            import('oxc-transform') as unknown as Promise<OxcTransform>
        const result = await (
            await this.#oxc
        ).transform(fileName, code, {
            jsx: 'preserve',
            sourcemap: false,
        })
        if (result.errors.length > 0)
            throw new TxError(
                'TX1601',
                `${fileName} cannot be emitted as JavaScript: ${result.errors.map((error) => error.message).join('; ')}`
            )
        return result.code
    }
}
