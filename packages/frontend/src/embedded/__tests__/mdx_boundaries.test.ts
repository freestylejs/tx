import { expect, test } from 'vitest'
import { ModuleAnalyzer } from '../../analysis/module_analyzer.ts'
import { EmbeddedFile } from '../index.ts'

const analyzer = new ModuleAnalyzer({ capacity: 0 })
const esm =
    "import { tx } from '@tailwind-x/core'\nexport const card = tx.style({ padding: 'p-2' })\n"
const example = esm + '{tx.className(card)}\n'

test.each([
    ['- ```js\n', '  ', '  ```\n'],
    ['12. ~~~~tsx\n', '    ', '    ~~~~~\n'],
    ['> ```js\n', '> ', '> ```\n'],
    ['> - ```js\n', '>   ', '>   ```\n'],
    ['-\t```js\n', '    ', '    ```\n'],
    ['> > 1) ~~~js\n', '> >    ', '> >    ~~~\n'],
    ['  -   ```js\n', '      ', '      ```\n'],
    ['- Example\n\n  ```js\n', '  ', '  ```\n'],
    ['- Outer\n  - Inner\n\n    ~~~js\n', '    ', '    ~~~\n'],
    ['- ```js\n', '  ', ''],
    ['> ```js\n', '> ', ''],
])('MDX excludes container fences: %s', (open, indent, close) => {
    const sample =
        open +
        example
            .trimEnd()
            .split('\n')
            .map((line) => indent + line)
            .join('\n') +
        '\n' +
        close +
        '\n'
    const only = analyzer.analyze('Guide.mdx', sample)
    expect(only.facade).toBeNull()
    expect(only.calls).toEqual([])
    expect(only.diagnostics).toEqual([])
    expect(only.projection).toBe(sample)
    const source = sample + esm + '\n# Real\n\n{tx.className(card)}'
    const result = analyzer.analyze('Guide.mdx', source)
    expect(result.facade?.ranges).toEqual([
        [sample.length, sample.length + esm.indexOf('\n')],
    ])
    expect(result.calls.map((call) => source.slice(...call.range))).toEqual([
        "tx.style({ padding: 'p-2' })",
    ])
    expect(result.projection.startsWith(sample)).toBe(true)
    expect(result.diagnostics.map((d) => d.code)).toEqual(['TX1501'])
    expect(result.diagnostics[0]?.details).toMatchObject({
        range: [
            source.lastIndexOf('tx.className'),
            source.lastIndexOf('tx.className') + 2,
        ],
    })
})

test.each([
    'export const example = <>\n  <p>Hello</p>\n</>\n',
    'export const example = <>\n  <p>Hello</p>\n\n  <p>World</p>\n</>\n',
    'export const example = (\n  <section title={`a ${1 + 2}`}>\n    <p>Hello</p>\n\n    <p>World</p>\n  </section>\n)\n',
    'export const example = <Component\n  value={1 > 0 ? "yes" : "no"}\n/>\n',
])('MDX JSX exports end at the actual statement boundary: %s', (statement) => {
    const prelude = esm + statement
    const source = prelude + '\n# Prose\n\n{tx.className(card)}'
    const regions = EmbeddedFile.of('Guide.mdx', source)?.regions
    expect(
        regions?.scripts.map((region) => source.slice(region.start, region.end))
    ).toEqual([prelude + '\n'])
    const result = analyzer.analyze('Guide.mdx', source)
    expect(result.calls.map((call) => source.slice(...call.range))).toEqual([
        "tx.style({ padding: 'p-2' })",
    ])
    expect(result.diagnostics.map((d) => d.code)).toEqual(['TX1501'])
    expect(result.diagnostics[0]?.details).toMatchObject({
        range: [
            source.lastIndexOf('tx.className'),
            source.lastIndexOf('tx.className') + 2,
        ],
    })
    expect(result.projection.endsWith('# Prose\n\n{tx.className(card)}')).toBe(
        true
    )
})

test.each(['Ordinary Markdown prose\n\n', '\n[label](/docs)\n\n'])(
    'MDX JSX does not absorb adjacent Markdown: %s',
    (prose) => {
        const prelude = esm + 'export const example = <><p>Hello</p></>\n'
        const source = prelude + prose + '{tx.className(card)}'
        const result = analyzer.analyze('Guide.mdx', source)
        expect(result.calls.map((call) => source.slice(...call.range))).toEqual(
            ["tx.style({ padding: 'p-2' })"]
        )
        expect(result.diagnostics.map((d) => d.code)).toEqual(['TX1501'])
        expect(result.projection.endsWith(prose + '{tx.className(card)}')).toBe(
            true
        )
        const region = EmbeddedFile.of('Guide.mdx', source)?.regions.scripts[0]
        expect(region?.end).toBe(
            prelude.length + (prose.startsWith('\n') ? 1 : 0)
        )
    }
)

test('MDX continues to later executable declarations after a JSX export', () => {
    const prelude =
        esm +
        'export const example = <>\n<p>Hello</p>\n</>\n\nexport const shown = tx.className(card)\n\n'
    const source = prelude + '# Prose\n\n{shown}'
    const result = analyzer.analyze('Guide.mdx', source)
    expect(result.diagnostics).toEqual([])
    expect(result.calls.map((call) => source.slice(...call.range))).toEqual([
        "tx.style({ padding: 'p-2' })",
        'tx.className(card)',
    ])
    expect(EmbeddedFile.of('Guide.mdx', source)?.regions.scripts[0]?.end).toBe(
        prelude.length
    )
})
