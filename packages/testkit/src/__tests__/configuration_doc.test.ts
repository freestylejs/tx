/**
 * The docs' configuration blocks go through the real config normalizer. Every `ts` block of the
 * configuration reference is one: a whole `tx.config.ts`, or the members of one (`strict: { … }`), which are written
 * into a config with an entry. So is every `ts` block elsewhere in the docs and the README that imports `defineConfig`
 * from `@tailwind-x/core/config`. The diagnostics catalogue's wrong/right examples are left out: some are wrong on purpose.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeConfig } from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import { fencedBlocks } from '../markdown.ts'

/** `@tailwind-x/core/config`'s `defineConfig`: the identity. */
const defineConfig = <Config>(config: Config): Config => config

const REPO = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../..'
)
const REFERENCE = 'docs/reference/configuration.md'
const CATALOGUE = 'docs/reference/diagnostics.md'
const IMPORT =
    /^import \{ defineConfig \} from "@tailwind-x\/core\/config";\n/mu

interface ConfigBlock {
    readonly where: string
    readonly text: string
}

const pages = [
    'README.md',
    ...readdirSync(path.join(REPO, 'docs'), {
        recursive: true,
        encoding: 'utf8',
    })
        .filter((file) => file.endsWith('.md'))
        .map((file) => path.join('docs', file)),
].filter((page) => page !== CATALOGUE)

const blocks: ConfigBlock[] = pages.flatMap((page) =>
    fencedBlocks(readFileSync(path.join(REPO, page), 'utf8'))
        .filter(
            (block) =>
                block.lang === 'ts' &&
                (page === REFERENCE || IMPORT.test(block.text))
        )
        .map((block) => ({ where: `${page}:${block.line}`, text: block.text }))
)

/** A block as a whole module: members get a config with an entry around them. */
function module(text: string): string {
    const source = text.replace(IMPORT, '')
    if (/^export default /mu.test(source)) return source
    return `export default defineConfig({ entries: { app: { css: "./src/styles.css", include: ["./src/**/*.ts"] } }, ${source} });`
}

/** The config a block writes, evaluated with `defineConfig` and an environment holding the variables it reads. */
function evaluate(text: string): unknown {
    const body = stripTypeScriptTypes(module(text)).replace(
        /^export default /mu,
        'return '
    )
    const run = new Function('defineConfig', 'process', body) as (
        define: typeof defineConfig,
        env: { env: object }
    ) => unknown
    return run(defineConfig, {
        env: { TX_RELEASE_PUBLIC_KEY: 'MCowBQYDK2VwAyEA' },
    })
}

describe('the docs configuration blocks', () => {
    test('the reference and the guides are read', () => {
        const reference = blocks.filter((block) =>
            block.where.startsWith(REFERENCE)
        )
        expect(reference.length).toBeGreaterThanOrEqual(9)
        expect(blocks.length).toBeGreaterThan(reference.length)
    })

    test.each(blocks)('$where normalizes', ({ text }) => {
        expect(() => normalizeConfig(evaluate(text))).not.toThrow()
    })
})
