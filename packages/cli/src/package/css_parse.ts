import type { Root } from 'postcss'

/** Parses CSS into a PostCSS root (`postcss.parse`); injected so its users load no parser themselves. */
export type CssParse = (css: string) => Root

/** PostCSS's parser, loaded on first use: only `tx package` parses CSS. */
export async function postcssParse(): Promise<CssParse> {
    const { parse } = await import('postcss')
    return (css) => parse(css)
}
