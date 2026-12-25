/**
 * The report formats (integrations guide, "Output formats"), as goldens over one fixed run: `line` exactly as the guide
 * shows it, `pretty` with TX0010 on stderr first, `json` validating against the shipped `diagnostics.schema.json`.
 * Every format lists diagnostics by file, then line and column, with project-relative paths and no stack.
 */
import type { TxDiagnostic } from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import {
    type ClassExplanation,
    explainAnswers,
} from '../report/explain_report.ts'
import {
    reportDocument,
    reporterFor,
    type RunReport,
} from '../report/reporter.ts'
import { schemaErrors } from './support/schema.ts'

const ROOT = '/work/app'

const DIAGNOSTICS: TxDiagnostic[] = [
    {
        code: 'TX1202',
        message: 'p-nope is not a class of your Tailwind',
        entryId: 'app',
        location: { file: `${ROOT}/src/card.ts`, line: 2, column: 5 },
        candidate: 'p-nope',
        key: 'padding',
        details: { range: [10, 16], stack: 'Error\n    at x' },
    },
    {
        code: 'TX1209',
        message: 'paddng is not an authoring key',
        entryId: 'app',
        location: { file: `${ROOT}/src/ui/Button.tsx`, line: 4, column: 13 },
        suggestedResolution: 'Write padding.',
        propertyPath: ['paddng'],
    },
    {
        code: 'TX0010',
        message: 'include ./scr/**/*.ts of entry app matches no file',
        entryId: 'app',
        suggestedResolution: 'Fix the pattern in tx.config.ts.',
    },
    {
        code: 'TX1268',
        message: `@custom-variant dark is replaced, see ${ROOT}/src/styles.css`,
        entryId: 'app',
        location: { file: `${ROOT}/src/card.ts`, line: 1, column: 1 },
    },
    {
        code: 'TX1209',
        message: 'paddng is not an authoring key',
        entryId: 'app',
        location: { file: `${ROOT}/src/ui/Button.tsx`, line: 4, column: 13 },
        suggestedResolution: 'Write padding.',
    },
]

const run = (overrides: Partial<RunReport> = {}): RunReport => ({
    command: 'check',
    version: '1.0.0',
    root: ROOT,
    elapsedMs: 12.4,
    scope: { entries: [], all: true },
    entries: [{ id: 'app', status: 'error', candidates: 3 }],
    diagnostics: DIAGNOSTICS,
    fallbackFile: `${ROOT}/tx.config.ts`,
    ...overrides,
})

function render(format: 'pretty' | 'line' | 'json', report: RunReport) {
    const out: string[] = []
    const err: string[] = []
    reporterFor(format, {
        stdout: (text) => out.push(text),
        stderr: (text) => err.push(text),
    }).report(report)
    return { out: out.join(''), err: err.join('') }
}

const LINES = [
    'tx.config.ts: warning TX0010: include ./scr/**/*.ts of entry app matches no file',
    'tx.config.ts: fix TX0010: Fix the pattern in tx.config.ts.',
    'src/card.ts:1:1: warning TX1268: @custom-variant dark is replaced, see src/styles.css',
    'src/card.ts:2:5: error TX1202: p-nope is not a class of your Tailwind',
    'src/ui/Button.tsx:4:13: error TX1209: paddng is not an authoring key',
    'src/ui/Button.tsx:4:13: fix TX1209: Write padding.',
]

describe('report formats', () => {
    test('line: one line per diagnostic and fix, by file, line and column, each once; then the summary', () => {
        expect(render('line', run())).toEqual({
            out: `${[...LINES, 'tx: 2 errors, 2 warnings'].join('\n')}\n`,
            err: '',
        })
        expect(render('line', run({ diagnostics: [], entries: [] })).out).toBe(
            'tx: ok\n'
        )
        expect(render('line', run({ diagnostics: [], cycle: 3 })).out).toBe(
            'tx: cycle 3: ok\n'
        )
    })

    test('pretty: TX0010 on stderr before the progress view, then the line body', () => {
        expect(render('pretty', run())).toEqual({
            err: `${LINES.slice(0, 2).join('\n')}\n`,
            out: `${['tx check app: error, 3 classes', ...LINES.slice(2), 'tx: 2 errors, 2 warnings'].join('\n')}\n`,
        })
    })

    test('json: one document that validates; paths relative, details named fields only, no stack', () => {
        const { out } = render('json', run())
        expect(out.endsWith('\n') && !out.slice(0, -1).includes('\n')).toBe(
            true
        )
        const document = JSON.parse(out) as Record<string, unknown>
        expect(schemaErrors(document)).toEqual([])
        expect(document).toEqual({
            format: 1,
            tool: 'tailwind-x',
            version: '1.0.0',
            command: 'check',
            ok: false,
            elapsedMs: 12,
            scope: { entries: [], all: true },
            entries: [
                {
                    id: 'app',
                    status: 'error',
                    candidates: 3,
                    projectionMode: 'complete',
                },
            ],
            diagnostics: [
                {
                    code: 'TX0010',
                    severity: 'warning',
                    message:
                        'include ./scr/**/*.ts of entry app matches no file',
                    entryId: 'app',
                    location: { file: 'tx.config.ts' },
                    fix: 'Fix the pattern in tx.config.ts.',
                    explain: 'tx explain TX0010',
                },
                {
                    code: 'TX1268',
                    severity: 'warning',
                    message:
                        '@custom-variant dark is replaced, see src/styles.css',
                    entryId: 'app',
                    location: { file: 'src/card.ts', line: 1, column: 1 },
                    explain: 'tx explain TX1268',
                },
                {
                    code: 'TX1202',
                    severity: 'error',
                    message: 'p-nope is not a class of your Tailwind',
                    entryId: 'app',
                    location: { file: 'src/card.ts', line: 2, column: 5 },
                    explain: 'tx explain TX1202',
                    details: { candidate: 'p-nope', key: 'padding' },
                },
                {
                    code: 'TX1209',
                    severity: 'error',
                    message: 'paddng is not an authoring key',
                    entryId: 'app',
                    location: {
                        file: 'src/ui/Button.tsx',
                        line: 4,
                        column: 13,
                    },
                    fix: 'Write padding.',
                    explain: 'tx explain TX1209',
                    details: { propertyPath: ['paddng'] },
                },
            ],
        })
        expect(out).not.toContain(ROOT)
        expect(out).not.toContain('stack')
    })
})

const EXPLANATIONS: ClassExplanation[] = [
    {
        entryId: 'app',
        candidate: 'p-4',
        emitted: true,
        reason: 'raw-class',
        origins: [
            {
                file: `${ROOT}/src/app/App.tsx`,
                line: 4,
                column: 42,
                reason: 'raw-class',
            },
        ],
    },
    {
        entryId: 'app',
        candidate: 'bgg-blue-500',
        emitted: false,
        reason: 'not-a-class',
        nearest: 'bg-blue-500',
        origins: [],
    },
    {
        entryId: 'app',
        candidate: 'bg-brand',
        emitted: false,
        reason: 'other-entry',
        otherEntries: ['admin'],
        origins: [],
    },
    {
        entryId: 'app',
        candidate: 'gap-2',
        emitted: true,
        reason: 'tx-style',
        origins: Array.from({ length: 22 }, (_, index) => ({
            file: `${ROOT}/src/s${index}.ts`,
            line: index + 1,
            column: 1,
            reason: 'tx-style',
        })),
    },
]

describe('--explain <class>', () => {
    const asked = ['p-4', 'bgg-blue-500', 'bg-brand', 'gap-2']
    const explain = explainAnswers(asked, EXPLANATIONS, ROOT)
    const clean = run({
        diagnostics: [],
        entries: [{ id: 'app', status: 'ok', candidates: 3 }],
    })

    test('line: the guide example, other-entry, at most 20 origins then the count of the rest', () => {
        const lines = render('line', { ...clean, explain }).out.split('\n')
        expect(lines.slice(0, 5)).toEqual([
            'tx: note: explain p-4 in app: emitted (raw-class, superset)',
            'src/app/App.tsx:4:42: note: p-4 raw-class',
            'tx: note: explain bgg-blue-500 in app: not emitted (not-a-class; nearest bg-blue-500)',
            'tx: note: explain bg-brand in app: not emitted (other-entry: admin)',
            'tx: note: explain gap-2 in app: emitted (tx-style, superset)',
        ])
        expect(lines.slice(-4)).toEqual([
            'src/s19.ts:20:1: note: gap-2 tx-style',
            'tx: note: 2 more',
            'tx: ok',
            '',
        ])
    })

    test('json: the explain array validates; explainSkipped replaces it when the check has errors', () => {
        const document = reportDocument({ ...clean, explain })
        expect(schemaErrors(document)).toEqual([])
        const entries = (
            document.explain as {
                entries: { originCount: number; origins: unknown[] }[]
            }[]
        )[3]!.entries[0]!
        expect([entries.origins.length, entries.originCount]).toEqual([20, 22])

        const skipped = run({ explainSkipped: { entries: ['app'] } })
        expect(schemaErrors(reportDocument(skipped))).toEqual([])
        expect(reportDocument(skipped).explainSkipped).toEqual({
            reason: 'errors',
            entries: ['app'],
        })
        expect(render('line', skipped).out.split('\n').slice(-3)).toEqual([
            'tx: note: explain skipped: entry app has errors',
            'tx: 2 errors, 2 warnings',
            '',
        ])
    })
})
