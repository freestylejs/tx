import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
    isTxErrorCode,
    renderDiagnosticsReference,
    TX_DIAGNOSTIC_CATALOG,
    TX_ERROR_CODES,
    TxError,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const REFERENCE = path.join(REPO_ROOT, 'docs/reference/diagnostics.md')
const CATALOG_DIR = path.join(REPO_ROOT, 'packages/model/src/diagnostics')

const THROWN_CODE_PATTERNS: readonly RegExp[] = [
    /new\s+TxError\s*\(\s*['"](TX\d{4})['"]/gu,
    /\binvariant\s*\([^,]+,\s*['"](TX\d{4})['"]/gsu,
    /\bcode\s*:\s*['"](TX\d{4})['"]/gu,
]

function sourceFiles(directory: string, out: string[] = []): string[] {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const full = path.join(directory, entry.name)
        if (entry.isDirectory()) {
            if (
                ['__tests__', 'dist', 'node_modules', 'fixtures'].includes(
                    entry.name
                )
            )
                continue
            sourceFiles(full, out)
        } else if (/\.(?:ts|tsx|mts|js|mjs)$/u.test(entry.name)) out.push(full)
    }
    return out
}

describe('the diagnostics catalogue', () => {
    test('each entry is filed under its own code and is complete', () => {
        for (const [code, entry] of Object.entries(TX_DIAGNOSTIC_CATALOG)) {
            assert.equal(entry.code, code)
            assert.match(code, /^TX\d{4}$/u)
            assert.ok(
                entry.title.length > 0 &&
                    entry.summary.length > 0 &&
                    entry.fix.length > 0,
                code
            )
            assert.equal(
                TX_ERROR_CODES[code as keyof typeof TX_ERROR_CODES],
                entry.title
            )
            assert.ok(isTxErrorCode(code))
        }
        assert.equal(isTxErrorCode('TX9999'), false)
    })

    test('the documented wording holds', () => {
        // TX reloads Tailwind in-session; no restart diagnostic exists.
        assert.equal(isTxErrorCode('TX0008'), false)
        const text = JSON.stringify(TX_DIAGNOSTIC_CATALOG)
        assert.doesNotMatch(text, /channel/iu)
        assert.doesNotMatch(text, /cache\.dir/u)
        assert.doesNotMatch(text, /[Rr]estart (?:the|any running) dev server/u)
        assert.match(TX_DIAGNOSTIC_CATALOG.TX1206.title, /key/u)
        assert.match(
            TX_DIAGNOSTIC_CATALOG.TX0004.causes.join(' '),
            /node_modules\/\.cache\/tailwind-x/u
        )
    })

    test('the user-code host codes speak of the host and your Tailwind, not of internals', () => {
        for (const code of ['TX1401', 'TX1402', 'TX1404'] as const) {
            const entry = JSON.stringify(TX_DIAGNOSTIC_CATALOG[code])
            assert.doesNotMatch(entry, /adapter|channel/iu, code)
        }
    })

    test('every code a package throws is in the catalogue', () => {
        const packages = path.join(REPO_ROOT, 'packages')
        const unknown: string[] = []
        for (const dir of readdirSync(packages)) {
            const src = path.join(packages, dir, 'src')
            if (!existsSync(src)) continue
            for (const file of sourceFiles(src)) {
                if (file.startsWith(CATALOG_DIR)) continue
                const text = readFileSync(file, 'utf8')
                for (const pattern of THROWN_CODE_PATTERNS)
                    for (const match of text.matchAll(pattern))
                        if (!isTxErrorCode(match[1]!))
                            unknown.push(
                                `${path.relative(REPO_ROOT, file)}: ${match[1]}`
                            )
            }
        }
        assert.deepEqual(unknown, [])
    })

    test('every guide link names an existing document', () => {
        for (const entry of Object.values(TX_DIAGNOSTIC_CATALOG)) {
            if (!entry.guide) continue
            const [file] = entry.guide.split('#')
            assert.ok(
                existsSync(path.join(REPO_ROOT, file!)),
                `${entry.code}: ${entry.guide}`
            )
        }
    })

    test('the reference page is the rendered catalogue', () => {
        const rendered = renderDiagnosticsReference()
        // TX_UPDATE_DOCS=1 rewrites the page (`pnpm docs:diagnostics`).
        if (process.env.TX_UPDATE_DOCS === '1')
            writeFileSync(REFERENCE, rendered)
        assert.equal(readFileSync(REFERENCE, 'utf8'), rendered)
    })
})

describe('TxError', () => {
    test('names its first diagnostic and keeps every one in order', () => {
        const error = TxError.of([
            { code: 'TX1209', message: 'first' },
            { code: 'TX1204', message: 'second', key: 'padding' },
        ])
        assert.equal(error.message, 'TX1209: first')
        assert.deepEqual(
            error.diagnostics.map((diagnostic) => diagnostic.code),
            ['TX1209', 'TX1204']
        )
        assert.equal(
            new TxError('TX0001').diagnostic.message,
            TX_ERROR_CODES.TX0001
        )
    })
})
