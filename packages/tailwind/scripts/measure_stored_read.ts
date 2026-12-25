/* oxlint-disable no-console -- a measurement script prints its numbers */
// A stored Level 1 hit as the host takes it, in a fresh process: read the record, check its digests, decode it (with
// or without the schema validator), and build the knowledge Level 2 needs.
// node --conditions=@tailwind-x/source packages/tailwind/scripts/measure_stored_read.ts <record> <key digest> <validate>
import { readFileSync } from 'node:fs'
import { LevelOneKnowledge, LevelOneRecord } from '@tailwind-x/model'
import { readStored } from '../src/child/stored.ts'
import { LevelTwoExtractor } from '../src/evidence/level_two.ts'

const [file, key, validate] = process.argv.slice(2) as [string, string, string]
const started = performance.now()
const record = readStored(LevelOneRecord, file, key, {
    read: (path) => readFileSync(path, 'utf8'),
    validate: validate === 'true',
})
if (record === undefined) throw new Error('not a valid record')
const decoded = performance.now()
const knowledge = new LevelOneKnowledge(record.evidence, record.sketches)
const extractor = new LevelTwoExtractor(record.evidence)
const built = performance.now()
console.log(
    JSON.stringify({
        decodeMs: decoded - started,
        knowledgeMs: built - decoded,
        totalMs: built - started,
        classes: knowledge.candidates.length,
        extractor: extractor instanceof LevelTwoExtractor,
    })
)
