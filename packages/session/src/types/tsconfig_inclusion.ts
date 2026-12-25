import fs from 'node:fs/promises'
import path from 'node:path'
import type { TxDiagnostic } from '@tailwind-x/model'
import {
    type EffectiveSpecs,
    excludingSpec,
    readEffectiveSpecs,
    selects,
} from './tsconfig_file_set.ts'

/** The tsconfig that owns the app's sources: create-vite's app config first. */
const OWNER_TSCONFIGS = ['tsconfig.app.json', 'tsconfig.json'] as const

/**
 * TX0009 (an information code, never fatal): the project's tsconfig does not
 * include the generated `env.d.ts`, so TypeScript and the editor read
 * `@tailwind-x/core` without the project's types. The owner is `tsconfig.app.json`,
 * else `tsconfig.json`; a solution config (`references`) counts as including
 * the file when one config it references does. A project with no tsconfig, or
 * one that cannot be read, is not checked.
 */
export class TsconfigInclusion {
    readonly #root: string

    constructor(root: string) {
        this.#root = root
    }

    async check(envFile: string): Promise<TxDiagnostic | null> {
        const owner = await this.#owner()
        if (owner === null) return null
        const specs = await readEffectiveSpecs(owner)
        if (specs === null) return null
        if (selects(specs, envFile)) return null
        const referenced: EffectiveSpecs[] = []
        for (const reference of specs.references) {
            const child = await readEffectiveSpecs(reference)
            if (child === null) return null
            if (selects(child, envFile)) return null
            referenced.push(child)
        }
        // A solution config selects nothing itself: the advice goes to the first config it references.
        const target =
            specs.include === null &&
            specs.files !== null &&
            specs.files.specs.length === 0 &&
            referenced.length > 0
                ? referenced[0]!
                : specs
        return this.#diagnostic(target, envFile)
    }

    async #owner(): Promise<string | null> {
        for (const name of OWNER_TSCONFIGS) {
            const file = path.join(this.#root, name)
            if ((await fs.stat(file).catch(() => null))?.isFile()) return file
        }
        return null
    }

    /**
     * The line to add, in the config that declares the key the target takes (its own, or one it extends); when an
     * `exclude` spec removes the file, the `files` line that selects it anyway, at that `exclude`.
     */
    async #diagnostic(
        target: EffectiveSpecs,
        envFile: string
    ): Promise<TxDiagnostic> {
        const name = this.#name(target.file)
        const message = `${name} does not include ${relativeTo(target.file, envFile)}, so TypeScript reads tailwind-x without this project's generated types`
        const exclusion = exclusionAdvice(target, envFile, (file) =>
            this.#name(file)
        )
        if (exclusion !== null)
            return {
                code: 'TX0009',
                message,
                suggestedResolution: `${exclusion.cause}: ${exclusion.fix}.`,
                location: await keyLocation(exclusion.config, 'exclude'),
            }
        const key =
            target.include === null && target.files ? 'files' : 'include'
        const declaring = target[key]?.config ?? target.file
        const entry = relativeTo(declaring, envFile)
        const base = this.#name(declaring)
        const inherited = declaring !== target.file
        return {
            code: 'TX0009',
            message,
            suggestedResolution:
                target.include === null && target.files === null
                    ? `Add "include": ["**/*", "${entry}"] to ${name}: TypeScript's default include skips the dot-directory.`
                    : inherited
                      ? `${name} takes its "${key}" from ${base} through extends: add "${entry}" to the "${key}" of ${base}.`
                      : `Add "${entry}" to the "${key}" of ${name}.`,
            location: await keyLocation(declaring, key),
        }
    }

    #name(file: string): string {
        const relative = path.relative(this.#root, file)
        return relative.startsWith('..')
            ? file
            : relative.split(path.sep).join('/')
    }
}

function relativeTo(config: string, file: string): string {
    return path.relative(path.dirname(config), file).split(path.sep).join('/')
}

/**
 * When a written `exclude` spec of `target` removes `envFile`, why adding it to `include` changes nothing and the
 * `files` line that selects it (`exclude` never filters `files`): the declared `files` takes the path; with none, an
 * own `files` key does, beside `"include": ["**\/*"]` when there is no `include` either (a `files` key alone empties the
 * default include). `null` when no `exclude` spec matches. TX0009 and `tx init` give the same fix.
 */
export function exclusionAdvice(
    target: EffectiveSpecs,
    envFile: string,
    name: (file: string) => string
): {
    readonly cause: string
    readonly fix: string
    readonly config: string
} | null {
    const excluded = excludingSpec(target, envFile)
    if (excluded === null) return null
    const own = relativeTo(target.file, envFile)
    const cause = `${name(target.file)} excludes ${own} ("${excluded.spec}" in the "exclude" of ${name(excluded.config)}), and "exclude" filters "include" but not "files"`
    const fix =
        target.files !== null
            ? `add "${relativeTo(target.files.config, envFile)}" to the "files" of ${name(target.files.config)}`
            : target.include !== null
              ? `add "files": ["${own}"] to ${name(target.file)}`
              : `add "include": ["**/*"] and "files": ["${own}"] to ${name(target.file)}`
    return { cause, fix, config: excluded.config }
}

/** Where `"key"` is written in the config, else its first line. */
async function keyLocation(
    file: string,
    key: string
): Promise<{ file: string; line: number; column: number }> {
    const text = await fs.readFile(file, 'utf8').catch(() => '')
    const offset = text.indexOf(`"${key}"`)
    if (offset === -1) return { file, line: 1, column: 1 }
    const before = text.slice(0, offset)
    return {
        file,
        line: before.split('\n').length,
        column: offset - before.lastIndexOf('\n'),
    }
}
