/**
 * Level 2 evidence of a project state (architecture §4.3), inside the user-code host: the project's outline, the classes
 * `LevelTwoPredictor` says it can change compiled in the project's state, and their ranks inserted into Level 1's
 * order. Nothing else of the project's catalogue is compiled.
 */
import {
    type CatalogueClass,
    insertIntoOrder,
    type LevelTwoEvidence,
    LevelTwoPredictor,
    type Prediction,
    type RankedClass,
    type RootValueRecord,
    sortedUniqueUtf8,
    type TailwindEvidence,
    type TailwindPackageRecord,
} from '@tailwind-x/model'
import type { TwDesignSystem } from '../child/design_system.ts'
import { CatalogueCompiler, emitsCss } from './catalogue.ts'
import { ClassOrder } from './class_order.ts'
import { ClassUniverse } from './class_universe.ts'
import { outlineOf } from './outline.ts'

export interface LevelTwoExtraction {
    readonly evidence: LevelTwoEvidence
    readonly prediction: Prediction
}

export class LevelTwoExtractor {
    readonly #predictor: LevelTwoPredictor
    readonly #rootValues: readonly RootValueRecord[]
    /** Level 1's classes. */
    readonly #classes: ReadonlySet<string>
    /** Level 1's ranked classes in Level 1 order. */
    readonly #ranked: readonly RankedClass[]

    constructor(levelOne: TailwindEvidence) {
        this.#predictor = new LevelTwoPredictor(levelOne)
        this.#rootValues = levelOne.rootValues
        this.#classes = new Set(levelOne.catalogue.map(({ name }) => name))
        const ranked: RankedClass[] = []
        for (const entry of levelOne.catalogue)
            if (entry.order !== null)
                ranked.push({ name: entry.name, rank: BigInt(entry.order) })
        ranked.sort((left, right) =>
            left.rank < right.rank ? -1 : left.rank > right.rank ? 1 : 0
        )
        this.#ranked = ranked
    }

    extract(
        ds: TwDesignSystem,
        tailwind: TailwindPackageRecord
    ): LevelTwoExtraction {
        const classList = new ClassUniverse(ds, this.#rootValues).proposals()
        const outline = outlineOf(ds, tailwind, classList)
        const prediction = this.#predictor.predict(outline)
        const compiler = new CatalogueCompiler(ds, { classList })
        const compiled = compiler.compile(prediction.compile)
        const classes = compiled.filter(emitsCss)
        const order = new ClassOrder(ds)
        const leaving = new Set([...prediction.compile, ...prediction.removed])
        const ranks = insertIntoOrder(
            this.#ranked.filter((entry) => !leaving.has(entry.name)),
            order.sort(classes.map((entry) => entry.name)),
            (left, right) => order.compare(left, right)
        )
        const rankOf = (name: string): string | null =>
            ranks.get(name)?.toString() ?? null
        return {
            prediction,
            evidence: {
                classes: classes.map((entry) => ({
                    ...entry,
                    order: rankOf(entry.name),
                })),
                modifierLists: compiler.modifierLists,
                removed: this.#removed(prediction, compiled),
                namespaces: outline.namespaces,
                theme: outline.theme,
            },
        }
    }

    /** The Level 1 classes the project lacks: not proposed, or proposed and printing nothing in its state. */
    #removed(
        prediction: Prediction,
        compiled: readonly CatalogueClass[]
    ): string[] {
        return sortedUniqueUtf8([
            ...prediction.removed,
            ...compiled
                .filter(
                    (entry) => this.#classes.has(entry.name) && !emitsCss(entry)
                )
                .map((entry) => entry.name),
        ])
    }
}
