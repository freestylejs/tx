import path from 'node:path'
import type { ProjectFiles } from './project_files.ts'

/**
 * The project script `tx init` writes for a private app. Preparation at install never fails
 * the install, and the echoed text names the recovery. The text contains none of ( ) & | < > ^ %, so cmd.exe and
 * POSIX shells group the line alike.
 */
export const PREPARE_POSTINSTALL =
    'tx prepare || echo tailwind-x types not prepared, run tx prepare'

export type ProjectScriptOutcome =
    /** The script was added as `scripts.postinstall`. */
    | { readonly kind: 'written' }
    /** `scripts.postinstall` already is exactly the script. */
    | { readonly kind: 'present' }
    /** Nothing was written; the line is printed as advice. */
    | { readonly kind: 'advice'; readonly advice: string }

const LINE = `"postinstall": "${PREPARE_POSTINSTALL}"`

const ADD_IT = `To prepare types after every install, add ${LINE} to its scripts, or run tx prepare after installing.`

function advice(reason: string, remedy: string): ProjectScriptOutcome {
    return {
        kind: 'advice',
        advice: `${reason}, so tx init added no postinstall. ${remedy}`,
    }
}

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Adds the project script only when `package.json` is `"private": true` and has no `scripts.postinstall`. A user's
 * script is never parsed, composed with or rewritten, no `package.json` is ever created, and a failure to write is
 * advice: init never half-fails.
 */
export class PostinstallScript {
    readonly #files: ProjectFiles

    constructor(files: ProjectFiles) {
        this.#files = files
    }

    async add(root: string): Promise<ProjectScriptOutcome> {
        try {
            return await this.#add(path.join(root, 'package.json'))
        } catch (error) {
            return {
                kind: 'advice',
                advice: `tx init could not update package.json: ${error instanceof Error ? error.message : String(error)}. ${ADD_IT}`,
            }
        }
    }

    async #add(file: string): Promise<ProjectScriptOutcome> {
        if (await this.#files.isSymbolicLink(file))
            return advice(
                'package.json is a symbolic link, which tx init does not write through',
                ADD_IT
            )
        const source = await this.#files.read(file)
        if (source === null)
            return advice(
                'There is no package.json',
                `When you add one, add ${LINE} to its scripts if it is a private app, or run tx prepare after installing.`
            )
        let manifest: unknown
        try {
            manifest = JSON.parse(source)
        } catch {
            return advice('package.json is not valid JSON', ADD_IT)
        }
        if (!isObject(manifest))
            return advice('package.json does not hold an object', ADD_IT)
        const scripts = manifest.scripts
        if (scripts !== undefined && !isObject(scripts))
            return advice('package.json "scripts" is not an object', ADD_IT)
        const existing = scripts?.postinstall
        if (existing === PREPARE_POSTINSTALL) return { kind: 'present' }
        if (manifest.private !== true)
            return advice(
                'package.json is not "private": true, and a published package\'s postinstall runs in its consumers\' installs',
                `If this package is an app that is never published, add ${LINE} to its scripts; otherwise run tx prepare after installing.`
            )
        if (existing !== undefined)
            return advice(
                'package.json already has a postinstall, which tx init never edits',
                `To prepare types after every install, run the command ${PREPARE_POSTINSTALL} after your own postinstall command, or run tx prepare after installing.`
            )
        const updated = {
            ...manifest,
            scripts: { ...scripts, postinstall: PREPARE_POSTINSTALL },
        }
        if ((await this.#files.read(file)) !== source)
            return advice(
                'package.json changed while tx init was reading it',
                ADD_IT
            )
        await this.#files.write(file, serializeLike(updated, source))
        return { kind: 'written' }
    }
}

/** The manifest serialized in the source's layout: its indentation (none for a one-line manifest), line ending and final newline. */
export function serializeLike(value: unknown, source: string): string {
    const body = source.replace(/\r?\n$/u, '')
    const multiline = /\r?\n/u.test(body)
    const indent = multiline
        ? (/\r?\n([ \t]+)\S/u.exec(body)?.[1] ?? '  ')
        : undefined
    const eol = source.includes('\r\n') ? '\r\n' : '\n'
    const text = JSON.stringify(value, null, indent).replaceAll('\n', eol)
    return body.length === source.length ? text : `${text}${eol}`
}
