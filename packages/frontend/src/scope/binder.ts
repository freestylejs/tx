/**
 * The binder: one walk over a program that builds its scopes, declares every binding and records every identifier with
 * its role. References are resolved after the walk, so hoisting and use-before-declaration resolve as TypeScript's
 * binder resolves them. Modules are strict code: a function declaration in a block belongs to that block.
 *
 * Every node type is walked: a type the binder does not special-case is walked by oxc's visitor keys, and an identifier
 * reached that way is a value reference. Each position where an identifier is not a reference is handled explicitly.
 */
import {
    child,
    children,
    field,
    flag,
    forEachChild,
    isIdentifier,
    type AstNode,
    type IdentifierNode,
} from '../ast.ts'
import {
    ANY_MEANING,
    Meaning,
    Scope,
    type BindingSymbol,
    type MeaningMask,
} from './scope.ts'
import { TypeBinder } from './type_binder.ts'
import {
    isIntrinsicJsxName,
    sameSpan,
    moduleDeclarationOf,
    skipTrivia,
} from './binding_syntax.ts'

export type OccurrenceRole = 'binding' | 'reference' | 'non-lexical'

/** One identifier of the program: where its name starts, what it does there, and the symbol it names. */
export interface IdentifierOccurrence {
    readonly node: IdentifierNode
    readonly name: string
    /** UTF-16 offset of the name (after any decorators). */
    readonly start: number
    readonly role: OccurrenceRole
    /** For a reference, the meaning it asks for; for a binding, the meanings it declares. */
    readonly meaning: MeaningMask
    readonly symbol: BindingSymbol | undefined
}

interface MutableOccurrence extends IdentifierOccurrence {
    symbol: BindingSymbol | undefined
}

export interface BindOptions {
    readonly moduleBinding: boolean
    readonly typeOnly: boolean
}

const PLAIN: BindOptions = { moduleBinding: false, typeOnly: false }

export interface BindingResult {
    readonly moduleScope: Scope
    readonly visibleScope: Scope
    readonly occurrences: ReadonlyMap<AstNode, IdentifierOccurrence>
}

export class Binder {
    readonly #text: string
    readonly #occurrences = new Map<AstNode, MutableOccurrence>()
    readonly #pending: Array<{ occurrence: MutableOccurrence; scope: Scope }> =
        []
    readonly #global: Scope
    readonly #module: Scope
    readonly #types: TypeBinder
    #moduleStatement: AstNode | undefined

    constructor(text: string, enclosingScope?: Scope) {
        this.#text = text
        this.#global =
            enclosingScope?.nearest('global') ?? new Scope('global', undefined)
        this.#module = new Scope('module', enclosingScope ?? this.#global)
        this.#types = new TypeBinder(this)
    }

    bind(
        program: AstNode,
        instanceStatements?: ReadonlySet<AstNode>
    ): BindingResult {
        const instance = instanceStatements
            ? new Scope('module', this.#module)
            : this.#module
        for (const statement of children(program, 'body')) {
            this.#moduleStatement = moduleDeclarationOf(statement)
            this.visit(
                statement,
                instanceStatements?.has(statement) ? instance : this.#module
            )
        }
        this.#moduleStatement = undefined
        return {
            moduleScope: this.#module,
            visibleScope: instance,
            occurrences: this.resolveOccurrences(),
        }
    }

    /** Resolve references after all declarations in a program or binding pattern have been walked. */
    resolveOccurrences(): ReadonlyMap<AstNode, IdentifierOccurrence> {
        for (const { occurrence, scope } of this.#pending) {
            occurrence.symbol = scope.resolve(
                occurrence.name,
                occurrence.meaning
            )
        }
        return this.#occurrences
    }

    // ---- recording ----------------------------------------------------------------------------------------------

    /** Record `node` as a reference resolved later from `scope`. */
    reference(node: AstNode, scope: Scope, meaning: MeaningMask): void {
        if (!isIdentifier(node)) return this.visit(node, scope)
        const occurrence = this.#record(node, 'reference', meaning, undefined)
        if (occurrence) this.#pending.push({ occurrence, scope })
        this.#visitIdentifierChildren(node, scope)
    }

    /** Record an identifier that names no lexical binding (a property name, a label, an exported name). */
    nonLexical(node: AstNode | undefined, scope: Scope): void {
        if (!node) return
        if (!isIdentifier(node)) return this.visit(node, scope)
        this.#record(node, 'non-lexical', 0, undefined)
        this.#visitIdentifierChildren(node, scope)
    }

    /** Declare an identifier in `target`; its annotations are walked in `scope`. */
    declare(
        node: AstNode,
        target: Scope,
        meanings: MeaningMask,
        scope: Scope,
        options: BindOptions = PLAIN
    ): void {
        if (!isIdentifier(node)) return
        const symbol = target.declare(node.name, node, meanings, options)
        this.#record(node, 'binding', meanings, symbol)
        this.#visitIdentifierChildren(node, scope)
    }

    /** Whether `node` is the top-level statement whose names are module-static bindings. */
    isModuleStatement(node: AstNode): boolean {
        return node === this.#moduleStatement
    }

    get globalScope(): Scope {
        return this.#global
    }

    #record(
        node: IdentifierNode,
        role: OccurrenceRole,
        meaning: MeaningMask,
        symbol: BindingSymbol | undefined
    ): MutableOccurrence | undefined {
        if (this.#occurrences.has(node)) return undefined
        const occurrence: MutableOccurrence = {
            node,
            name: node.name,
            start: this.#nameStart(node),
            role,
            meaning,
            symbol,
        }
        this.#occurrences.set(node, occurrence)
        return occurrence
    }

    #visitIdentifierChildren(node: AstNode, scope: Scope): void {
        for (const decorator of children(node, 'decorators'))
            this.visit(decorator, scope)
        const annotation = child(node, 'typeAnnotation')
        if (annotation) this.visit(annotation, scope)
    }

    /** The offset of an identifier's name: a parameter's span starts at its decorators. */
    #nameStart(node: IdentifierNode): number {
        const decorators = children(node, 'decorators')
        if (decorators.length === 0) return node.start
        return skipTrivia(this.#text, decorators.at(-1)!.end)
    }

    // ---- patterns -----------------------------------------------------------------------------------------------

    /** Declare every name of a binding pattern in `target`; defaults, keys and annotations are walked in `scope`. */
    bindPattern(
        pattern: AstNode | undefined,
        target: Scope,
        meanings: MeaningMask,
        scope: Scope,
        options: BindOptions = PLAIN
    ): void {
        if (!pattern) return
        switch (pattern.type) {
            case 'Identifier':
                return this.declare(pattern, target, meanings, scope, options)
            case 'ObjectPattern':
                for (const property of children(pattern, 'properties')) {
                    if (property.type === 'RestElement') {
                        this.bindPattern(
                            child(property, 'argument'),
                            target,
                            meanings,
                            scope,
                            options
                        )
                        continue
                    }
                    this.#propertyKey(property, scope)
                    this.bindPattern(
                        child(property, 'value'),
                        target,
                        meanings,
                        scope,
                        options
                    )
                }
                return this.#patternExtras(pattern, scope)
            case 'ArrayPattern':
                for (const element of children(pattern, 'elements'))
                    this.bindPattern(element, target, meanings, scope, options)
                return this.#patternExtras(pattern, scope)
            case 'AssignmentPattern':
                this.bindPattern(
                    child(pattern, 'left'),
                    target,
                    meanings,
                    scope,
                    options
                )
                this.visit(child(pattern, 'right'), scope)
                return this.#patternExtras(pattern, scope)
            case 'RestElement':
                this.bindPattern(
                    child(pattern, 'argument'),
                    target,
                    meanings,
                    scope,
                    options
                )
                return this.#patternExtras(pattern, scope)
            case 'TSParameterProperty':
                for (const decorator of children(pattern, 'decorators'))
                    this.visit(decorator, scope)
                return this.bindPattern(
                    child(pattern, 'parameter'),
                    target,
                    meanings,
                    scope,
                    options
                )
            default:
                return this.visit(pattern, scope)
        }
    }

    #patternExtras(pattern: AstNode, scope: Scope): void {
        for (const decorator of children(pattern, 'decorators'))
            this.visit(decorator, scope)
        const annotation = child(pattern, 'typeAnnotation')
        if (annotation) this.visit(annotation, scope)
    }

    /** A property key: walked when computed, skipped for shorthand (its value is the same identifier), else a name. */
    #propertyKey(property: AstNode, scope: Scope): void {
        const key = child(property, 'key')
        if (!key) return
        if (flag(property, 'computed')) return this.visit(key, scope)
        if (flag(property, 'shorthand')) return
        this.nonLexical(key, scope)
    }

    // ---- traversal ----------------------------------------------------------------------------------------------

    visit(node: AstNode | undefined, scope: Scope): void {
        if (!node) return
        if (node.type.startsWith('TS') && this.#types.visit(node, scope)) return
        switch (node.type) {
            case 'Identifier':
                return this.reference(node, scope, Meaning.Value)
            case 'JSXIdentifier':
                return this.nonLexical(node, scope)
            case 'BlockStatement':
                return this.visitStatements(
                    children(node, 'body'),
                    new Scope('block', scope)
                )
            case 'StaticBlock':
                return this.visitStatements(
                    children(node, 'body'),
                    new Scope('function', scope)
                )
            case 'VariableDeclaration':
                return this.#variableDeclaration(node, scope)
            case 'FunctionDeclaration':
                this.#declareModuleAware(
                    child(node, 'id'),
                    node,
                    scope,
                    Meaning.Value
                )
                return this.visitFunction(node, scope)
            case 'FunctionExpression':
            case 'ArrowFunctionExpression':
                return this.visitFunction(node, scope)
            case 'ClassDeclaration':
                this.#declareModuleAware(
                    child(node, 'id'),
                    node,
                    scope,
                    Meaning.Value | Meaning.Type
                )
                return this.#visitClass(node, scope, false)
            case 'ClassExpression':
                return this.#visitClass(node, scope, true)
            case 'ForStatement':
            case 'ForInStatement':
            case 'ForOfStatement': {
                const loopScope = new Scope('block', scope)
                return forEachChild(node, (item) => this.visit(item, loopScope))
            }
            case 'SwitchStatement': {
                this.visit(child(node, 'discriminant'), scope)
                const cases = new Scope('block', scope)
                for (const item of children(node, 'cases'))
                    this.visit(item, cases)
                return
            }
            case 'CatchClause': {
                const catchScope = new Scope('catch', scope)
                this.bindPattern(
                    child(node, 'param'),
                    catchScope,
                    Meaning.Value,
                    catchScope
                )
                return this.visit(child(node, 'body'), catchScope)
            }
            case 'LabeledStatement':
                this.nonLexical(child(node, 'label'), scope)
                return this.visit(child(node, 'body'), scope)
            case 'BreakStatement':
            case 'ContinueStatement':
                return this.nonLexical(child(node, 'label'), scope)
            case 'ImportDeclaration':
                return this.#importDeclaration(node, scope)
            case 'ExportNamedDeclaration':
                return this.#exportNamed(node, scope)
            case 'ExportAllDeclaration':
                return this.nonLexical(child(node, 'exported'), scope)
            case 'ExportDefaultDeclaration':
                return this.visit(child(node, 'declaration'), scope)
            case 'Property':
                if (flag(node, 'shorthand'))
                    return this.visit(child(node, 'value'), scope)
                this.#propertyKey(node, scope)
                return this.visit(child(node, 'value'), scope)
            case 'MemberExpression':
                this.visit(child(node, 'object'), scope)
                if (flag(node, 'computed'))
                    return this.visit(child(node, 'property'), scope)
                return this.nonLexical(child(node, 'property'), scope)
            case 'MetaProperty':
                this.nonLexical(child(node, 'meta'), scope)
                return this.nonLexical(child(node, 'property'), scope)
            case 'ImportAttribute':
                this.nonLexical(child(node, 'key'), scope)
                return
            case 'V8IntrinsicExpression':
                this.nonLexical(child(node, 'name'), scope)
                for (const argument of children(node, 'arguments'))
                    this.visit(argument, scope)
                return
            case 'JSXOpeningElement':
            case 'JSXClosingElement':
                this.#jsxElementName(child(node, 'name'), scope)
                this.visit(child(node, 'typeArguments'), scope)
                for (const attribute of children(node, 'attributes'))
                    this.visit(attribute, scope)
                return
            case 'JSXAttribute':
                this.nonLexical(child(node, 'name'), scope)
                return this.visit(child(node, 'value'), scope)
            case 'JSXNamespacedName':
                this.nonLexical(child(node, 'namespace'), scope)
                return this.nonLexical(child(node, 'name'), scope)
            default:
                return forEachChild(node, (item) => this.visit(item, scope))
        }
    }

    visitStatements(statements: readonly AstNode[], scope: Scope): void {
        for (const statement of statements) this.visit(statement, scope)
    }

    /** A function-like node: its parameters, type parameters, return type and body share one scope. */
    visitFunction(node: AstNode, scope: Scope): void {
        let outer = scope
        const id = child(node, 'id')
        if (node.type === 'FunctionExpression' && id) {
            outer = new Scope('function-name', scope)
            this.declare(id, outer, Meaning.Value, outer)
        }
        const inner = new Scope('function', outer)
        this.visit(child(node, 'typeParameters'), inner)
        for (const parameter of children(node, 'params'))
            this.bindPattern(parameter, inner, Meaning.Value, inner)
        this.visit(child(node, 'returnType'), inner)
        const body = child(node, 'body')
        if (body?.type === 'BlockStatement')
            this.visitStatements(children(body, 'body'), inner)
        else this.visit(body, inner)
    }

    #declareModuleAware(
        id: AstNode | undefined,
        declaration: AstNode,
        scope: Scope,
        meanings: MeaningMask
    ): void {
        if (!id) return
        this.declare(id, scope, meanings, scope, {
            moduleBinding: this.isModuleStatement(declaration),
            typeOnly: false,
        })
    }

    #variableDeclaration(node: AstNode, scope: Scope): void {
        const target = field(node, 'kind') === 'var' ? scope.varScope : scope
        const options: BindOptions = {
            moduleBinding: this.isModuleStatement(node),
            typeOnly: false,
        }
        for (const declarator of children(node, 'declarations')) {
            this.bindPattern(
                child(declarator, 'id'),
                target,
                Meaning.Value,
                scope,
                options
            )
            this.visit(child(declarator, 'init'), scope)
        }
    }

    #visitClass(node: AstNode, scope: Scope, expression: boolean): void {
        for (const decorator of children(node, 'decorators'))
            this.visit(decorator, scope)
        const classScope = new Scope('class', scope)
        const id = child(node, 'id')
        if (expression && id)
            this.declare(
                id,
                classScope,
                Meaning.Value | Meaning.Type,
                classScope
            )
        this.visit(child(node, 'typeParameters'), classScope)
        this.visit(child(node, 'superClass'), classScope)
        this.visit(child(node, 'superTypeArguments'), classScope)
        for (const heritage of children(node, 'implements'))
            this.visit(heritage, classScope)
        const body = child(node, 'body')
        for (const member of body ? children(body, 'body') : [])
            this.#classMember(member, classScope)
    }

    #classMember(member: AstNode, scope: Scope): void {
        switch (member.type) {
            case 'MethodDefinition':
            case 'TSAbstractMethodDefinition':
            case 'PropertyDefinition':
            case 'AccessorProperty':
            case 'TSAbstractPropertyDefinition':
            case 'TSAbstractAccessorProperty': {
                for (const decorator of children(member, 'decorators'))
                    this.visit(decorator, scope)
                this.#propertyKey(member, scope)
                this.visit(child(member, 'typeAnnotation'), scope)
                const value = child(member, 'value')
                if (
                    value &&
                    (value.type === 'FunctionExpression' ||
                        value.type === 'TSEmptyBodyFunctionExpression')
                ) {
                    return this.visitFunction(value, scope)
                }
                return this.visit(value, scope)
            }
            default:
                return this.visit(member, scope)
        }
    }

    #importDeclaration(node: AstNode, scope: Scope): void {
        const declarationTypeOnly = field(node, 'importKind') === 'type'
        const top = this.isModuleStatement(node)
        for (const specifier of children(node, 'specifiers')) {
            const typeOnly =
                declarationTypeOnly || field(specifier, 'importKind') === 'type'
            const local = child(specifier, 'local')
            if (local) {
                this.declare(local, scope, Meaning.Alias, scope, {
                    moduleBinding: top && !typeOnly,
                    typeOnly,
                })
            }
            const imported = child(specifier, 'imported')
            if (imported && imported !== local && !sameSpan(imported, local))
                this.nonLexical(imported, scope)
        }
        for (const attribute of children(node, 'attributes'))
            this.visit(attribute, scope)
    }

    #exportNamed(node: AstNode, scope: Scope): void {
        const declaration = child(node, 'declaration')
        if (declaration) return this.visit(declaration, scope)
        const reexport = child(node, 'source') !== undefined
        for (const specifier of children(node, 'specifiers')) {
            const local = child(specifier, 'local')
            const exported = child(specifier, 'exported')
            if (local && reexport) this.nonLexical(local, scope)
            else if (local) this.reference(local, scope, ANY_MEANING)
            if (exported && !sameSpan(exported, local))
                this.nonLexical(exported, scope)
        }
        for (const attribute of children(node, 'attributes'))
            this.visit(attribute, scope)
    }

    /** A JSX element name: an intrinsic tag names nothing; a component tag or a member tag's root is a value. */
    #jsxElementName(name: AstNode | undefined, scope: Scope): void {
        if (!name) return
        if (name.type === 'JSXIdentifier' && isIdentifier(name)) {
            if (isIntrinsicJsxName(name.name))
                return this.nonLexical(name, scope)
            return this.reference(name, scope, Meaning.Value)
        }
        if (name.type === 'JSXMemberExpression') {
            const object = child(name, 'object')
            if (object?.type === 'JSXIdentifier')
                this.reference(object, scope, Meaning.Value)
            else this.#jsxElementName(object, scope)
            return this.nonLexical(child(name, 'property'), scope)
        }
        return this.visit(name, scope)
    }
}
