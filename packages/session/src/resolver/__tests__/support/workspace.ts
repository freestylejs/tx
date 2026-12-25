/** Temporary project trees for the resolver tests, removed when the test finishes. */
import {
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { onTestFinished } from 'vitest'

export type Files = Readonly<Record<string, string>>

/** A fresh directory (its real path) holding `files`; it is removed after the current test. */
export function workspace(files: Files): string {
    const root = realpathSync(
        mkdtempSync(path.join(os.tmpdir(), 'tx-resolver-'))
    )
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    writeFiles(root, files)
    return root
}

export function writeFiles(root: string, files: Files): void {
    for (const [name, text] of Object.entries(files)) {
        const file = path.join(root, name)
        mkdirSync(path.dirname(file), { recursive: true })
        writeFileSync(file, text)
    }
}

export const json = (value: unknown): string =>
    `${JSON.stringify(value, null, 2)}\n`

/** A package directory's files: its `package.json` and an entry per path. */
export function packageFiles(
    directory: string,
    manifest: Record<string, unknown>,
    entries: Files
): Files {
    const files: Record<string, string> = {
        [`${directory}/package.json`]: json(manifest),
    }
    for (const [name, text] of Object.entries(entries))
        files[`${directory}/${name}`] = text
    return files
}
