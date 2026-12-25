/**
 * The TypeScript half of the binder: type-level declarations and scopes, entity names in types, enums, namespaces and
 * `import x =`. A name in a type position asks for the type meaning, the root of a qualified name for the namespace
 * meaning, and the names of `typeof` for the value meaning, as TypeScript resolves them.
 */
import {
    child,
    children,
    field,
    flag,
    isIdentifier,
    text,
    type AstNode,
} from '../ast.ts'
import type { Binder } from './binder.ts'
import { ANY_MEANING, Meaning, Scope, type MeaningMask } from './scope.ts'

/** Statements that never make a namespace a value (TypeScript's non-instantiated module state). */
const TYPE_ONLY_STATEMENTS: ReadonlySet<string> = new Set([
    'TSInterfaceDeclaration',
    'TSTypeAliasDeclaration',
    'ImportDeclaration',
    'TSImportEqualsDeclaration',
    'EmptyStatement',
])

export class TypeBinder {
    readonly #binder: Binder

    constructor(binder: Binder) {
        this.#binder = binder
    }

    /** Walk `node` if it is a TypeScript node with its own rule; false hands it back to the generic walk. */
    visit(node: AstNode, scope: Scope): boolean {
        const binder = this.#binder
        switch (node.type) {
            case 'TSTypeReference':
                this.#entity(
                    child(node, 'typeName'),
                    scope,
                    Meaning.Type,
                    Meaning.Namespace
                )
                binder.visit(child(node, 'typeArguments'), scope)
                return true
            case 'TSTypeQuery': {
                const name = child(node, 'exprName')
                if (name?.type === 'TSImportType') binder.visit(name, scope)
                else this.#entity(name, scope, Meaning.Value, Meaning.Value)
                binder.visit(child(node, 'typeArguments'), scope)
                return true
            }
            case 'TSImportType':
                this.#nonLexicalChain(child(node, 'qualifier'), scope)
                binder.visit(child(node, 'options'), scope)
                binder.visit(child(node, 'typeArguments'), scope)
                return true
            case 'TSClassImplements':
            case 'TSInterfaceHeritage':
                this.#entity(
                    child(node, 'expression'),
                    scope,
                    Meaning.Type,
                    Meaning.Namespace
                )
                binder.visit(child(node, 'typeArguments'), scope)
                return true
            case 'TSQualifiedName':
                this.#entity(node, scope, Meaning.Type, Meaning.Namespace)
                return true
            case 'TSTypeParameter':
                this.#typeParameter(node, scope, scope)
                return true
            case 'TSTypeAliasDeclaration':
            case 'TSInterfaceDeclaration': {
                const id = child(node, 'id')
                if (id) binder.declare(id, scope, Meaning.Type, scope)
                const inner = new Scope('type', scope)
                binder.visit(child(node, 'typeParameters'), inner)
                for (const heritage of children(node, 'extends'))
                    binder.visit(heritage, inner)
                binder.visit(child(node, 'typeAnnotation'), inner)
                binder.visit(child(node, 'body'), inner)
                return true
            }
            case 'TSPropertySignature':
                this.#key(node, scope)
                binder.visit(child(node, 'typeAnnotation'), scope)
                return true
            case 'TSMethodSignature':
                this.#key(node, scope)
                this.#signature(node, scope)
                return true
            case 'TSCallSignatureDeclaration':
            case 'TSConstructSignatureDeclaration':
            case 'TSFunctionType':
            case 'TSConstructorType':
                this.#signature(node, scope)
                return true
            case 'TSIndexSignature': {
                const inner = new Scope('type', scope)
                for (const parameter of children(node, 'parameters'))
                    binder.bindPattern(parameter, inner, Meaning.Value, inner)
                binder.visit(child(node, 'typeAnnotation'), inner)
                return true
            }
            case 'TSMappedType': {
                const inner = new Scope('type', scope)
                const key = child(node, 'key')
                if (key) binder.declare(key, inner, Meaning.Type, inner)
                binder.visit(child(node, 'constraint'), inner)
                binder.visit(child(node, 'nameType'), inner)
                binder.visit(child(node, 'typeAnnotation'), inner)
                return true
            }
            case 'TSConditionalType': {
                binder.visit(child(node, 'checkType'), scope)
                const inner = new Scope('conditional', scope)
                binder.visit(child(node, 'extendsType'), inner)
                binder.visit(child(node, 'trueType'), inner)
                binder.visit(child(node, 'falseType'), scope)
                return true
            }
            case 'TSInferType': {
                const parameter = child(node, 'typeParameter')
                if (parameter)
                    this.#typeParameter(
                        parameter,
                        scope.nearest('conditional') ?? scope,
                        scope
                    )
                return true
            }
            case 'TSTypePredicate': {
                const name = child(node, 'parameterName')
                if (name && isIdentifier(name))
                    binder.reference(name, scope, Meaning.Value)
                binder.visit(child(node, 'typeAnnotation'), scope)
                return true
            }
            case 'TSNamedTupleMember':
                binder.nonLexical(child(node, 'label'), scope)
                binder.visit(child(node, 'elementType'), scope)
                return true
            case 'TSDeclareFunction': {
                const id = child(node, 'id')
                if (id) {
                    binder.declare(id, scope, Meaning.Value, scope, {
                        moduleBinding: binder.isModuleStatement(node),
                        typeOnly: false,
                    })
                }
                binder.visitFunction(node, scope)
                return true
            }
            case 'TSEmptyBodyFunctionExpression':
                binder.visitFunction(node, scope)
                return true
            case 'TSEnumDeclaration':
                this.#enum(node, scope)
                return true
            case 'TSModuleDeclaration':
                this.#namespace(node, scope)
                return true
            case 'TSImportEqualsDeclaration': {
                const typeOnly = field(node, 'importKind') === 'type'
                const id = child(node, 'id')
                if (id) {
                    binder.declare(id, scope, Meaning.Alias, scope, {
                        moduleBinding:
                            binder.isModuleStatement(node) && !typeOnly,
                        typeOnly,
                    })
                }
                const reference = child(node, 'moduleReference')
                if (reference?.type !== 'TSExternalModuleReference') {
                    this.#entity(
                        reference,
                        scope,
                        ANY_MEANING,
                        Meaning.Namespace
                    )
                }
                return true
            }
            case 'TSExportAssignment': {
                const expression = child(node, 'expression')
                if (expression && isIdentifier(expression))
                    binder.reference(expression, scope, ANY_MEANING)
                else binder.visit(expression, scope)
                return true
            }
            case 'TSNamespaceExportDeclaration':
                binder.nonLexical(child(node, 'id'), scope)
                return true
            default:
                return false
        }
    }

    #typeParameter(node: AstNode, target: Scope, scope: Scope): void {
        const name = child(node, 'name')
        if (name) this.#binder.declare(name, target, Meaning.Type, scope)
        this.#binder.visit(child(node, 'constraint'), scope)
        this.#binder.visit(child(node, 'default'), scope)
    }

    /** A call, construct, method or function type signature: its parameters and type parameters share a scope. */
    #signature(node: AstNode, scope: Scope): void {
        const inner = new Scope('type', scope)
        this.#binder.visit(child(node, 'typeParameters'), inner)
        for (const parameter of children(node, 'params'))
            this.#binder.bindPattern(parameter, inner, Meaning.Value, inner)
        this.#binder.visit(child(node, 'returnType'), inner)
    }

    #key(node: AstNode, scope: Scope): void {
        const key = child(node, 'key')
        if (!key) return
        if (flag(node, 'computed')) this.#binder.visit(key, scope)
        else this.#binder.nonLexical(key, scope)
    }

    /**
     * An entity name: a lone identifier asks for `leaf`; in a qualified name the root asks for `root` and every later
     * part names a member, not a binding.
     */
    #entity(
        node: AstNode | undefined,
        scope: Scope,
        leaf: MeaningMask,
        root: MeaningMask
    ): void {
        if (!node) return
        if (isIdentifier(node)) return this.#binder.reference(node, scope, leaf)
        if (node.type === 'TSQualifiedName') {
            this.#root(child(node, 'left'), scope, root)
            return this.#binder.nonLexical(child(node, 'right'), scope)
        }
        if (node.type === 'MemberExpression' && !flag(node, 'computed')) {
            this.#root(child(node, 'object'), scope, root)
            return this.#binder.nonLexical(child(node, 'property'), scope)
        }
        this.#binder.visit(node, scope)
    }

    #root(node: AstNode | undefined, scope: Scope, meaning: MeaningMask): void {
        this.#entity(node, scope, meaning, meaning)
    }

    #nonLexicalChain(node: AstNode | undefined, scope: Scope): void {
        if (!node) return
        if (isIdentifier(node)) return this.#binder.nonLexical(node, scope)
        this.#nonLexicalChain(child(node, 'left'), scope)
        this.#nonLexicalChain(child(node, 'right'), scope)
    }

    #enum(node: AstNode, scope: Scope): void {
        const binder = this.#binder
        const id = child(node, 'id')
        if (id) {
            binder.declare(
                id,
                scope,
                Meaning.Value | Meaning.Type | Meaning.Namespace,
                scope,
                {
                    moduleBinding: binder.isModuleStatement(node),
                    typeOnly: false,
                }
            )
        }
        const inner = new Scope('enum', scope)
        const body = child(node, 'body')
        const members = body ? children(body, 'members') : []
        for (const member of members) {
            const memberId = child(member, 'id')
            if (memberId && isIdentifier(memberId))
                binder.declare(memberId, inner, Meaning.Value, inner)
            else if (
                memberId?.type === 'Literal' &&
                typeof field(memberId, 'value') === 'string'
            ) {
                inner.declare(
                    String(field(memberId, 'value')),
                    memberId,
                    Meaning.Value,
                    { moduleBinding: false, typeOnly: false }
                )
            } else binder.visit(memberId, inner)
        }
        for (const member of members)
            binder.visit(child(member, 'initializer'), inner)
    }

    #namespace(node: AstNode, scope: Scope): void {
        const binder = this.#binder
        const id = child(node, 'id')
        const body = child(node, 'body')
        const statements = body ? children(body, 'body') : []
        if (text(node, 'kind') === 'global' || flag(node, 'global')) {
            binder.nonLexical(id, scope)
            return binder.visitStatements(
                statements,
                new Scope('namespace', scope, binder.globalScope)
            )
        }
        if (!id || !(isIdentifier(id) || id.type === 'TSQualifiedName')) {
            return binder.visitStatements(
                statements,
                new Scope('namespace', scope)
            )
        }
        const meanings =
            Meaning.Namespace | (isInstantiated(statements) ? Meaning.Value : 0)
        let inner = scope
        for (const [index, name] of qualifiedParts(id).entries()) {
            binder.declare(name, inner, meanings, inner, {
                moduleBinding: index === 0 && binder.isModuleStatement(node),
                typeOnly: false,
            })
            inner = new Scope('namespace', inner)
        }
        binder.visitStatements(statements, inner)
    }
}

/** The identifiers of `A.B.C`, root first. */
function qualifiedParts(node: AstNode): AstNode[] {
    if (node.type !== 'TSQualifiedName') return [node]
    const left = child(node, 'left')
    const right = child(node, 'right')
    return [...(left ? qualifiedParts(left) : []), ...(right ? [right] : [])]
}

/** Whether a namespace body declares a value (TypeScript's instantiated module state). */
function isInstantiated(statements: readonly AstNode[]): boolean {
    return statements.some((statement) => {
        const declaration =
            statement.type === 'ExportNamedDeclaration'
                ? (child(statement, 'declaration') ?? statement)
                : statement
        if (declaration.type === 'TSModuleDeclaration') {
            const body = child(declaration, 'body')
            return isInstantiated(body ? children(body, 'body') : [])
        }
        if (
            declaration !== statement &&
            declaration.type === 'TSImportEqualsDeclaration'
        )
            return true
        return !TYPE_ONLY_STATEMENTS.has(declaration.type)
    })
}
