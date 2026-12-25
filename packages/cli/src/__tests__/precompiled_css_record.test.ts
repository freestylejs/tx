/**
 * Live tier: the Tailwind recordings the precompiled-CSS unit tests read are what each edge's real Tailwind builds
 * today. `TX_RECORD=1` rewrites them.
 */
import fs from 'node:fs'
import path from 'node:path'
import { tailwindBuild } from '@tailwind-x/testkit'
import { expect, test } from 'vitest'
import {
    RECORDED_CASES,
    RECORDED_EDGES,
    recordingFile,
} from './support/tailwind_css.ts'

for (const edge of RECORDED_EDGES)
    test(
        `the recordings are Tailwind ${edge}'s builds`,
        { timeout: 60_000 },
        async () => {
            for (const item of RECORDED_CASES) {
                const css = await tailwindBuild(
                    edge,
                    item.entry,
                    item.candidates
                )
                const file = recordingFile(edge, item.name)
                if (process.env.TX_RECORD === '1') {
                    fs.mkdirSync(path.dirname(file), { recursive: true })
                    fs.writeFileSync(file, css)
                }
                expect([item.name, css]).toEqual([
                    item.name,
                    fs.readFileSync(file, 'utf8'),
                ])
            }
        }
    )
