/**
 * `withoutInlineSources`: a package's builds leave the entry's `@source inline()` classes to the app.
 * Every positive `inline()` rule goes, quoted arguments with parentheses or semicolons included; `not inline()` and
 * path sources stay.
 */
import { expect, test } from 'vitest'
import { withoutInlineSources } from '../child/state.ts'

test('positive inline() rules are removed; not inline() and path sources stay', () => {
    const css = [
        '@import "tailwindcss";',
        '@source inline("italic underline");',
        "@source inline('{hover:,}bg-red-{50,{100..900..100},950}');",
        '@source inline("content-[\'a;b(c)\']");',
        '@source not inline("container");',
        '@source "../shared";',
        '.card { color: red; }',
    ].join('\n')
    expect(withoutInlineSources(css).split('\n')).toEqual([
        '@import "tailwindcss";',
        '',
        '',
        '',
        '@source not inline("container");',
        '@source "../shared";',
        '.card { color: red; }',
    ])
})
