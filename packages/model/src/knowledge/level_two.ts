import { defineRecord, field, type Infer } from '../records/define_record.ts'
import {
    type CertificationEntry,
    CertificationIndex,
    certificationKey,
    propertyCells,
    rankUnsafeFlag,
} from './certification.ts'
import { type ClassFact, keyInputs, mergeFacts } from './class_facts.ts'
import { referencedVariables } from './declarations.ts'
import {
    type CatalogueClass,
    CatalogueClassSchema,
    namespacesByRoot,
    type RootNamespaces,
    RootNamespaceRecordSchema,
    ThemeEntryRecordSchema,
} from './evidence.ts'
import {
    CatalogueFacts,
    graphOf,
    type Knowledge,
    type LevelOneKnowledge,
    type ResolveBase,
} from './level_one.ts'
import { levelOneRank } from './project_order.ts'
import {
    LayeredVariableFacts,
    type VariableFacts,
    type VariableGraph,
    type VariableWriter,
} from './variable_graph.ts'

/**
 * Level 2 (architecture §4.3): what a project adds to or changes in Tailwind's own
 * stylesheet, merged with Level 1 under the stable-key rule. A Tailwind class keeps the key
 * Tailwind's own stylesheet gives it; a variable Level 1 does not know is
 * placed by the project's utilities; merging is decided by the whole
 * project's stylesheet.
 */

/**
 * A project state's evidence: the project-state evidence of every class that
 * may differ from Level 1 (`classes`, each with its rank in the project's
 * order, `project_order.ts`), the Level 1 classes the project's catalogue
 * lacks, and the project's recorded namespaces and theme. A Level 1 class
 * outside `classes` keeps its Level 1 rank on the project's scale.
 */
export const LevelTwoEvidence = defineRecord('tx-level2-evidence', {
    classes: field.array(CatalogueClassSchema),
    /** The modifier lists the classes' `modifiers` index into. */
    modifierLists: field.array(field.array(field.string())),
    removed: field.array(field.string()),
    namespaces: field.array(RootNamespaceRecordSchema),
    theme: field.array(ThemeEntryRecordSchema),
})
export type LevelTwoEvidence = Infer<typeof LevelTwoEvidence.schema>

/**
 * Readers and certified defaults under the stable-key rule: Level 1 for every variable
 * Level 1 knows at that target, the project for the others.
 */
export class LevelOneFirstFacts implements VariableFacts {
    readonly #levelOne: VariableGraph
    readonly #project: VariableFacts

    constructor(levelOne: VariableGraph, project: VariableFacts) {
        this.#levelOne = levelOne
        this.#project = project
    }

    isHelper(variable: string): boolean {
        return this.#project.isHelper(variable)
    }

    isRead(variable: string): boolean {
        return this.#project.isRead(variable)
    }

    knows(variable: string, target: string): boolean {
        return this.#project.knows(variable, target)
    }

    readers(variable: string, target: string): readonly string[] {
        return this.#levelOne.knows(variable, target)
            ? this.#levelOne.readers(variable, target)
            : this.#project.readers(variable, target)
    }

    writers(variable: string, target: string): readonly VariableWriter[] {
        return this.#levelOne.knows(variable, target)
            ? this.#levelOne.writers(variable, target)
            : this.#project.writers(variable, target)
    }
}

const sameEvidence = (left: CatalogueClass, right: CatalogueClass): boolean =>
    JSON.stringify(left.entries) === JSON.stringify(right.entries) &&
    JSON.stringify(left.candidate) === JSON.stringify(right.candidate)

/** A project's knowledge: Level 1 plus its Level 2, under the stable-key rule. */
export class ProjectKnowledge implements Knowledge {
    readonly levelOne: LevelOneKnowledge
    readonly evidence: LevelTwoEvidence
    readonly candidates: readonly string[]
    /** Level 1 classes whose CSS the project changed. */
    readonly changed: ReadonlySet<string>
    /** Classes Level 1 does not have. */
    readonly added: ReadonlySet<string>
    readonly #removed: ReadonlySet<string>
    readonly #projectGraph: VariableGraph
    readonly #mergeFacts: VariableFacts
    readonly #added: CatalogueFacts
    readonly #changedEvidence: ReadonlyMap<string, CatalogueClass>
    readonly #addedEvidence: readonly CatalogueClass[]
    readonly #facts = new Map<string, ClassFact>()
    readonly #projectEntries = new Map<string, CertificationEntry>()
    readonly #affected: ReadonlySet<string>
    /** The project ranks of the classes in the evidence (`null`: Tailwind gives none). */
    readonly #ranks = new Map<string, bigint | null>()
    readonly #namespaceRoots = new Map<string, string[]>()
    readonly #namespaces: ReadonlyMap<string, RootNamespaces>
    #certification: CertificationIndex | undefined

    constructor(levelOne: LevelOneKnowledge, evidence: LevelTwoEvidence) {
        this.levelOne = levelOne
        this.evidence = evidence
        this.#removed = new Set(evidence.removed)
        const changed = new Map<string, CatalogueClass>()
        const added: CatalogueClass[] = []
        for (const classEvidence of evidence.classes) {
            this.#ranks.set(
                classEvidence.name,
                classEvidence.order === null
                    ? null
                    : BigInt(classEvidence.order)
            )
            const own = levelOne.classEvidence(classEvidence.name)
            if (own === undefined) added.push(classEvidence)
            else if (!sameEvidence(own, classEvidence))
                changed.set(classEvidence.name, classEvidence)
        }
        this.#changedEvidence = changed
        this.#addedEvidence = added
        this.changed = new Set(changed.keys())
        this.added = new Set(added.map((classEvidence) => classEvidence.name))
        // The project's stylesheet is Level 1's plus every class the project
        // adds or changes: a project utility adds to a core one of the same
        // name, it never replaces it.
        this.#projectGraph = graphOf([...changed.values(), ...added])
        this.#mergeFacts = new LayeredVariableFacts(
            levelOne.graph,
            this.#projectGraph
        )
        const keyFacts = new LevelOneFirstFacts(
            levelOne.graph,
            this.#mergeFacts
        )
        this.#added = new CatalogueFacts(added, {
            keyFacts,
            mergeFacts: this.#mergeFacts,
            outside: (candidate) => this.fact(candidate),
            // The stable-key rule: a root Tailwind's own stylesheet has keeps its value properties.
            roots: new Set(
                levelOne.candidates.flatMap((candidate) => {
                    const parse = levelOne.classEvidence(candidate)?.candidate
                    return parse?.kind === 'functional' ? [parse.root] : []
                })
            ),
            rootValueProperties: (root) =>
                levelOne.hasRoot(root)
                    ? levelOne.valueProperties(root)
                    : undefined,
        })
        this.#affected = this.#affectedClasses()
        this.candidates = [
            ...levelOne.candidates.filter(
                (candidate) => !this.#removed.has(candidate)
            ),
            ...added.map((classEvidence) => classEvidence.name),
        ]
        this.#namespaces = namespacesByRoot(evidence.namespaces)
        for (const [root, namespaces] of this.#namespaces)
            for (const namespace of namespaces.value) {
                const list = this.#namespaceRoots.get(namespace)
                if (list) list.push(root)
                else this.#namespaceRoots.set(namespace, [root])
            }
    }

    /**
     * Level 1 classes whose merge facts the project changes (the bounded
     * closure of architecture §4.3). The readers, writers and certified defaults of a
     * Level 1 class's own variables stay Level 1's (the stable-key rule: Level 1 knows every
     * variable its classes write or read), so the only project facts its merge
     * facts read are whether a variable is read and whether it is a helper.
     * Both only grow from Level 1 to the project: a class is affected when one
     * of its variables is read, or is a helper, in the project's classes alone.
     */
    #affectedClasses(): ReadonlySet<string> {
        const touched = new Set<string>()
        for (const classEvidence of [
            ...this.#changedEvidence.values(),
            ...this.#addedEvidence,
        ])
            for (const entry of classEvidence.entries)
                for (const declaration of entry.declarations) {
                    if (declaration.property.startsWith('--'))
                        touched.add(declaration.property)
                    for (const variable of referencedVariables(
                        declaration.value
                    ))
                        touched.add(variable)
                }
        const base = this.levelOne.graph
        const shifted = new Set<string>()
        for (const variable of touched)
            if (
                (!base.isRead(variable) &&
                    this.#projectGraph.isRead(variable)) ||
                (!base.isHelper(variable) &&
                    this.#projectGraph.isHelper(variable))
            )
                shifted.add(variable)
        const affected = new Set<string>()
        if (shifted.size === 0) return affected
        for (const candidate of this.levelOne.candidates) {
            if (this.#changedEvidence.has(candidate)) continue
            const sketch = this.levelOne.sketch(candidate)
            if (sketch?.variables.some((variable) => shifted.has(variable)))
                affected.add(candidate)
        }
        return affected
    }

    /** Whether this class needs the project's fact instead of the saved Level 1 fact. */
    hasProjectFact(candidate: string): boolean {
        return (
            this.added.has(candidate) ||
            this.changed.has(candidate) ||
            this.#affected.has(candidate)
        )
    }

    fact(candidate: string): ClassFact | undefined {
        if (this.#removed.has(candidate)) return undefined
        const cached = this.#facts.get(candidate)
        if (cached) return cached
        let fact: ClassFact | undefined
        if (this.added.has(candidate)) fact = this.#added.fact(candidate)
        else {
            const own = this.levelOne.fact(candidate)
            if (!own) return undefined
            const projectEvidence =
                this.#changedEvidence.get(candidate) ??
                (this.#affected.has(candidate)
                    ? this.levelOne.classEvidence(candidate)
                    : undefined)
            // The stable-key rule: a Level 1 class keeps its key, target and properties;
            // its cells come from its CSS in the project.
            fact =
                projectEvidence === undefined
                    ? own
                    : {
                          ...own,
                          ...mergeFacts(
                              keyInputs(
                                  projectEvidence,
                                  this.#added.scope.keyFacts
                              ),
                              this.#added.scope
                          ),
                      }
        }
        if (fact) this.#facts.set(candidate, fact)
        return fact
    }

    rank(candidate: string): bigint | null {
        if (this.#removed.has(candidate)) return null
        const order = this.#ranks.get(candidate)
        if (order !== undefined) return order
        const own = this.levelOne.rank(candidate)
        return own === null ? null : levelOneRank(own)
    }

    /**
     * A class's certification entry at its project rank. A Level 1 class the
     * project neither changes nor affects has Level 1's fact (the stable-key rule), so its
     * Level 1 sketch stands for it and no fact is derived.
     */
    #certificationEntry(candidate: string): CertificationEntry | undefined {
        const rank = this.rank(candidate)
        if (rank === null) return undefined
        if (!this.hasProjectFact(candidate)) {
            const own = this.levelOne.certificationEntry(candidate)
            return own && { ...own, rank }
        }
        const cached = this.#projectEntries.get(candidate)
        if (cached !== undefined) return cached
        const fact = this.fact(candidate)
        if (!fact) return undefined
        const entry: CertificationEntry = {
            candidate,
            key: certificationKey(fact),
            cells: rankUnsafeFlag(fact) === 0 ? propertyCells(fact) : null,
            rank,
        }
        this.#projectEntries.set(candidate, entry)
        return entry
    }

    get certification(): CertificationIndex {
        this.#certification ??= new CertificationIndex(
            this.candidates.flatMap(
                (candidate) => this.#certificationEntry(candidate) ?? []
            )
        )
        return this.#certification
    }

    flags(candidate: string): number {
        const entry = this.#certificationEntry(candidate)
        return entry ? this.certification.flagsOf(entry) : 0
    }

    namespaceRoots(namespace: string): readonly string[] {
        return this.#namespaceRoots.get(namespace) ?? []
    }

    namespaces(root: string): RootNamespaces | undefined {
        return this.#namespaces.get(root)
    }

    /** The facts of a used class outside the catalogue, under the stable-key rule. */
    deriveUsed(evidence: CatalogueClass, resolveBase?: ResolveBase): ClassFact {
        return (
            this.fact(evidence.name) ??
            this.#added.derive(evidence, resolveBase)
        )
    }
}
