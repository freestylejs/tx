import type { FileMap } from '../../shared/protocol.ts'
import { Reader } from '../../shared/reader.ts'
import { findTemplate, templateById } from '../../shared/templates/index.ts'

// A shared project lives in the URL fragment: gzip, then base64url without
// padding. Only files that differ from the template are included, and the
// fragment never reaches the server.
export interface SharedProject {
    readonly v: 1
    readonly tailwind: string
    readonly template: string
    readonly files: FileMap
    readonly deleted: readonly string[]
    readonly open: string
    readonly engine?: string
}

export const SHARE_WARN_BYTES = 32 * 1024
export const SHARE_MAX_BYTES = 64 * 1024

async function gzip(text: string): Promise<Uint8Array> {
    const stream = new Blob([text])
        .stream()
        .pipeThrough(new CompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function gunzip(bytes: Uint8Array): Promise<string> {
    const stream = new Blob([new Uint8Array(bytes)])
        .stream()
        .pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream).text()
}

function toBase64Url(bytes: Uint8Array): string {
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary)
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/u, '')
}

function fromBase64Url(text: string): Uint8Array {
    const base64 = text.replaceAll('-', '+').replaceAll('_', '/')
    const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
    return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

export async function encodeProject(input: {
    readonly tailwind: string
    readonly templateId: string
    readonly files: FileMap
    readonly open: string
    readonly engine?: string
}): Promise<string> {
    const template = templateById(input.templateId)
    const files: Record<string, string> = {}
    for (const [file, content] of Object.entries(input.files))
        if (template.files[file] !== content) files[file] = content
    const deleted = Object.keys(template.files).filter(
        (file) => !(file in input.files)
    )
    const payload: SharedProject = {
        v: 1,
        tailwind: input.tailwind,
        template: template.id,
        files,
        deleted,
        open: input.open,
        ...(input.engine ? { engine: input.engine } : {}),
    }
    return `p=${toBase64Url(await gzip(JSON.stringify(payload)))}`
}

/** What reading a link's fragment gave: the project, or why the fragment is not one. */
export type DecodedProject =
    | {
          readonly ok: true
          readonly project: SharedProject
          readonly files: FileMap
      }
    | { readonly ok: false; readonly reason: string }

function readShared(reader: Reader): SharedProject {
    reader.literal('v', [1] as const)
    const engine = reader.optionalString('engine')
    return {
        v: 1,
        tailwind: reader.string('tailwind'),
        template: reader.string('template'),
        files: reader.child('files').stringRecord(),
        deleted: reader.strings('deleted'),
        open: reader.string('open'),
        ...(engine === undefined ? {} : { engine }),
    }
}

/** `null` when the fragment is not a shared project at all; a project, or the reason it cannot be read. */
export async function decodeProject(
    hash: string
): Promise<DecodedProject | null> {
    const match = /^#?p=([\w-]+)$/u.exec(hash)
    if (!match?.[1]) return null
    try {
        const project = readShared(
            Reader.json(await gunzip(fromBase64Url(match[1])), 'link')
        )
        const template = findTemplate(project.template)
        if (template === undefined)
            return {
                ok: false,
                reason: `the link names the template ${project.template}, which does not exist`,
            }
        const files: Record<string, string> = {
            ...template.files,
            ...project.files,
        }
        for (const file of project.deleted) delete files[file]
        return { ok: true, project, files }
    } catch (error) {
        return {
            ok: false,
            reason: error instanceof Error ? error.message : String(error),
        }
    }
}
