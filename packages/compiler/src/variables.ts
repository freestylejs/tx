import type { Range, TxCall } from '@tailwind-x/frontend'
import {
    type ClassFact,
    directionGroupOf,
    isKeyName,
    PROBE_VARIABLE,
    probeQualifies,
    rootTemplate,
    widestRoot,
} from '@tailwind-x/model'
import type { ModuleDiagnostics } from './diagnostics.ts'
import type { FactSource, StateFacts } from './facts.ts'

/** A `tx.css.variable()` declaration. */
export type VariableCall = TxCall & { readonly method: 'variable' }

/**
 * The namespace of a project's variables (styling guide "Dynamic values"): its package name in lowercase letters,
 * digits and dashes (`@acme/ui` → `acme-ui`), else the entry id. A linked package's variables keep its name in any
 * application.
 */
export function variableNamespace(
    packageName: string | null,
    entry: string
): string {
    const name = packageNamespace(packageName)
    return name.length > 0 ? name : entry
}

/**
 * The scope of an entry's token backing variables: the variables' namespace and the entry
 * (`--tx-acme-web-app-color-brand`), or the entry alone when the project has no package name
 * (`--tx-app-color-brand`). Two entries' stylesheets on one page keep their tokens apart.
 */
export function themeScope(packageName: string | null, entry: string): string {
    const name = packageNamespace(packageName)
    return name.length > 0 ? `${name}-${entry}` : entry
}

/** A package name in lowercase letters, digits and dashes (`@acme/ui` → `acme-ui`); empty without one. */
function packageNamespace(packageName: string | null): string {
    return (packageName ?? '')
        .toLowerCase()
        .replaceAll(/[^a-z0-9-]+/gu, '-')
        .replaceAll(/^-+|-+$/gu, '')
}

/** The CSS custom property of a declaration, `--tx-<namespace>-<name>`; `null` when it is invalid (reported there). */
export function cssVariableName(
    namespace: string,
    call: VariableCall
): `--${string}` | null {
    if (call.key === null || call.name === null) return null
    return `--tx-${namespace}-${call.name.value}`
}

/**
 * Which utility root carries a variable of a key (keys-and-merging §5): among the roots of the key's catalogue classes,
 * a root qualifies when its probe `<root>-(--tx-probe)` is valid and passes model's `probeQualifies` (the key, the
 * probe read, a contract of the key or of the `tx.member` direction alone); the root whose probe's cells contain every
 * other's is chosen. Probes are asked before compiling, so the choice reads facts only.
 */
export class VariableRoots {
    readonly #state: StateFacts
    readonly #facts: FactSource | null
    readonly #memo = new Map<string, string | null>()

    /** `facts` is `null` while only the probes are listed (the prefetch). */
    constructor(state: StateFacts, facts: FactSource | null) {
        this.#state = state
        this.#facts = facts
    }

    /** The probes of a key's roots, as written under the state's prefix. */
    probes(key: string): string[] {
        return this.#state
            .rootsOf(key)
            .map((root) => this.literal(root, PROBE_VARIABLE))
    }

    /** `<root>-(<variable>)`, under the state's prefix. */
    literal(root: string, variable: string): string {
        return rootTemplate(this.#state.prefix, root, variable)
    }

    /** The root a variable of `key` takes, aimed at `direction` when given, or `null` when no root qualifies. */
    root(key: string, direction: string | null): string | null {
        const id = `${key}\u0000${direction ?? ''}`
        const known = this.#memo.get(id)
        if (known !== undefined) return known
        const qualifying: { root: string; fact: ClassFact }[] = []
        for (const root of this.#state.rootsOf(key)) {
            const answer = this.#facts?.fact(this.literal(root, PROBE_VARIABLE))
            if (answer === undefined)
                throw new Error(
                    `the probe of "${root}" was not loaded before compiling`
                )
            if (!answer.ok) continue
            const fact = answer.used.fact
            if (probeQualifies(fact, key, direction))
                qualifying.push({ root, fact })
        }
        const widest = widestRoot(qualifying)
        this.#memo.set(id, widest)
        return widest
    }

    /** The roots a key's variable could take, for a message. */
    tried(key: string): readonly string[] {
        return this.#state.rootsOf(key)
    }
}

/**
 * The checks of an entry's `tx.css.variable()` declarations, module by module in path order: the key is a key
 * (TX1209) with a root that takes a variable (TX1204), and no two declarations share a CSS property (TX1703).
 */
export class VariableDeclarations {
    readonly #namespace: string
    readonly #roots: VariableRoots
    readonly #declared = new Map<string, { module: string; range: Range }>()

    constructor(namespace: string, roots: VariableRoots) {
        this.#namespace = namespace
        this.#roots = roots
    }

    check(
        module: string,
        call: VariableCall,
        diagnostics: ModuleDiagnostics
    ): void {
        const name = cssVariableName(this.#namespace, call)
        if (name === null || call.key === null) return
        const key = call.key.value
        if (!isKeyName(key)) {
            const group = directionGroupOf(key)
            diagnostics.add(
                'TX1209',
                group === null
                    ? `"${key}" is not a key: a variable is declared under the CSS property it sets.`
                    : `"${key}" is not a key: declare the variable under ${group}, which holds its direction.`,
                call.key.range,
                { key }
            )
        } else if (this.#roots.root(key, null) === null) {
            const tried = this.#roots.tried(key)
            diagnostics.add(
                'TX1204',
                `No utility of ${key} takes a variable: ${tried.length === 0 ? 'the key has no utility root' : `roots tried: ${tried.join(', ')}`}.`,
                call.key.range,
                {
                    key,
                    suggestedResolution:
                        'Declare the variable under a key one of whose utilities takes a value, such as width or padding.',
                }
            )
        }
        const first = this.#declared.get(name)
        if (first === undefined) {
            this.#declared.set(name, { module, range: call.name!.range })
            return
        }
        diagnostics.add(
            'TX1703',
            `${name} is declared twice in this entry (first in ${first.module}): two variables would share one CSS property.`,
            call.name!.range,
            {
                suggestedResolution:
                    'Give each tx.css.variable() its own name, or import the one declaration where it is used.',
            }
        )
    }
}
