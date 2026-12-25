// The engine a playground session runs: this checkout's two published
// packages, packed exactly as `npm publish` would ship them. Sessions install
// these tarballs outside the workspace, so the playground exercises the same
// bytes and the same module resolution an application gets from the registry.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { PUBLISHED, packTarballs } from '../../../scripts/packed/tarballs.mjs'
import type { EngineInfo } from '../shared/protocol.ts'
import { Reader } from '../shared/reader.ts'
import { playgroundHome, REPOSITORY } from './paths.ts'

export interface Engine {
    readonly info: EngineInfo
    /** Package name to the packed tarball's path. */
    readonly tarballs: Readonly<Record<string, string>>
}

interface TarEntry {
    readonly file: string
    readonly content: Buffer
}

const field = (header: Buffer, start: number, end: number): string =>
    header.toString('utf8', start, end).replace(/\0.*$/su, '')

/** The files of a gzipped ustar archive, with their contents (no timestamps, owners or modes). */
export function tarEntries(archive: Buffer): readonly TarEntry[] {
    const entries: TarEntry[] = []
    let longName: string | null = null
    for (let offset = 0; offset + 512 <= archive.length;) {
        const header = archive.subarray(offset, offset + 512)
        const name = field(header, 0, 100)
        if (!name) break
        const size = Number.parseInt(field(header, 124, 136).trim() || '0', 8)
        const type = field(header, 156, 157)
        const body = archive.subarray(offset + 512, offset + 512 + size)
        offset += 512 + Math.ceil(size / 512) * 512
        if (type === 'L') {
            longName = body.toString('utf8').replace(/\0.*$/su, '')
            continue
        }
        if (type === 'x' || type === 'g') {
            const record = /\d+ path=([^\n]*)\n/u.exec(body.toString('utf8'))
            if (type === 'x' && record?.[1] !== undefined) longName = record[1]
            continue
        }
        const prefix = field(header, 345, 500)
        entries.push({
            file: longName ?? (prefix ? `${prefix}/${name}` : name),
            content: Buffer.from(body),
        })
        longName = null
    }
    return entries
}

/** A JSON text with sorted keys: pnpm orders manifest keys differently from pack to pack. */
function canonicalJson(value: unknown): string {
    if (Array.isArray(value))
        return `[${value.map((item: unknown) => canonicalJson(item)).join(',')}]`
    if (typeof value === 'object' && value !== null)
        return `{${Object.entries(value)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(
                ([key, member]) =>
                    `${JSON.stringify(key)}:${canonicalJson(member)}`
            )
            .join(',')}}`
    return JSON.stringify(value)
}

function parsedJson(text: string): unknown {
    const parsed: unknown = JSON.parse(text)
    return parsed
}

/**
 * Identity of the packed files, not of the archives: a tarball records
 * timestamps, so the same files pack to different bytes. Hashes each path
 * with its contents, manifests canonicalized.
 */
export function tarballKey(tarballs: Readonly<Record<string, string>>): string {
    const hash = createHash('sha256')
    for (const [name, tarball] of Object.entries(tarballs).sort(
        ([left], [right]) => left.localeCompare(right)
    )) {
        const entries = [...tarEntries(gunzipSync(readFileSync(tarball)))].sort(
            (left, right) => left.file.localeCompare(right.file)
        )
        hash.update(`${name}\0`)
        for (const { file, content } of entries) {
            const bytes = file.endsWith('package.json')
                ? Buffer.from(
                      canonicalJson(parsedJson(content.toString('utf8')))
                  )
                : content
            hash.update(`${file}\0${bytes.length}\0`)
            hash.update(bytes)
        }
    }
    return hash.digest('hex').slice(0, 16)
}

function git(args: readonly string[]): string {
    const result = spawnSync('git', args, {
        cwd: REPOSITORY,
        encoding: 'utf8',
    })
    return result.status === 0 ? result.stdout.trim() : ''
}

/**
 * Packs the two packages (their built `dist`) and files them under a key
 * derived from the packed files. Identical files reuse every installed cell;
 * any change to a published file yields a new engine.
 */
export class EnginePacker {
    readonly #enginesDirectory: string

    constructor(home: string = playgroundHome()) {
        this.#enginesDirectory = path.join(home, 'engines')
    }

    /** The packed tarballs by package name: one string path for each published package. */
    #tarballs(packed: unknown): Record<string, string> {
        const reader = Reader.of(packed, 'packTarballs')
        return Object.fromEntries(
            PUBLISHED.map(({ name }) => [name, reader.string(name)])
        )
    }

    pack(log: (line: string) => void): Engine {
        const incoming = path.join(
            this.#enginesDirectory,
            `incoming-${process.pid}`
        )
        rmSync(incoming, { recursive: true, force: true })
        mkdirSync(incoming, { recursive: true })
        log('packing the two published packages')
        const packed = this.#tarballs(packTarballs(REPOSITORY, incoming))
        const key = tarballKey(packed)
        const target = path.join(this.#enginesDirectory, key)
        if (existsSync(target))
            rmSync(incoming, { recursive: true, force: true })
        else renameSync(incoming, target)
        const tarballs = Object.fromEntries(
            Object.entries(packed).map(([name, file]) => [
                name,
                path.join(target, path.relative(incoming, file)),
            ])
        )
        const info: EngineInfo = {
            key,
            commit: git(['rev-parse', '--short=12', 'HEAD']),
            dirty: git(['status', '--porcelain']).length > 0,
            version: Reader.json(
                readFileSync(
                    path.join(REPOSITORY, 'packages/core/package.json'),
                    'utf8'
                ),
                'packages/core/package.json'
            ).string('version'),
        }
        writeFileSync(
            path.join(target, 'engine.json'),
            `${JSON.stringify(info, null, 2)}\n`
        )
        log(`engine ${key}`)
        return { info, tarballs }
    }
}
