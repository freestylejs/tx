// Splits generated CSS into its top-level cascade layers so the CSS tab can
// show where the bytes are. This reads the engine's output; it never changes it.
export interface CssLayer {
    readonly name: string
    readonly bytes: number
    readonly rules: number
}

export function splitLayers(css: string): readonly CssLayer[] {
    const totals = new Map<string, { bytes: number; rules: number }>()
    const add = (name: string, text: string, rules: number) => {
        const entry = totals.get(name) ?? { bytes: 0, rules: 0 }
        entry.bytes += new TextEncoder().encode(text).byteLength
        entry.rules += rules
        totals.set(name, entry)
    }
    let index = 0
    while (index < css.length) {
        const rest = css.slice(index)
        const leading = /^\s*/u.exec(rest)![0].length
        index += leading
        if (index >= css.length) break
        const start = index
        const brace = css.indexOf('{', index)
        const semicolon = css.indexOf(';', index)
        if (brace === -1 || (semicolon !== -1 && semicolon < brace)) {
            // A statement such as `@layer theme, base;` or `@import ...;`.
            const end = semicolon === -1 ? css.length : semicolon + 1
            add('statements', css.slice(start, end), 1)
            index = end
            continue
        }
        let depth = 0
        let end = brace
        for (; end < css.length; end += 1) {
            const char = css[end]
            if (char === '{') depth += 1
            else if (char === '}') {
                depth -= 1
                if (depth === 0) break
            }
        }
        const prelude = css.slice(start, brace).trim()
        const block = css.slice(start, end + 1)
        const layer = /^@layer\s+([\w-]+)\s*$/u.exec(prelude)
        const inner = css.slice(brace + 1, end)
        const rules = (inner.match(/\{/gu) ?? []).length || 1
        add(
            layer?.[1] ??
                (prelude.startsWith('@')
                    ? (prelude.split(/\s/u)[0] ?? prelude)
                    : 'unlayered'),
            block,
            rules
        )
        index = end + 1
    }
    const order = ['theme', 'base', 'components', 'utilities', 'properties']
    return [...totals]
        .map(([name, value]) => ({ name, ...value }))
        .sort((left, right) => {
            const a = order.indexOf(left.name)
            const b = order.indexOf(right.name)
            return (a === -1 ? 99 : a) - (b === -1 ? 99 : b)
        })
}

export async function compressedBytes(
    text: string,
    format: 'gzip' | 'deflate' = 'gzip'
): Promise<number> {
    const stream = new Blob([text])
        .stream()
        .pipeThrough(new CompressionStream(format))
    return (await new Response(stream).arrayBuffer()).byteLength
}

export function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}
