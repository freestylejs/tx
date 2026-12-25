import { defineConfig } from 'oxfmt'
import { oxfmtConfig } from '@freestylejs/config/oxfmt'

// Markdown is hand-written prose with its own line style (docs/contributing); the formatter owns code only.
// Testkit fixtures are reference assets kept byte for byte (recorded key baselines, third-party CSS). The typegen
// fixtures are recordings `record_fixtures.test.ts` writes (`TX_RECORD=1`), kept as written. The cli fixtures are
// Tailwind's own CSS output that the package tests compare against byte for byte.
export default defineConfig({
    ...oxfmtConfig,
    ignorePatterns: [
        'docs/**',
        '**/*.md',
        'pnpm-lock.yaml',
        'packages/testkit/fixtures/**',
        'packages/typegen/src/__tests__/fixtures/**',
        'packages/cli/src/__tests__/fixtures/**',
    ],
})
