import fs from 'node:fs/promises'
import path from 'node:path'
import { PackageSigner, TxError } from '@tailwind-x/model'
import { LinkedWriter, type Session } from '@tailwind-x/session'
import { containedPath } from './out_directory.ts'
import type {
    PackagedEntry,
    PackageTarget,
    PackagingRun,
    TargetResult,
} from './package_target.ts'

/**
 * The signer `packagesPolicy.signing` names, or `null` without one. Its `privateKeyFile` is contained in the project
 * (TX0004); a key that cannot be read, or is not Ed25519, is TX1606.
 */
export async function signerOf(
    session: Session
): Promise<PackageSigner | null> {
    const signing = session.config.config.packagesPolicy?.signing
    if (signing === undefined) return null
    const file = await containedPath(
        session.root,
        signing.privateKeyFile,
        'packagesPolicy.signing.privateKeyFile'
    )
    let pem: string
    try {
        pem = await fs.readFile(file, 'utf8')
    } catch (error) {
        throw new TxError(
            'TX1606',
            `the signing key ${signing.keyId} cannot be read from ${signing.privateKeyFile}: ${(error as Error).message}`,
            {
                suggestedResolution:
                    'Point packagesPolicy.signing.privateKeyFile at the Ed25519 private key (PEM) in the project.',
            }
        )
    }
    return new PackageSigner(signing.keyId, pem)
}

/**
 * The linked target (`package.linked`): each committed entry's `PackageSource` written by the session's
 * `LinkedWriter`, signed when `packagesPolicy.signing` is configured. Its owned subtrees are `<entry>.modules/` and
 * `<entry>.sidecars/`; each entry's index `<entry>.txm` is a commit point, replaced after every other file.
 */
export class LinkedPackageTarget implements PackageTarget {
    readonly name = 'linked' as const

    owned(entryId: string): readonly string[] {
        return [`${entryId}.modules`, `${entryId}.sidecars`]
    }

    async preflight(session: Session): Promise<void> {
        await signerOf(session)
    }

    async package(run: PackagingRun): Promise<TargetResult> {
        const writer = new LinkedWriter(await signerOf(run.session))
        const files = new Map<string, string>()
        const indexes: string[] = []
        const packaged: PackagedEntry[] = []
        const outDir = path
            .relative(run.out.root, run.out.path)
            .split(path.sep)
            .join('/')
        for (const source of run.sources) {
            const linked = writer.write(source)
            for (const [file, text] of linked.files) files.set(file, text)
            indexes.push(linked.index)
            packaged.push({
                entry: source.entryId,
                digest: linked.manifestDigest,
                path: path.posix.join(outDir, linked.index),
            })
        }
        return {
            files,
            owned: run.sources.flatMap(({ entryId }) => this.owned(entryId)),
            commitPoints: indexes,
            packaged,
            diagnostics: [],
        }
    }
}
