import fs from 'node:fs'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'

/** A package an entry links (`packages` in `tx.config.ts`), at the version its index names, and where it lies. */
export interface LinkedPackage {
    readonly name: string
    readonly version: string
    readonly root: string
}

/** The session's linked packages, for every entry of the build: an entry that links none maps to `[]`. */
export interface LinkedPackages {
    linkedPackages(): ReadonlyMap<string, readonly LinkedPackage[]>
}

/** What a precompiled CSS file's first bytes say: its package, version and authored companion. */
export interface PrecompiledMarker {
    readonly name: string
    readonly version: string
    /** The companion's file name, next to the marked file (`foundation.authored.css`), or `null`. */
    readonly authored: string | null
}

/** What the host loads in place of a CSS file: the file as it is, or its replacement and the companion it read. */
export type LibraryCssDecision =
    | { readonly kind: 'keep' }
    | {
          readonly kind: 'replace'
          readonly css: string
          /** The authored companion read (absolute), to watch as a dependency; `null` when the file is replaced by `''`. */
          readonly companion: string | null
      }

// `tx package` writes it as the file's first bytes, after minification: `/*! tx-precompiled <name>@<version>[ authored=<file>] */`.
const MARKER =
    /^﻿?\/\*! tx-precompiled (\S+)@([^\s@/]+)(?: authored=(\S+))? \*\//u

/** The marker a CSS file starts with, or `null` for any other CSS. */
export function precompiledMarkerOf(code: string): PrecompiledMarker | null {
    const match = MARKER.exec(code)
    if (match === null) return null
    return { name: match[1]!, version: match[2]!, authored: match[3] ?? null }
}

/**
 * A linking application compiles a library's classes itself and keeps only the CSS the library wrote (library reference
 * F). The hosts that own CSS loading (Vite `load`, the webpack CSS loader) ask this for every CSS
 * file the bundle imports: a file marked by `tx package` whose package every entry of the build links, at the marker's
 * version, is replaced by its authored companion, or by nothing. Unmarked CSS, and CSS of a package no entry links, are
 * kept. One file serves every entry that imports it, so a package some entries link and others do not, or a marker at
 * another version than the linked one, is TX1602.
 */
export class LibraryCss {
    readonly #linked: LinkedPackages
    readonly #read: (file: string) => string

    constructor(
        linked: LinkedPackages,
        read: (file: string) => string = (file) => fs.readFileSync(file, 'utf8')
    ) {
        this.#linked = linked
        this.#read = read
    }

    /** The decision for the CSS file `file` whose bytes are `code`; throws TX1602 when it cannot be either. */
    decide(
        file: string,
        code: string,
        onPackage?: (name: string) => void
    ): LibraryCssDecision {
        const marker = precompiledMarkerOf(code)
        if (marker === null) return { kind: 'keep' }
        // Hosts can record the revision input before any validation below can refuse the module.
        onPackage?.(marker.name)
        const entries = [...this.#linked.linkedPackages()]
        const linking = entries.filter(([, packages]) =>
            packages.some((item) => item.name === marker.name)
        )
        if (linking.length === 0) return { kind: 'keep' }
        const label = `${marker.name}@${marker.version}`
        if (linking.length < entries.length)
            throw refusal(
                `${file} is the precompiled CSS of ${label}, which the entries ${names(linking)} link and ${names(entries.filter((entry) => !linking.includes(entry)))} do not: one CSS file serves every entry that imports it.`,
                'Link the package in every entry of the build, or in none.'
            )
        const versions = new Set(
            linking.flatMap(([, packages]) =>
                packages
                    .filter((item) => item.name === marker.name)
                    .map((item) => item.version)
            )
        )
        if (versions.size !== 1 || !versions.has(marker.version))
            throw refusal(
                `${file} is the precompiled CSS of ${label}, but the build links ${marker.name}@${[...versions].join(', ')}: the precompiled and linked outputs are from different releases.`,
                'Install one release of the package, so its precompiled CSS and its linked manifest agree.'
            )
        if (marker.authored === null)
            return { kind: 'replace', css: '', companion: null }
        if (!/^[\w.-]+\.css$/u.test(marker.authored))
            throw refusal(
                `${file} names its authored companion ${JSON.stringify(marker.authored)}, not a CSS file next to it.`,
                'Rebuild the package with tx package.'
            )
        const companion = path.join(path.dirname(file), marker.authored)
        let css: string
        try {
            css = this.#read(companion)
        } catch {
            throw refusal(
                `${file} names its authored companion ${marker.authored}, which ${label} does not ship.`,
                'Reinstall or rebuild the package so its precompiled files are complete.'
            )
        }
        return { kind: 'replace', css, companion }
    }
}

const names = (entries: readonly (readonly [string, unknown])[]): string =>
    entries.map(([id]) => id).join(', ')

const refusal = (message: string, suggestedResolution: string): TxError =>
    new TxError('TX1602', message, { suggestedResolution })
