// The bench's load gate reads `uptime` on Linux and on macOS: the one-minute average, never
// the clock, and an unreadable line fails the block instead of passing it.
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, test } from 'vitest'

const bench = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../scripts/bench'
)
const { loadAverages } = (await import(
    pathToFileURL(path.join(bench, 'env.mjs')).href
)) as { loadAverages(line: string): string }
const { loadOne } = (await import(
    pathToFileURL(path.join(bench, 'blocks.mjs')).href
)) as { loadOne(line: string): number }

describe('the bench load gate', () => {
    test.each([
        [
            'Linux',
            ' 14:26:11 up 3 days,  2:01,  1 user,  load average: 0.45, 0.50, 0.62',
            '0.45, 0.50, 0.62',
        ],
        [
            'macOS',
            '14:26  up 3 days,  2:01, 2 users, load averages: 0.45 0.50 0.62',
            '0.45, 0.50, 0.62',
        ],
        [
            'macOS, decimal comma',
            '7:26  up 1 day, 9 users, load averages: 12,00 12,05 12,20',
            '12.00, 12.05, 12.20',
        ],
    ])('%s: the one-minute average, not the hour', (_, line, averages) => {
        expect(loadAverages(line)).toBe(averages)
        expect(loadOne(loadAverages(line))).toBe(Number.parseFloat(averages))
    })

    test('a line without load averages is an error', () => {
        expect(() => loadAverages('14:26  up 3 days')).toThrow(
            /no load averages/u
        )
    })
})
