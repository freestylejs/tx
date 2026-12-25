/**
 * `tx explain <code>` and `tx explain` (integrations guide, "Output formats"). The golden: for every code, the pretty
 * output is that code's section of `docs/reference/diagnostics.md`, byte for byte, so the terminal and the page say
 * the same thing. `line` and `json` carry the same catalogue entry; an unknown code exits 1 with the nearest codes.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TX_DIAGNOSTIC_CATALOG } from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import { CliProgram } from '../program.ts'

const REFERENCE = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../docs/reference/diagnostics.md'
)

async function tx(args: readonly string[], env: Record<string, string> = {}) {
    const out: string[] = []
    const err: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => err.push(text),
        },
        env,
        isTTY: false,
        startSession: () => {
            throw new Error('tx explain starts no session')
        },
    }).run(args)
    return { code, out: out.join(''), err: err.join('') }
}

/** Each code's section of the reference page: from its `### TXnnnn:` heading to the next heading. */
function pageSections(): Map<string, string> {
    const sections = new Map<string, string>()
    const page = readFileSync(REFERENCE, 'utf8')
    for (const part of page.split(/\n(?=#{2,3} )/u)) {
        const match = /^### (TX\d{4}):/u.exec(part)
        if (match) sections.set(match[1]!, part.replace(/\n+$/u, ''))
    }
    return sections
}

const CODES = Object.keys(TX_DIAGNOSTIC_CATALOG).sort()

describe('tx explain', () => {
    test('every code prints its section of the diagnostics reference, byte for byte', async () => {
        const sections = pageSections()
        expect([...sections.keys()].sort()).toEqual(CODES)
        for (const code of CODES) {
            const run = await tx(['explain', code])
            expect([code, run.code]).toEqual([code, 0])
            expect([code, run.out]).toEqual([code, `${sections.get(code)}\n`])
        }
        // The code is case-insensitive.
        expect((await tx(['explain', 'tx1209'])).out).toBe(
            `${sections.get('TX1209')}\n`
        )
    })

    test('line and json carry the catalogue entry; TX_FORMAT sets the format, the flag wins', async () => {
        const entry = TX_DIAGNOSTIC_CATALOG.TX1209
        const line = await tx(['explain', 'TX1209', '--format', 'line'])
        expect(line.code).toBe(0)
        const lines = line.out.trimEnd().split('\n')
        expect(lines[0]).toBe(`TX1209: title: ${entry.title}`)
        expect(lines[1]).toBe(`TX1209: summary: ${entry.summary}`)
        expect(lines).toContain(`TX1209: fix: ${entry.fix}`)
        expect(lines.every((item) => item.startsWith('TX1209: '))).toBe(true)

        const json = await tx(['explain', 'TX1209'], { TX_FORMAT: 'json' })
        expect(JSON.parse(json.out)).toEqual({ format: 1, ...entry })
        const flag = await tx(['explain', 'TX1209', '--format', 'line'], {
            TX_FORMAT: 'json',
        })
        expect(flag.out).toBe(line.out)
        expect((await tx(['explain', 'TX1209', '--format', 'xml'])).code).toBe(
            2
        )
    })

    test('without a code: every code by range (pretty), one line each (line), the list (json)', async () => {
        const pretty = (await tx(['explain'])).out.trimEnd().split('\n')
        expect(pretty[0]).toBe('TX0xxx')
        expect(pretty[1]).toBe(`TX0001  ${TX_DIAGNOSTIC_CATALOG.TX0001.title}`)
        expect(pretty).toContain('TX12xx')
        const listed = pretty.filter((item) => /^TX\d{4} {2}/u.test(item))
        expect(listed.map((item) => item.slice(0, 6))).toEqual(CODES)

        const line = (await tx(['explain', '--format', 'line'])).out
        expect(line.trimEnd().split('\n')).toEqual(listed)

        const json = JSON.parse((await tx(['explain', '--format', 'json'])).out)
        expect(json.codes.length).toBe(CODES.length)
        expect(json.codes[0]).toEqual({
            code: 'TX0001',
            title: TX_DIAGNOSTIC_CATALOG.TX0001.title,
        })
    })

    test('an unknown code exits 1 with the nearest codes', async () => {
        const run = await tx(['explain', 'TX9998'])
        expect(run.code).toBe(1)
        expect(run.out).toBe('')
        expect(run.err).toMatch(
            /^tx: TX9998 is not a TX code; nearest: TX\d{4}/u
        )
        const json = await tx(['explain', 'TX9999', '--format', 'json'])
        expect(json.code).toBe(1)
        expect(JSON.parse(json.out)).toMatchObject({
            format: 1,
            unknown: 'TX9999',
        })
    })
})
