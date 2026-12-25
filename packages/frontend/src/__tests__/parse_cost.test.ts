/**
 * Parse time per corpus file with oxc-parser (and with the ScopeTracker) against the
 * TypeScript 6 path (`createSourceFile`, and with the binder answering every identifier). Reported, never asserted:
 * the numbers depend on machine load, which the report states.
 */
import { Buffer } from 'node:buffer'
import ts from '@typescript/typescript6'
import { expect, test } from 'vitest'
import { OxcSourceParser, ScopeTracker, SourceText } from '../index.ts'
import { corpusFiles } from './support/corpus.ts'
import { parseWithTypeScript, typeScriptAnswers } from './support/ts_oracle.ts'

const ROUNDS = 7

function median(values: number[]): number {
    const sorted = values.toSorted((a, b) => a - b)
    return sorted[Math.floor(sorted.length / 2)]!
}

function time(run: () => void): number {
    const samples: number[] = []
    for (let round = 0; round < ROUNDS; round += 1) {
        const start = performance.now()
        run()
        samples.push(performance.now() - start)
    }
    return median(samples)
}

test('raw transfer and JSON deserialization give the same program for every corpus file', () => {
    const raw = new OxcSourceParser({ rawTransfer: true })
    const json = new OxcSourceParser({ rawTransfer: false })
    let compared = 0
    for (const file of corpusFiles()) {
        const left = raw.parse(file.fileName, new SourceText(file.text))
        const right = json.parse(file.fileName, new SourceText(file.text))
        expect(left.ok, `${file.label}`).toBe(right.ok)
        if (!left.ok || !right.ok) continue
        expect(JSON.stringify(left.program), `${file.label}`).toBe(
            JSON.stringify(right.program)
        )
        expect(left.comments, `${file.label}`).toEqual(right.comments)
        compared += 1
    }
    expect(compared).toBeGreaterThan(100)
}, 120_000)

test('parse cost: oxc-parser (+ ScopeTracker) against TypeScript 6 (+ binder) per corpus file', () => {
    const parser = new OxcSourceParser()
    const jsonParser = new OxcSourceParser({ rawTransfer: false })
    expect(parser.rawTransfer).toBe(true)
    const files = corpusFiles().filter(
        (file) => parser.parse(file.fileName, new SourceText(file.text)).ok
    )
    const paths = {
        oxcParseJson: (fileName: string, text: string) => {
            jsonParser.parse(fileName, new SourceText(text))
        },
        oxcParse: (fileName: string, text: string) => {
            parser.parse(fileName, new SourceText(text))
        },
        oxcParseAndScopes: (fileName: string, text: string) => {
            const parsed = parser.parse(fileName, new SourceText(text))
            if (parsed.ok) ScopeTracker.of(parsed.program, text)
        },
        typeScriptParse: (fileName: string, text: string) => {
            parseWithTypeScript(fileName, text)
        },
        typeScriptParseAndBinder: (fileName: string, text: string) => {
            typeScriptAnswers(fileName, text)
        },
    }
    type PathName = keyof typeof paths
    const totals: Record<PathName, number> = {
        oxcParseJson: 0,
        oxcParse: 0,
        oxcParseAndScopes: 0,
        typeScriptParse: 0,
        typeScriptParseAndBinder: 0,
    }
    const ratios: number[] = []
    const scopeRatios: number[] = []
    let bytes = 0
    for (const file of files) {
        bytes += Buffer.byteLength(file.text)
        for (const run of Object.values(paths)) run(file.fileName, file.text)
        const measured = {} as Record<PathName, number>
        for (const [name, run] of Object.entries(paths) as [
            PathName,
            (fileName: string, text: string) => void,
        ][]) {
            measured[name] = time(() => run(file.fileName, file.text))
            totals[name] += measured[name]
        }
        ratios.push(measured.typeScriptParse / measured.oxcParse)
        scopeRatios.push(
            measured.typeScriptParseAndBinder / measured.oxcParseAndScopes
        )
    }
    const round = (value: number) => Math.round(value * 100) / 100
    const report = {
        files: files.length,
        bytes,
        rounds: ROUNDS,
        totalMs: Object.fromEntries(
            Object.entries(totals).map(([name, value]) => [name, round(value)])
        ),
        medianRatioTypeScriptParseOverOxcParse: round(median(ratios)),
        medianRatioTypeScriptBinderOverOxcScopes: round(median(scopeRatios)),
        typescriptVersion: ts.version,
    }
    process.stdout.write(`parse-cost ${JSON.stringify(report)}\n`)
    expect(files.length).toBeGreaterThan(100)
}, 300_000)
