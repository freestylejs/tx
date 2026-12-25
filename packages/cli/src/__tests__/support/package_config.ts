import fs from 'node:fs'
import path from 'node:path'

/** Each target's out-dir, as a config's `package` names it. */
export type PackageTargets = Readonly<
    Partial<Record<'linked' | 'precompiled', string>>
>

/**
 * Names `targets` in the project's `tx.config.ts` (`package`, opening its default export) and returns the
 * `tx package` arguments that package them, `extra` after: `tx package` takes no target flags.
 */
export function configuredPackage(
    root: string,
    targets: PackageTargets,
    ...extra: string[]
): string[] {
    const file = path.join(root, 'tx.config.ts')
    const config = fs
        .readFileSync(file, 'utf8')
        .replace(/package: \{[^}]*\},\n\s*/u, '')
    const opening = /export default (?:defineConfig\()?\{/u
    if (!opening.test(config))
        throw new Error(`${file} does not open with export default {`)
    fs.writeFileSync(
        file,
        config.replace(
            opening,
            (open) => `${open}\n    package: ${JSON.stringify(targets)},\n   `
        )
    )
    return ['package', ...extra]
}
