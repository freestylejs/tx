import path from 'node:path'
import { type CssParse, postcssParse } from '../css_parse.ts'
import type {
    PackagingRun,
    PackageTarget,
    TargetResult,
} from '../package_target.ts'
import { PrecompiledEntryWriter } from './precompiled_entry.ts'
import {
    entryDirectoryOf,
    PrecompiledPackager,
} from './precompiled_packager.ts'
import { OxcTypeStripper, type TypeStripper } from './type_stripper.ts'

/**
 * The precompiled target (`package.precompiled`): each committed entry's `PackageSource`, as precompiled CSS
 * and JavaScript for apps without TX.
 */
export class PrecompiledTarget implements PackageTarget {
    readonly name = 'precompiled' as const
    readonly #parse: () => Promise<CssParse>
    readonly #stripper: TypeStripper

    constructor(
        parse: () => Promise<CssParse> = postcssParse,
        stripper: TypeStripper = new OxcTypeStripper()
    ) {
        this.#parse = parse
        this.#stripper = stripper
    }

    owned(entryId: string): readonly string[] {
        return [entryDirectoryOf(entryId)]
    }

    async preflight(): Promise<void> {
        // Nothing to refuse before the build: the package's content is checked as it is written.
    }

    async package(run: PackagingRun): Promise<TargetResult> {
        const packager = new PrecompiledPackager(
            new PrecompiledEntryWriter(await this.#parse(), this.#stripper)
        )
        return packager.package(
            run.sources,
            run.identity,
            run.manifest,
            path.relative(run.out.root, run.out.path).split(path.sep).join('/')
        )
    }
}
