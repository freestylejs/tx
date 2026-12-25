import type { Range, TxCall } from '@tailwind-x/frontend'
import type {
    ThemeMode,
    ThemeProjection,
    TxDiagnostic,
    TxDiagnosticFields,
    TxErrorCode,
} from '@tailwind-x/model'
import type { ModuleDiagnostics } from '../diagnostics.ts'
import type { ReboundContract } from '../package_tokens.ts'
import type { StateFacts } from '../facts.ts'
import { RUNTIME_MODULES } from '../residual.ts'
import { cssVariableName } from '../variables.ts'
import {
    backingVariable,
    declarationId,
    groupNamespace,
    overrideId,
} from './names.ts'

/**
 * What only the composed state can tell about an entry's tokens, checked by the entry compiler once the state
 * that holds the projection is loaded: a namespace group no root or variant of the state requests (TX1251), and a
 * namespace projected as runtime that a variant resolves in (TX1265). And what needs both namespaces: a backing variable
 * that is also a `tx.css.variable()`'s CSS name (TX1256).
 */
export class ThemeChecks {
    readonly #state: StateFacts
    readonly #theme: ThemeProjection
    readonly #namespace: string
    readonly #scope: string

    constructor(
        state: StateFacts,
        theme: ThemeProjection,
        namespace: string,
        scope: string
    ) {
        this.#state = state
        this.#theme = theme
        this.#namespace = namespace
        this.#scope = scope
    }

    /** TX1251 and TX1265 at each group of a contract whose tokens were projected. */
    contract(
        call: TxCall & { readonly method: 'defineTokens' },
        diagnostics: ModuleDiagnostics
    ): void {
        this.#namespaces(call, (code, message, range, fields) =>
            diagnostics.add(code, message, range, fields)
        )
    }

    /**
     * The same checks for the linked packages' rebound contracts: the consumer's Tailwind decides. A package
     * has no location in the entry, so each is unlocated and names the package's contract.
     */
    packageContracts(
        contracts: readonly ReboundContract[],
        entry: string
    ): TxDiagnostic[] {
        const found: TxDiagnostic[] = []
        for (const contract of contracts)
            this.#namespaces(contract.call, (code, message, _range, fields) =>
                found.push({
                    code,
                    message: `${contract.id}: ${message}`,
                    entryId: entry,
                    ...fields,
                })
            )
        return found
    }

    #namespaces(
        call: TxCall & { readonly method: 'defineTokens' },
        report: (
            code: TxErrorCode,
            message: string,
            range: Range,
            fields: TxDiagnosticFields
        ) => void
    ): void {
        for (const entry of call.groups?.entries ?? []) {
            const namespace = groupNamespace(entry.name.value)
            const projected = this.#theme.tokens.find(
                (token) => token.namespace === namespace
            )
            if (projected === undefined) continue
            const composed = this.#state.theme.namespaces.find(
                (item) => item.namespace === namespace
            )
            if (composed === undefined)
                report(
                    'TX1251',
                    `${entry.name.value} is not a theme namespace of your Tailwind: no utility or variant reads ${namespace}.`,
                    entry.name.range,
                    { namespace }
                )
            else if (
                projected.exposure === 'runtime' &&
                composed.exposure === 'build-static'
            )
                report(
                    'TX1265',
                    `${namespace} was projected as runtime tokens, but a variant of your CSS resolves values in it: its tokens would never change with the mode. Declare them as plain @theme values or remove the variant that reads them.`,
                    entry.name.range,
                    { namespace }
                )
        }
    }

    /** TX1256: a variable named like a runtime token's backing variable. */
    variable(
        call: TxCall & { readonly method: 'variable' },
        diagnostics: ModuleDiagnostics
    ): void {
        const name = cssVariableName(this.#namespace, call)
        if (name === null || call.name === null) return
        const token = this.#theme.tokens.find(
            (item) =>
                item.exposure === 'runtime' &&
                backingVariable(this.#scope, item.namespace, item.name) === name
        )
        if (token !== undefined)
            diagnostics.add(
                'TX1256',
                `${name} is also the backing variable of the token ${token.group}.${token.path}: rename the variable.`,
                call.name.range,
                { namespace: token.namespace }
            )
    }
}

/**
 * The residuals of theme declarations: a Token Contract is compile-only (`{}`); a Theme Family and an Override
 * become the runtime's `themeFamily(defaultMode)` and `themeOverride(id)`, whose `attrs()` give the attributes.
 */
export class ThemeResiduals {
    readonly #root: string

    constructor(root: string) {
        this.#root = root
    }

    family(call: TxCall & { readonly method: 'createTheme' }): string {
        const written = call.defaultMode?.value
        const mode: ThemeMode =
            written === 'light' || written === 'dark' ? written : 'system'
        return `/* @__PURE__ */ ${THEME}.themeFamily(${JSON.stringify(mode)})`
    }

    override(
        module: string,
        call: TxCall & { readonly method: 'createThemeOverride' }
    ): string {
        const id = overrideId(
            declarationId(this.#root, module, call.declaration, call.id)
        )
        return `/* @__PURE__ */ ${THEME}.themeOverride(${JSON.stringify(id)})`
    }
}

const THEME = RUNTIME_MODULES.theme.local
