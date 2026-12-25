import fs from 'node:fs/promises'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import type { PackageIdentity } from '@tailwind-x/session'

/** What the package manifest at the project root declares, as tx package reads it. */
export interface PackageManifest {
    readonly name?: string
    readonly version?: string
    readonly dependencies: Readonly<Record<string, string>>
    readonly peerDependencies: Readonly<Record<string, string>>
}

const record = (value: unknown): Readonly<Record<string, string>> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
        ? Object.fromEntries(
              Object.entries(value).filter(
                  (pair): pair is [string, string] =>
                      typeof pair[1] === 'string'
              )
          )
        : {}

const text = (value: unknown): string | undefined =>
    typeof value === 'string' && value !== '' ? value : undefined

/** Reads `package.json` at the project root; an absent or unreadable one declares nothing. */
export async function readPackageManifest(
    root: string
): Promise<PackageManifest> {
    let value: Record<string, unknown> = {}
    try {
        const parsed: unknown = JSON.parse(
            await fs.readFile(path.join(root, 'package.json'), 'utf8')
        )
        if (typeof parsed === 'object' && parsed !== null)
            value = parsed as Record<string, unknown>
    } catch {
        // No manifest: the identity must come from --name and --version (TX1601 below).
    }
    const name = text(value.name)
    const version = text(value.version)
    return {
        ...(name === undefined ? {} : { name }),
        ...(version === undefined ? {} : { version }),
        dependencies: record(value.dependencies),
        peerDependencies: record(value.peerDependencies),
    }
}

/**
 * The package identity: `--name` and `--version` win over package.json's `name` and `version`. Without both there is
 * no package: TX1601, with no fallback to the directory's name (I11).
 */
export function packageIdentityOf(
    manifest: PackageManifest,
    flags: { readonly name?: string; readonly version?: string }
): PackageIdentity {
    const name = text(flags.name) ?? manifest.name
    const version = text(flags.version) ?? manifest.version
    if (name !== undefined && version !== undefined) return { name, version }
    const lacking = [
        ...(name === undefined ? ['name'] : []),
        ...(version === undefined ? ['version'] : []),
    ]
    throw new TxError(
        'TX1601',
        `tx package requires a package ${lacking.join(' and ')}: package.json declares no ${lacking.map((field) => `"${field}"`).join(' or ')}`,
        {
            suggestedResolution: `Set ${lacking.map((field) => `"${field}"`).join(' and ')} in package.json, or pass ${lacking.map((field) => `--${field} <${field}>`).join(' and ')} to tx package.`,
        }
    )
}
