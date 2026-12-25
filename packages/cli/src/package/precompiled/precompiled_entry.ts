import {
    compareUtf8,
    sha256,
    type TxDiagnostic,
    TxError,
} from '@tailwind-x/model'
import type { PackageIdentity } from '@tailwind-x/session'
import type { CssParse } from '../css_parse.ts'
import { CssDelta, type LayerPromotion, NonAdditiveCss } from './css_delta.ts'
import { markedCss } from './marker.ts'
import { FOUNDATION_FILE, PrecompiledModuleEmitter } from './module_emitter.ts'
import { cssPathOf } from './module_paths.ts'
import type { TypeStripper } from './type_stripper.ts'

const AUTHORED_FILE = 'foundation.authored.css'

/** One module of an entry, as the precompiled target needs it (the producer's `PackageModuleSource`). */
export interface PrecompiledModuleInput {
    readonly moduleId: string
    /** Every class the module's emitted code applies. */
    readonly candidates: readonly string[]
    /** The module's residual, TypeScript kept. */
    readonly code: string
    /** Each import specifier's project module, or `null` outside the project. */
    readonly resolved: ReadonlyMap<string, string | null>
}

/** One committed entry, as the precompiled target needs it (the producer's `PackageSource`). */
export interface PrecompiledEntryInput {
    readonly entryId: string
    readonly identity: PackageIdentity
    readonly modules: readonly PrecompiledModuleInput[]
    /** The entry CSS built with exactly these candidates. */
    css(candidates: readonly string[]): Promise<string>
    authoredCss(
        foundation: string
    ): Promise<{ css: string; tokenReads: readonly string[] }>
}

/** One module's route in `tx-build.json`. */
export interface ModuleRoute {
    readonly moduleId: string
    readonly js: string
    readonly jsDigest: string
    readonly css?: string
    readonly cssDigest?: string
}

/** One entry's route in `tx-build.json`: paths relative to the entry's directory. */
export interface EntryRoute {
    readonly foundation?: {
        readonly css: string
        readonly cssDigest: string
        /** The authored companion a TX app's host serves in place of the foundation, when there is one. */
        readonly authored?: { readonly css: string; readonly cssDigest: string }
    }
    readonly modules: readonly ModuleRoute[]
}

export interface PrecompiledEntry {
    /** The files, relative to the entry's directory. */
    readonly files: ReadonlyMap<string, string>
    readonly route: EntryRoute
    /** Every bare specifier any module imports. */
    readonly packages: ReadonlySet<string>
    readonly diagnostics: readonly TxDiagnostic[]
}

/**
 * One entry's precompiled files: `foundation.css`, the entry built with no candidates (marker
 * first), and `foundation.authored.css` when the library authored rules Tailwind does not generate; each module's CSS, its build minus the foundation, additive only (else TX1905); each module's JavaScript.
 * Root layers a module's build declares before foundation rules are declared in the foundation too, so the shipped
 * order of cascade layers is the build's.
 */
export class PrecompiledEntryWriter {
    readonly #delta: CssDelta
    readonly #stripper: TypeStripper

    constructor(parse: CssParse, stripper: TypeStripper) {
        this.#delta = new CssDelta(parse)
        this.#stripper = stripper
    }

    async write(input: PrecompiledEntryInput): Promise<PrecompiledEntry> {
        const modules = [...input.modules].sort((a, b) =>
            compareUtf8(a.moduleId, b.moduleId)
        )
        const diagnostics: TxDiagnostic[] = []
        const built = new Map<string, string>()
        for (const module of modules)
            if (module.candidates.length > 0)
                built.set(module.moduleId, await input.css(module.candidates))
        const promotions: LayerPromotion[] = []
        const raw = await input.css([])
        for (const css of built.values()) {
            try {
                promotions.push(...this.#delta.subtract(raw, css).promotions)
            } catch (error) {
                if (!(error instanceof NonAdditiveCss)) throw error
            }
        }
        const foundation = this.#delta.promote(raw, promotions)
        const files = new Map<string, string>()
        const hasFoundation = foundation.trim() !== ''
        const companion = await input.authoredCss(raw)
        if (companion.tokenReads.length > 0)
            throw new TxError(
                'TX1601',
                `Authored CSS of entry ${input.entryId} reads TX token variables ${companion.tokenReads.join(', ')}; an application that links the package rebinds and re-themes its tokens, so style themed elements with tx instead`,
                {
                    entryId: input.entryId,
                    details: { variables: [...companion.tokenReads] },
                    suggestedResolution:
                        'Style the themed elements with tx styles, or read a theme variable the library defines instead of a TX token variable.',
                }
            )
        const authored = companion.css.trim() === '' ? null : companion.css
        if (hasFoundation)
            files.set(
                FOUNDATION_FILE,
                markedCss(
                    input.identity,
                    foundation,
                    authored === null ? undefined : AUTHORED_FILE
                )
            )
        if (authored !== null) files.set(AUTHORED_FILE, authored)
        const deltas = new Map<string, string>()
        for (const [moduleId, css] of built) {
            try {
                const delta = this.#delta.subtract(foundation, css).css
                if (delta !== '') deltas.set(moduleId, delta)
            } catch (error) {
                if (!(error instanceof NonAdditiveCss)) throw error
                diagnostics.push(nonAdditive(moduleId, input.entryId, error))
            }
        }
        const emitter = new PrecompiledModuleEmitter(this.#stripper)
        const routes: ModuleRoute[] = []
        const packages = new Set<string>()
        for (const module of modules) {
            const delta = deltas.get(module.moduleId)
            const emitted = await emitter.emit({
                moduleId: module.moduleId,
                code: module.code,
                appliesClasses: hasFoundation && module.candidates.length > 0,
                hasCss: delta !== undefined,
                resolved: module.resolved,
            })
            for (const name of emitted.packages) packages.add(name)
            files.set(emitted.path, emitted.code)
            let css: { css: string; cssDigest: string } | null = null
            if (delta !== undefined) {
                const text = markedCss(input.identity, delta)
                const file = cssPathOf(module.moduleId)
                files.set(file, text)
                css = { css: file, cssDigest: sha256(text) }
            }
            routes.push({
                moduleId: module.moduleId,
                js: emitted.path,
                jsDigest: sha256(emitted.code),
                ...css,
            })
        }
        return {
            files,
            route: {
                ...(hasFoundation
                    ? {
                          foundation: {
                              css: FOUNDATION_FILE,
                              cssDigest: sha256(files.get(FOUNDATION_FILE)!),
                              ...(authored === null
                                  ? {}
                                  : {
                                        authored: {
                                            css: AUTHORED_FILE,
                                            cssDigest: sha256(authored),
                                        },
                                    }),
                          },
                      }
                    : {}),
                modules: routes,
            },
            packages,
            diagnostics,
        }
    }
}

function nonAdditive(
    moduleId: string,
    entryId: string,
    error: NonAdditiveCss
): TxDiagnostic {
    return {
        code: 'TX1905',
        message: `the CSS of module ${moduleId} cannot ship after foundation.css: ${error.message}`,
        entryId,
        details: { module: moduleId, node: error.node, reason: error.reason },
        suggestedResolution:
            'Write the rule as an @utility and use its class in the module that needs it; the class then ships in that module CSS.',
    }
}
