import type {
    ModuleAnalysis,
    ThemeScalar,
    ThemeValue,
    ThemeValues,
    TokenGroup,
    TokenLeaf,
    TxCall,
} from '@tailwind-x/frontend'
import {
    compareUtf8,
    type PortableThemeFamily,
    type PortableThemeScalar,
    type PortableThemes,
    type PortableThemeValue,
    type PortableThemeValues,
    type PortableTokenContract,
    type PortableTokenGroup,
    type PortableTokenLeaf,
    type TxDiagnostic,
} from '@tailwind-x/model'
import { Designator, type ModuleLinks } from '../designator.ts'
import { ModuleDiagnostics } from '../diagnostics.ts'
import { declarationId } from './names.ts'

export interface PortableExportInput {
    /** The entry id the diagnostics name (never written into a package byte). */
    readonly entry: string
    /** The committed entry's analyses, by absolute module path. */
    readonly modules: ReadonlyMap<string, ModuleAnalysis>
    readonly links: ModuleLinks
    /** The project root: ids are `<module relative to it, '/'-separated>#<export>`. */
    readonly root: string
}

type TokensCall = TxCall & { readonly method: 'defineTokens' }
type ThemeCall = TxCall & { readonly method: 'createTheme' }

/**
 * The producer's half of package themes (library reference): the committed entry's own Token
 * Contracts and Theme Families, read again from the IR the theme pass checked, in portable form. Origins are
 * package-relative, values are as authored (a static reference becomes the token path it names in its own contract,
 * TX1259 guarantees that), and the producer's root election is kept as `producerRoot`. Theme Overrides are not shipped.
 * A contract no module-scope `const` holds, and a family on a contract that is not this package's own, are TX1601.
 */
export class PortableThemeExport {
    readonly #input: PortableExportInput
    readonly #designator: Designator
    readonly #diagnostics = new Map<string, ModuleDiagnostics>()

    constructor(input: PortableExportInput) {
        this.#input = input
        this.#designator = new Designator(input.modules, input.links)
    }

    export(): { themes: PortableThemes; diagnostics: TxDiagnostic[] } {
        const paths = [...this.#input.modules.keys()].sort(compareUtf8)
        const modules = paths.flatMap((path) => {
            const analysis = this.#input.modules.get(path)!
            const contracts = analysis.calls
                .filter(
                    (call): call is TokensCall => call.method === 'defineTokens'
                )
                .flatMap((call) => this.#contract(path, call))
                .sort((left, right) => compareUtf8(left.id, right.id))
            const families = analysis.calls
                .filter(
                    (call): call is ThemeCall => call.method === 'createTheme'
                )
                .flatMap((call) => this.#family(path, call))
                .sort((left, right) => compareUtf8(left.id, right.id))
            return contracts.length === 0 && families.length === 0
                ? []
                : [{ moduleId: this.#moduleId(path), contracts, families }]
        })
        return {
            themes: { modules },
            diagnostics: paths.flatMap(
                (path) => this.#diagnostics.get(path)?.list ?? []
            ),
        }
    }

    #contract(module: string, call: TokensCall): PortableTokenContract[] {
        if (call.groups === null) return []
        if (call.declaration === null) {
            this.#report(
                module,
                call.range,
                `A Token Contract of ${this.#moduleId(module)} is not held by a module-scope const: a package ships only contracts it can name (<module>#<export>).`
            )
            return []
        }
        return [
            { id: this.#id(module, call), groups: portableGroup(call.groups) },
        ]
    }

    #family(module: string, call: ThemeCall): PortableThemeFamily[] {
        if (call.values === null) return []
        const target = this.#designator.designate(module, call.contract)
        if (target.kind !== 'tokens') {
            this.#report(
                module,
                call.range,
                `The Theme Family ${this.#id(module, call)} themes a Token Contract that is not this package's own: a package ships only its own definitions; re-theme another package in the application.`
            )
            return []
        }
        if (target.call.declaration === null) return []
        const mode = call.defaultMode?.value
        return [
            {
                id: this.#id(module, call),
                contract: this.#id(target.module, target.call),
                producerRoot: call.root ?? true,
                defaultMode:
                    mode === 'light' || mode === 'dark' ? mode : 'system',
                values: this.#values(module, call.values),
            },
        ]
    }

    #values(module: string, values: ThemeValues): PortableThemeValues {
        return {
            kind: 'values',
            entries: values.entries.flatMap((entry) => {
                const value = this.#value(module, entry.value)
                return value === null ? [] : [{ name: entry.name.value, value }]
            }),
        }
    }

    #value(module: string, value: ThemeValue): PortableThemeValue | null {
        switch (value.kind) {
            case 'values':
                return this.#values(module, value)
            case 'pair': {
                const light = this.#scalar(module, value.light)
                const dark = this.#scalar(module, value.dark)
                return light === null || dark === null
                    ? null
                    : { kind: 'pair', light, dark }
            }
            // A committed build has none: the frontend reported it, and the build failed.
            case 'invalid':
                return null
            default:
                return this.#scalar(module, value)
        }
    }

    #scalar(module: string, scalar: ThemeScalar): PortableThemeScalar | null {
        switch (scalar.kind) {
            case 'literal':
                return { kind: 'literal', value: scalar.value }
            case 'token':
                return { kind: 'token', path: scalar.path }
            case 'ref': {
                const target = this.#designator.designate(module, scalar.ref)
                return target.kind === 'token'
                    ? { kind: 'token', path: target.path }
                    : null
            }
            case 'native':
                return {
                    kind: 'native',
                    namespace: scalar.namespace.value,
                    name: scalar.name.value,
                }
            case 'cssValue': {
                const refs = scalar.refs.map((ref) => this.#scalar(module, ref))
                return refs.includes(null)
                    ? null
                    : {
                          kind: 'cssValue',
                          quasis: scalar.quasis,
                          refs: refs as PortableThemeScalar[],
                      }
            }
            case 'shadow':
                return {
                    kind: 'shadow',
                    layers: scalar.layers.map((layer) => layer.value),
                }
            case 'cubicBezier':
                return { kind: 'cubicBezier', args: scalar.args }
            case 'family':
                return {
                    kind: 'family',
                    fonts: scalar.fonts.map((font) => font.value),
                }
            case 'animation':
                return {
                    kind: 'animation',
                    value: scalar.value.value,
                    keyframes: scalar.keyframes.map((step) => ({
                        selector: step.selector.value,
                        declarations: step.declarations.map((declaration) => ({
                            property: declaration.property.value,
                            value: declaration.value.value,
                        })),
                    })),
                }
        }
    }

    #id(module: string, call: TxCall): string {
        return declarationId(
            this.#input.root,
            module,
            call.declaration,
            call.id
        )
    }

    #moduleId(module: string): string {
        return declarationId(this.#input.root, module, '', 0).slice(0, -1)
    }

    #report(
        module: string,
        range: readonly [number, number],
        message: string
    ): void {
        let diagnostics = this.#diagnostics.get(module)
        if (diagnostics === undefined) {
            diagnostics = new ModuleDiagnostics(
                module,
                this.#input.modules.get(module)!.projection,
                this.#input.entry
            )
            this.#diagnostics.set(module, diagnostics)
        }
        diagnostics.add('TX1601', message, range)
    }
}

function portableGroup(group: TokenGroup): PortableTokenGroup {
    return {
        kind: 'group',
        entries: group.entries.map((entry) => ({
            name: entry.name.value,
            value: portableNode(entry.value),
        })),
    }
}

function portableNode(
    node: TokenGroup | TokenLeaf
): PortableTokenGroup | PortableTokenLeaf {
    return node.kind === 'group'
        ? portableGroup(node)
        : { kind: 'token', override: node.override }
}
