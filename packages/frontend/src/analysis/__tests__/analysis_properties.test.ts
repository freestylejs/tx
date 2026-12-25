/**
 * Properties of every analysis, over the frontend corpus and handwritten cases: ranges lie on the text, owned ranges are
 * sorted and disjoint, the projection keeps every line's byte length and every unowned byte, analysis is deterministic,
 * and the memo answers by (file, content digest). The last test reports the analysis time per corpus file.
 */
import { Buffer } from 'node:buffer'
import { sha256 } from '@tailwind-x/model'
import { expect, test } from 'vitest'
import { corpusFiles } from '../../__tests__/support/corpus.ts'
import { ModuleAnalyzer } from '../module_analyzer.ts'
import type { ModuleAnalysis } from '../module_analysis.ts'
import { analyze, FACADE, rangesOf } from './support.ts'

const LINE = /\r\n|[\n\r\u2028\u2029]/u

/** Each violation of the range and projection properties, as text. */
function violations(text: string, analysis: ModuleAnalysis): readonly string[] {
    const found: string[] = []
    for (const { at, range } of rangesOf(analysis)) {
        if (!(range[0] >= 0 && range[0] <= range[1] && range[1] <= text.length))
            found.push(`${at} ${range}`)
    }
    let previous = -1
    for (const [start, end] of analysis.owned) {
        if (start <= previous || end <= start)
            found.push(`owned ${start},${end} after ${previous}`)
        previous = end
    }
    const projected = analysis.projection
        .split(LINE)
        .map((line) => Buffer.byteLength(line))
    const original = text.split(LINE).map((line) => Buffer.byteLength(line))
    if (projected.join() !== original.join())
        found.push('line byte lengths differ')
    const bytes = Buffer.from(text)
    const projection = Buffer.from(analysis.projection)
    if (bytes.length !== projection.length) found.push('byte length differs')
    for (let index = 0; index < bytes.length; index += 1) {
        if (bytes[index] !== projection[index] && projection[index] !== 0x20) {
            found.push(`byte ${index} changed to a non-space`)
            break
        }
    }
    return found
}

test('handwritten: ranges, owned ranges and the projection hold their properties', () => {
    const text = `${FACADE}// 한국어 주석 — ✓
const s = tx.style({ padding: 'p-4', $hover: { color: 'text-[✓]' } })
export const C = (on: boolean) => <p {...tx.props(on && s, tx.compose(s))}>한</p>\r\nconst x = 1\u2028const y = 2\u2029
`
    const analysis = analyze(text)
    expect(analysis.diagnostics).toEqual([])
    expect(violations(text, analysis)).toEqual([])
    expect(analysis.owned).toHaveLength(2)
    expect(analysis.projection).not.toContain('p-4')
    expect(analysis.projection).toContain('한국어')
    expect(analysis.projection.split(LINE)).toHaveLength(
        text.split(LINE).length
    )
})

test('corpus: every analysis holds the properties and is deterministic', () => {
    let analyzed = 0
    let withCalls = 0
    const byCode = new Map<string, number>()
    const failures: string[] = []
    for (const file of corpusFiles()) {
        const first = analyze(file.text, file.fileName)
        const second = analyze(file.text, file.fileName)
        if (JSON.stringify(first) !== JSON.stringify(second))
            failures.push(`${file.label}: not deterministic`)
        for (const violation of violations(file.text, first))
            failures.push(`${file.label}: ${violation}`)
        analyzed += 1
        if (first.calls.length > 0) withCalls += 1
        for (const diagnostic of first.diagnostics)
            byCode.set(diagnostic.code, (byCode.get(diagnostic.code) ?? 0) + 1)
    }
    const counts = [...byCode].toSorted(([left], [right]) =>
        left.localeCompare(right)
    )
    process.stdout.write(
        `[analysis corpus] ${analyzed} sources, ${withCalls} with tx calls, diagnostics ${JSON.stringify(counts)}\n`
    )
    expect(failures).toEqual([])
    expect(analyzed).toBeGreaterThan(100)
    expect(withCalls).toBeGreaterThan(30)
}, 120_000)

test('memo: the same (file, digest) answers the same analysis; other bytes or another file do not', () => {
    const analyzer = new ModuleAnalyzer({ capacity: 2 })
    const text = `${FACADE}const s = tx.style({ padding: 'p-1' })\n`
    const first = analyzer.analyze('a.ts', text)
    expect(first.source).toBe(sha256(text))
    expect(analyzer.analyze('a.ts', text)).toBe(first)
    expect(analyzer.analyze('b.ts', text)).not.toBe(first)
    expect(analyzer.analyze('a.ts', `${text}\n`)).not.toBe(first)
    expect(analyzer.analyze('a.ts', text)).not.toBe(first)
})

test('cost: analysis time per corpus file (reported, not asserted)', () => {
    const analyzer = new ModuleAnalyzer({ capacity: 0 })
    const files = corpusFiles()
    for (const file of files) analyzer.analyze(file.fileName, file.text)
    const samples: number[] = []
    let bytes = 0
    for (let round = 0; round < 5; round += 1) {
        const start = performance.now()
        for (const file of files) analyzer.analyze(file.fileName, file.text)
        samples.push(performance.now() - start)
    }
    for (const file of files) bytes += Buffer.byteLength(file.text)
    const median = samples.toSorted((left, right) => left - right)[2]!
    process.stdout.write(
        `[analysis cost] ${files.length} sources, ${(bytes / 1024).toFixed(0)} KiB: median ${median.toFixed(1)} ms per pass, ${((median / files.length) * 1000).toFixed(0)} µs per source, ${(median / (bytes / 1024 / 1024)).toFixed(1)} ms per MiB\n`
    )
    expect(samples).toHaveLength(5)
}, 120_000)
