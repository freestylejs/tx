/**
 * Template guards share the script binder. Framework-introduced parameters
 * create scopes once; each expression is bound inside its own environment.
 */
import { parseSync } from 'oxc-parser'
import {
    child,
    children,
    field,
    forEachChild,
    isIdentifier,
    text as nodeText,
    type AstNode,
} from '../ast.ts'
import { isFacadeSpecifier } from '../analysis/facade.ts'
import { Binder, type IdentifierOccurrence } from '../scope/binder.ts'
import { Meaning, Scope, type LexicalSymbol } from '../scope/scope.ts'
import { lexicalMemberUses } from './expression_lexer.ts'
import type { GuardRegion, TemplateScope } from './format.ts'
import type { TextRegion } from './markup_scanner.ts'

interface ParsedRegion {
    readonly program: AstNode
    readonly code: string
    /** Add to a parser coordinate to obtain a file coordinate. */
    readonly offset: number
}
interface BoundRegion extends ParsedRegion {
    readonly occurrences: ReadonlyMap<AstNode, IdentifierOccurrence>
}
interface Environment {
    readonly scope: Scope
    readonly parameters?: ReadonlyMap<number, BoundRegion>
}

function parseRegion(
    text: string,
    region: TextRegion,
    prefix: string,
    suffix: string,
    lang: 'ts' | 'tsx' = 'tsx'
): ParsedRegion | undefined {
    const code = prefix + text.slice(region.start, region.end) + suffix
    const parsed = parseSync(`markup.${lang}`, code, {
        lang,
        astType: 'ts',
        preserveParens: false,
    })
    return parsed.errors.length === 0
        ? {
              program: parsed.program,
              code,
              offset: region.start - prefix.length,
          }
        : undefined
}

function parameterRegion(
    text: string,
    region: TextRegion
): ParsedRegion | undefined {
    const body = text.slice(region.start, region.end).trimStart()
    return (
        (body.startsWith('(')
            ? parseRegion(text, region, '', ' => {}')
            : undefined) ?? parseRegion(text, region, '(', ') => {}')
    )
}

/** The imports of an excluded program belong to that program, not to its component's compiled script. */
function localFacadeBindings(bound: BoundRegion): ReadonlySet<LexicalSymbol> {
    const symbols = new Set<LexicalSymbol>()
    for (const statement of children(bound.program, 'body')) {
        if (
            statement.type !== 'ImportDeclaration' ||
            field(statement, 'importKind') === 'type'
        )
            continue
        const source = child(statement, 'source')
        const specifier = source && nodeText(source, 'value')
        if (specifier === undefined || !isFacadeSpecifier(specifier)) continue
        for (const item of children(statement, 'specifiers')) {
            if (
                item.type !== 'ImportSpecifier' ||
                field(item, 'importKind') === 'type'
            )
                continue
            const imported = child(item, 'imported')
            const name = isIdentifier(imported)
                ? imported.name
                : imported && nodeText(imported, 'value')
            const local = child(item, 'local')
            if (name !== 'tx' || !local) continue
            const symbol = bound.occurrences.get(local)?.symbol
            if (symbol) symbols.add(symbol)
        }
    }
    return symbols
}

/** The same symbol identity is used for script declarations and template references. */
export class GuardReader {
    readonly #text: string
    readonly #root: Environment
    readonly #environments = new Map<TemplateScope, Environment>()
    readonly #facade: (symbol: LexicalSymbol | undefined) => boolean
    readonly #scripted: boolean

    constructor(
        text: string,
        root: Scope,
        facade: (symbol: LexicalSymbol | undefined) => boolean,
        scripted: boolean
    ) {
        this.#text = text
        this.#root = { scope: root }
        this.#facade = facade
        this.#scripted = scripted
    }

    uses(region: GuardRegion): TextRegion[] {
        const environment = this.#environment(region.scope)
        const parameter =
            region.kind === 'parameters'
                ? environment.parameters?.get(region.start)
                : undefined
        if (parameter) return this.#members(parameter)

        const statements = region.kind === 'statements'
        const parsed =
            (statements
                ? parseRegion(this.#text, region, '', '', 'ts')
                : parseRegion(this.#text, region, '(', '\n)')) ??
            parseRegion(this.#text, region, '', '')
        if (parsed) {
            const { occurrences } = new Binder(
                parsed.code,
                environment.scope
            ).bind(parsed.program)
            const bound = { ...parsed, occurrences }
            return statements ? this.#statements(bound) : this.#members(bound)
        }
        // Keep the guard in framework-specific or incomplete expressions, without
        // promoting any literal contents to executable identifiers.
        return lexicalMemberUses(this.#text, region).filter((use) => {
            const name = this.#text.slice(use.start, use.end)
            return this.#isFacade(
                name,
                environment.scope.resolve(name, Meaning.Value),
                !statements
            )
        })
    }

    #environment(template: TemplateScope | undefined): Environment {
        if (!template) return this.#root
        const cached = this.#environments.get(template)
        if (cached) return cached
        const inherited = this.#environment(template.parent)
        if (template.parameters.length === 0) {
            this.#environments.set(template, inherited)
            return inherited
        }
        const parent = inherited.scope
        const scope = new Scope('function', parent)
        const patterns: {
            region: TextRegion
            parsed: ParsedRegion
            binder: Binder
        }[] = []
        for (const region of template.parameters) {
            const parsed = parameterRegion(this.#text, region)
            if (!parsed) continue
            const statement = children(parsed.program, 'body')[0]
            const arrow = statement && child(statement, 'expression')
            if (arrow?.type !== 'ArrowFunctionExpression') continue
            const binder = new Binder(parsed.code, parent)
            for (const parameter of children(arrow, 'params'))
                binder.bindPattern(parameter, scope, Meaning.Value, scope)
            patterns.push({ region, parsed, binder })
        }
        const parameters = new Map<number, BoundRegion>()
        for (const { region, parsed, binder } of patterns)
            parameters.set(region.start, {
                ...parsed,
                occurrences: binder.resolveOccurrences(),
            })
        const environment = { scope, parameters }
        this.#environments.set(template, environment)
        return environment
    }

    #statements(bound: BoundRegion): TextRegion[] {
        const local = localFacadeBindings(bound)
        const uses: TextRegion[] = []
        for (const occurrence of bound.occurrences.values()) {
            if (
                occurrence.role === 'reference' &&
                (occurrence.meaning & Meaning.Value) !== 0 &&
                occurrence.symbol !== undefined &&
                (local.has(occurrence.symbol) ||
                    this.#facade(occurrence.symbol))
            )
                uses.push({
                    start: occurrence.start + bound.offset,
                    end: occurrence.node.end + bound.offset,
                })
        }
        return uses.sort((a, b) => a.start - b.start)
    }

    #members(bound: BoundRegion): TextRegion[] {
        const uses: TextRegion[] = []
        const visit = (node: AstNode): void => {
            if (node.type === 'MemberExpression') {
                const receiver = child(node, 'object')
                if (isIdentifier(receiver)) {
                    const occurrence = bound.occurrences.get(receiver)
                    if (
                        occurrence?.role === 'reference' &&
                        this.#isFacade(receiver.name, occurrence.symbol)
                    )
                        uses.push({
                            start: receiver.start + bound.offset,
                            end: receiver.end + bound.offset,
                        })
                }
            }
            forEachChild(node, visit)
        }
        visit(bound.program)
        return uses.sort((a, b) => a.start - b.start)
    }

    #isFacade(
        name: string,
        symbol: LexicalSymbol | undefined,
        allowUnbound = true
    ): boolean {
        return (
            this.#facade(symbol) ||
            (allowUnbound &&
                !this.#scripted &&
                symbol === undefined &&
                name === 'tx')
        )
    }
}
