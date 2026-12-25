/**
 * The module's links to other modules: its value imports (with their form) and its exports. The facade
 * import is not a link (see `FacadeScan`); type-only imports and exports carry no value and are left out.
 */
import {
    child,
    children,
    field,
    isIdentifier,
    text,
    type AstNode,
    type IdentifierNode,
} from '../ast.ts'
import type { LexicalSymbol } from '../scope/scope.ts'
import type { ScopeTracker } from '../scope/scope_tracker.ts'
import type { AnalysisDiagnostics } from './diagnostics.ts'
import { isFacadeSpecifier } from './facade.ts'
import type { ExportRecord, ImportRecord } from './module_analysis.ts'
import { type ParentIndex, rangeOf } from './syntax.ts'

/** A name an import binds: the record it belongs to and the name it imports (`default`, `*` for a namespace). */
export interface ImportedName {
    readonly import: number
    readonly name: string
}

/** The imports and exports of one module, and which import each imported local names. */
export class ModuleRecords {
    readonly imports: readonly ImportRecord[]
    readonly exports: readonly ExportRecord[]
    /** An `import()` or `require()` whose specifier is not a literal. */
    readonly opaqueImports: boolean
    readonly #imported: ReadonlyMap<AstNode, ImportedName>

    constructor(
        imports: readonly ImportRecord[],
        exports: readonly ExportRecord[],
        imported: ReadonlyMap<AstNode, ImportedName>,
        opaqueImports: boolean
    ) {
        this.imports = imports
        this.exports = exports
        this.#imported = imported
        this.opaqueImports = opaqueImports
    }

    /** The import that declares `symbol`, if an import does. */
    importOf(symbol: LexicalSymbol): ImportedName | undefined {
        for (const declaration of symbol.declarations) {
            const found = this.#imported.get(declaration)
            if (found) return found
        }
        return undefined
    }
}

/** Reads the imports and exports of a program's top level. */
export class ModuleRecordsReader {
    readonly #tracker: ScopeTracker
    readonly #diagnostics: AnalysisDiagnostics
    readonly #imports: ImportRecord[] = []
    readonly #exports: ExportRecord[] = []
    readonly #imported = new Map<AstNode, ImportedName>()
    readonly #facadeLocals = new Set<AstNode>()

    constructor(tracker: ScopeTracker, diagnostics: AnalysisDiagnostics) {
        this.#tracker = tracker
        this.#diagnostics = diagnostics
    }

    read(
        program: AstNode,
        parents: ParentIndex,
        instanceStatements?: ReadonlySet<AstNode>
    ): ModuleRecords {
        const statements = children(program, 'body')
        for (const statement of statements)
            if (statement.type === 'ImportDeclaration') this.#import(statement)
            else if (statement.type === 'TSImportEqualsDeclaration')
                this.#importEquals(statement)
        for (const statement of statements) {
            // Svelte instance exports describe component props, not ESM exports.
            if (instanceStatements?.has(statement)) continue
            if (statement.type === 'ExportNamedDeclaration')
                this.#exportNamed(statement)
            else if (statement.type === 'ExportAllDeclaration')
                this.#exportAll(statement)
            else if (statement.type === 'ExportDefaultDeclaration')
                this.#exportDefault(statement)
        }
        let opaque = false
        for (const call of parents.moduleCalls())
            if (!this.#moduleCall(call)) opaque = true
        return new ModuleRecords(
            this.#imports,
            this.#exports,
            this.#imported,
            opaque
        )
    }

    #import(statement: AstNode): void {
        const specifier = sourceOf(statement)
        if (
            specifier === undefined ||
            field(statement, 'importKind') === 'type'
        )
            return
        const specifiers = children(statement, 'specifiers')
        if (specifiers.length === 0) {
            // `import './m'`: the module runs, nothing is bound.
            if (!isFacadeSpecifier(specifier))
                this.#imports.push({
                    form: 'side-effect',
                    specifier,
                    names: [],
                    namespace: null,
                    range: rangeOf(statement),
                })
            return
        }
        const values = specifiers.filter(
            (item) => field(item, 'importKind') !== 'type'
        )
        if (isFacadeSpecifier(specifier)) {
            for (const item of values) {
                const local = child(item, 'local')
                if (local) this.#facadeLocals.add(local)
            }
            return
        }
        const index = this.#imports.length
        const names: { imported: string; local: string }[] = []
        let namespace: string | null = null
        for (const item of values) {
            const local = child(item, 'local')
            if (!isIdentifier(local)) continue
            if (item.type === 'ImportNamespaceSpecifier') {
                namespace = local.name
                this.#imported.set(local, { import: index, name: '*' })
                continue
            }
            const imported =
                item.type === 'ImportDefaultSpecifier'
                    ? 'default'
                    : nameOf(child(item, 'imported'))
            if (imported === undefined) continue
            names.push({ imported, local: local.name })
            this.#imported.set(local, { import: index, name: imported })
        }
        if (names.length === 0 && namespace === null) return
        this.#imports.push({
            form: 'static',
            specifier,
            names,
            namespace,
            range: rangeOf(statement),
        })
    }

    #exportNamed(statement: AstNode): void {
        if (field(statement, 'exportKind') === 'type') return
        const declaration = child(statement, 'declaration')
        if (declaration) {
            for (const name of declaredNames(declaration))
                this.#exports.push({ kind: 'local', name, local: name })
            return
        }
        const specifiers = children(statement, 'specifiers').filter(
            (item) => field(item, 'exportKind') !== 'type'
        )
        const specifier = sourceOf(statement)
        if (specifier === undefined) {
            for (const item of specifiers) {
                const local = child(item, 'local')
                const name = nameOf(child(item, 'exported'))
                if (isIdentifier(local) && name !== undefined)
                    this.#exportLocal(name, local)
            }
            return
        }
        if (specifiers.length === 0) return
        if (isFacadeSpecifier(specifier)) {
            this.#reexportedFacade(statement)
            return
        }
        const index = this.#linkOnly(specifier, statement)
        for (const item of specifiers) {
            const imported = nameOf(child(item, 'local'))
            const name = nameOf(child(item, 'exported'))
            if (imported !== undefined && name !== undefined)
                this.#exports.push({
                    kind: 'reexport',
                    name,
                    import: index,
                    imported,
                })
        }
    }

    #exportAll(statement: AstNode): void {
        const specifier = sourceOf(statement)
        if (
            specifier === undefined ||
            field(statement, 'exportKind') === 'type'
        )
            return
        if (isFacadeSpecifier(specifier)) {
            this.#reexportedFacade(statement)
            return
        }
        const exported = child(statement, 'exported')
        const index = this.#linkOnly(specifier, statement)
        this.#exports.push({
            kind: 'reexport',
            name: exported ? (nameOf(exported) ?? '*') : '*',
            import: index,
            imported: '*',
        })
    }

    #exportDefault(statement: AstNode): void {
        const declaration = child(statement, 'declaration')
        if (!declaration) return
        if (isIdentifier(declaration)) {
            this.#exportLocal('default', declaration)
            return
        }
        const id = child(declaration, 'id')
        if (
            (declaration.type === 'FunctionDeclaration' ||
                declaration.type === 'ClassDeclaration') &&
            isIdentifier(id)
        ) {
            this.#exports.push({
                kind: 'local',
                name: 'default',
                local: id.name,
            })
        }
    }

    /** `export { local as name }`: of a module binding, or of an import, which is a re-export. */
    #exportLocal(name: string, local: IdentifierNode): void {
        const symbol = this.#tracker.symbolOf(local)
        if (
            symbol?.declarations.some((declaration) =>
                this.#facadeLocals.has(declaration)
            )
        )
            return
        const imported = symbol ? this.#importedBy(symbol) : undefined
        if (imported)
            this.#exports.push({
                kind: 'reexport',
                name,
                import: imported.import,
                imported: imported.name,
            })
        else this.#exports.push({ kind: 'local', name, local: local.name })
    }

    #importedBy(symbol: LexicalSymbol): ImportedName | undefined {
        for (const declaration of symbol.declarations) {
            const found = this.#imported.get(declaration)
            if (found) return found
        }
        return undefined
    }

    /** A re-export's source: an import record that binds no local name. */
    /** `import x = require('./m')`: `x` names the module's exports, as a namespace import does. */
    #importEquals(statement: AstNode): void {
        if (field(statement, 'importKind') === 'type') return
        const reference = child(statement, 'moduleReference')
        const id = child(statement, 'id')
        if (
            reference?.type !== 'TSExternalModuleReference' ||
            !isIdentifier(id)
        )
            return
        const specifier = literalOf(child(reference, 'expression'))
        if (specifier === undefined || isFacadeSpecifier(specifier)) return
        this.#imported.set(id, { import: this.#imports.length, name: '*' })
        this.#imports.push({
            form: 'require',
            specifier,
            names: [],
            namespace: id.name,
            range: rangeOf(statement),
        })
    }

    /** A literal `import()` / `require()` becomes a record; `false` when its specifier is not a literal. */
    #moduleCall(call: AstNode): boolean {
        const argument =
            call.type === 'ImportExpression'
                ? child(call, 'source')
                : children(call, 'arguments')[0]
        const specifier = literalOf(argument)
        if (specifier === undefined) return false
        if (isFacadeSpecifier(specifier)) return true
        this.#imports.push({
            form: call.type === 'ImportExpression' ? 'dynamic' : 'require',
            specifier,
            names: [],
            namespace: null,
            range: rangeOf(call),
        })
        return true
    }

    #linkOnly(specifier: string, statement: AstNode): number {
        this.#imports.push({
            form: 'static',
            specifier,
            names: [],
            namespace: null,
            range: rangeOf(statement),
        })
        return this.#imports.length - 1
    }

    #reexportedFacade(statement: AstNode): void {
        this.#diagnostics.report(
            'TX1006',
            rangeOf(statement),
            'tx is not re-exported; each module imports it from "@tailwind-x/core"',
            {
                suggestedResolution:
                    'Import { tx } from "@tailwind-x/core" in each module that uses it.',
            }
        )
    }
}

/** A string literal's value, or a template literal's text when it has no expression. */
function literalOf(node: AstNode | undefined): string | undefined {
    if (!node) return undefined
    if (node.type === 'Literal' || node.type === 'StringLiteral') {
        const value = field(node, 'value')
        return typeof value === 'string' ? value : undefined
    }
    if (
        node.type !== 'TemplateLiteral' ||
        children(node, 'expressions').length > 0
    )
        return undefined
    const [quasi] = children(node, 'quasis')
    const value = quasi ? field(quasi, 'value') : undefined
    const cooked = (value as { readonly cooked?: unknown } | undefined)?.cooked
    return typeof cooked === 'string' ? cooked : undefined
}

function sourceOf(statement: AstNode): string | undefined {
    const source = child(statement, 'source')
    return source ? text(source, 'value') : undefined
}

/** An identifier's name or a string literal's value (`export { "a-b" as c }`). */
function nameOf(node: AstNode | undefined): string | undefined {
    if (!node) return undefined
    return isIdentifier(node) ? node.name : text(node, 'value')
}

/** The value names an exported declaration binds; type declarations and ambient ones bind none. */
function declaredNames(declaration: AstNode): readonly string[] {
    if (field(declaration, 'declare') === true) return []
    if (declaration.type === 'VariableDeclaration') {
        const names: string[] = []
        for (const declarator of children(declaration, 'declarations'))
            collectPattern(child(declarator, 'id'), names)
        return names
    }
    if (
        declaration.type === 'TSInterfaceDeclaration' ||
        declaration.type === 'TSTypeAliasDeclaration'
    )
        return []
    const id = child(declaration, 'id')
    return isIdentifier(id) ? [id.name] : []
}

function collectPattern(pattern: AstNode | undefined, names: string[]): void {
    if (!pattern) return
    if (isIdentifier(pattern)) {
        names.push(pattern.name)
        return
    }
    switch (pattern.type) {
        case 'ObjectPattern':
            for (const property of children(pattern, 'properties'))
                collectPattern(
                    property.type === 'RestElement'
                        ? child(property, 'argument')
                        : child(property, 'value'),
                    names
                )
            return
        case 'ArrayPattern':
            for (const element of children(pattern, 'elements'))
                collectPattern(element, names)
            return
        case 'RestElement':
            collectPattern(child(pattern, 'argument'), names)
            return
        case 'AssignmentPattern':
            collectPattern(child(pattern, 'left'), names)
            return
        default:
            return
    }
}
