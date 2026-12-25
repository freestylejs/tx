import {
    type ClassSketch,
    SketchCellsSchema,
} from '../knowledge/class_sketch.ts'
import {
    type AstDeclaration,
    AstDeclarationSchema,
    type CandidateRecord,
    CandidateRecordSchema,
    type CatalogueClass,
    type PropertyRegistration,
    PropertyRegistrationSchema,
    type TailwindEvidence,
    tailwindEvidenceFields,
} from '../knowledge/evidence.ts'
import { ThemeSurface } from '../knowledge/theme_surface.ts'
import {
    codecRecord,
    field,
    type Infer,
    type RecordCodec,
    type RecordType,
} from '../records/define_record.ts'
import {
    SharedArrayTable,
    tableValue,
    type ValueKey,
    ValueTable,
} from '../records/value_table.ts'
import {
    type CatalogueSummary,
    catalogueSummaryFields,
    type SummaryClass,
} from './summary.ts'

/**
 * Level 1 as the knowledge store keeps it (architecture §7): the evidence the host rebuilds its knowledge from, the summary
 * that already holds every class's key, and every class's sketch (certification and the affected closure), so a
 * stored hit derives no fact up front. Keyed by the Tailwind package's files; the host reads and writes it by path.
 */
export interface LevelOneRecord {
    readonly evidence: TailwindEvidence
    readonly summary: CatalogueSummary
    readonly sketches: readonly ClassSketch[]
    /** What a Token Contract may name on this Tailwind (`themeSurface`): the theme pass reads it before any load. */
    readonly surface: ThemeSurface
}

/*
 * The store form. What Tailwind's classes repeat is kept once in a table and named by index: declarations, parses and
 * `@property` lists of the catalogue, keys, cells and variable lists of the sketches, and the summary's keys. Rows keep
 * their order and every value; a read rebuilds the same record, with one shared object per table entry.
 */

const StoredEntrySchema = field.tuple(
    field.oneOf('rule', 'at-rule'),
    field.nullable(field.string()),
    /** Declarations by index. */
    field.array(field.integer())
)
type StoredEntry = Infer<typeof StoredEntrySchema>

/** A catalogue class: name, modifiers, order, candidate by index, entries, `@property` list by index, theme reads. */
const StoredClassSchema = field.tuple(
    field.string(),
    field.nullable(field.integer()),
    field.nullable(field.string()),
    field.nullable(field.integer()),
    field.array(StoredEntrySchema),
    field.integer(),
    field.array(field.string()),
    field.array(field.string())
)
type StoredClass = Infer<typeof StoredClassSchema>

const StoredCatalogueSchema = field.object({
    candidates: field.array(CandidateRecordSchema),
    declarations: field.array(AstDeclarationSchema),
    properties: field.array(field.array(PropertyRegistrationSchema)),
    rows: field.array(StoredClassSchema),
})
type StoredCatalogue = Infer<typeof StoredCatalogueSchema>

const StoredSummaryClassesSchema = field.object({
    keys: field.array(field.string()),
    /** A class: name, key by index (`null` without a fact), modifier list, admission signature. */
    rows: field.array(
        field.tuple(
            field.string(),
            field.nullable(field.integer()),
            field.nullable(field.integer()),
            field.nullable(field.integer())
        )
    ),
    /** The classes with a property list: row, then list. */
    properties: field.array(field.tuple(field.integer(), field.integer())),
    /** The rows of the static classes. */
    statics: field.array(field.integer()),
    /** The targets of the classes that style another element, once each. */
    targets: field.array(field.string()),
    /** The classes that style another element: row, then target by index. */
    targeted: field.array(field.tuple(field.integer(), field.integer())),
})
type StoredSummaryClasses = Infer<typeof StoredSummaryClassesSchema>

const StoredSketchesSchema = field.object({
    keys: field.array(field.string()),
    cells: field.array(SketchCellsSchema),
    variables: field.array(field.array(field.string())),
    /** A sketch: candidate, then its key, cells and variables by index. Cells index -1 is an unproved scope. */
    rows: field.array(
        field.tuple(
            field.string(),
            field.integer(),
            field.integer(),
            field.integer()
        )
    ),
})
type StoredSketches = Infer<typeof StoredSketchesSchema>

const LevelOneWireSchema = field.object({
    evidence: field.object({
        ...tailwindEvidenceFields,
        catalogue: StoredCatalogueSchema,
    }),
    summary: field.object({
        ...catalogueSummaryFields,
        classes: StoredSummaryClassesSchema,
    }),
    sketches: StoredSketchesSchema,
    surface: ThemeSurface.schema,
})
type LevelOneWire = Infer<typeof LevelOneWireSchema>

const AT = '$.value'

/*
 * Each table's key (`ValueTable`): every field at a fixed place and each list's length before its items, so equal keys
 * are equal values. The parts with few distinct values go first, so the trie makes few nodes.
 */

/** A key: itself. */
const textKey = (text: string, key: ValueKey): void => key.part(text)

/** A parse: its kind and flags, then its modifier and root. */
function candidateKey(candidate: CandidateRecord, key: ValueKey): void {
    key.part(candidate.kind)
    key.part(candidate.hasValue)
    key.part(candidate.important)
    key.part(candidate.negative)
    key.part(candidate.modifier)
    key.part(candidate.root)
}

/** A declaration: its flag and path, then its property and value. */
function declarationKey(declaration: AstDeclaration, key: ValueKey): void {
    const path = declaration.path
    key.part(declaration.important)
    key.part(path.length)
    for (let index = 0; index < path.length; index += 1) key.part(path[index]!)
    key.part(declaration.property)
    key.part(declaration.value)
}

/** An `@property` list: each registration's syntax, inherits, initial value and name. */
function registrationsKey(
    registrations: readonly PropertyRegistration[],
    key: ValueKey
): void {
    key.part(registrations.length)
    for (let index = 0; index < registrations.length; index += 1) {
        const registration = registrations[index]!
        key.part(registration.syntax)
        key.part(registration.inherits)
        key.part(registration.initialValue)
        key.part(registration.name)
    }
}

/** A sketch's cells: each cell's mask and base. */
function cellsKey(
    cells: NonNullable<ClassSketch['cells']>,
    key: ValueKey
): void {
    key.part(cells.length)
    for (let index = 0; index < cells.length; index += 1) {
        const cell = cells[index]!
        key.part(cell[1])
        key.part(cell[0])
    }
}

/** A list of texts. */
function textsKey(texts: readonly string[], key: ValueKey): void {
    key.part(texts.length)
    for (let index = 0; index < texts.length; index += 1)
        key.part(texts[index]!)
}

/** The catalogue: candidates, declarations and `@property` lists by index. */
class CatalogueForm implements RecordCodec<
    readonly CatalogueClass[],
    StoredCatalogue
> {
    toWire(classes: readonly CatalogueClass[]): StoredCatalogue {
        const candidates = new ValueTable(candidateKey)
        const declarations = new ValueTable(declarationKey)
        const properties = new ValueTable(registrationsKey)
        const rows = classes.map((item): StoredClass => [
            item.name,
            item.modifiers,
            item.order,
            item.candidate === null ? null : candidates.indexOf(item.candidate),
            item.entries.map((entry): StoredEntry => [
                entry.top,
                entry.topSelector,
                entry.declarations.map((declaration) =>
                    declarations.indexOf(declaration)
                ),
            ]),
            properties.indexOf(item.properties),
            item.themeKeys,
            item.themeNamespaces,
        ])
        return {
            candidates: candidates.values,
            declarations: declarations.values,
            properties: properties.values,
            rows,
        }
    }

    fromWire(stored: StoredCatalogue): CatalogueClass[] {
        const at = `${AT}.evidence.catalogue`
        return stored.rows.map(
            ([
                name,
                modifiers,
                order,
                candidate,
                entries,
                properties,
                themeKeys,
                themeNamespaces,
            ]): CatalogueClass => ({
                name,
                modifiers,
                order,
                candidate:
                    candidate === null
                        ? null
                        : tableValue(
                              stored.candidates,
                              candidate,
                              `${at}.candidates`
                          ),
                entries: entries.map(([top, topSelector, declarations]) => ({
                    top,
                    topSelector,
                    declarations: declarations.map((index) =>
                        tableValue(
                            stored.declarations,
                            index,
                            `${at}.declarations`
                        )
                    ),
                })),
                properties: tableValue(
                    stored.properties,
                    properties,
                    `${at}.properties`
                ),
                themeKeys,
                themeNamespaces,
            })
        )
    }
}

/** The summary's classes: keys by index. */
class SummaryClassesForm implements RecordCodec<
    readonly SummaryClass[],
    StoredSummaryClasses
> {
    toWire(classes: readonly SummaryClass[]): StoredSummaryClasses {
        const keys = new ValueTable(textKey)
        const properties: StoredSummaryClasses['properties'][number][] = []
        const statics: number[] = []
        const targets = new ValueTable(textKey)
        const targeted: StoredSummaryClasses['targeted'][number][] = []
        const rows = classes.map(
            (entry, row): StoredSummaryClasses['rows'][number] => {
                if (entry.properties !== undefined)
                    properties.push([row, entry.properties])
                if (entry.static === true) statics.push(row)
                if (entry.target !== undefined)
                    targeted.push([row, targets.indexOf(entry.target)])
                return [
                    entry.name,
                    entry.key === null ? null : keys.indexOf(entry.key),
                    entry.modifiers,
                    entry.admission ?? null,
                ]
            }
        )
        // Keys in the wire schema's order: the host writes this value without a second validation.
        return {
            keys: keys.values,
            rows,
            properties,
            statics,
            targets: targets.values,
            targeted,
        }
    }

    fromWire(stored: StoredSummaryClasses): SummaryClass[] {
        const at = `${AT}.summary.classes.keys`
        const properties = new Map(stored.properties)
        const statics = new Set(stored.statics)
        const targeted = new Map(stored.targeted)
        const targetsAt = `${AT}.summary.classes.targets`
        return stored.rows.map(
            ([name, key, modifiers, admission], row): SummaryClass => {
                const list = properties.get(row)
                const target = targeted.get(row)
                return {
                    name,
                    key: key === null ? null : tableValue(stored.keys, key, at),
                    modifiers,
                    ...(admission === null ? {} : { admission }),
                    ...(list === undefined ? {} : { properties: list }),
                    ...(statics.has(row) ? { static: true as const } : {}),
                    ...(target === undefined
                        ? {}
                        : {
                              target: tableValue(
                                  stored.targets,
                                  target,
                                  targetsAt
                              ),
                          }),
                }
            }
        )
    }
}

/** The sketches: keys, cells and variable lists by index. */
class SketchesForm implements RecordCodec<
    readonly ClassSketch[],
    StoredSketches
> {
    toWire(sketches: readonly ClassSketch[]): StoredSketches {
        const keys = new ValueTable(textKey)
        const cells = new SharedArrayTable(cellsKey)
        const variables = new SharedArrayTable(textsKey)
        const rows = sketches.map((sketch): StoredSketches['rows'][number] => [
            sketch.candidate,
            keys.indexOf(sketch.key),
            sketch.cells === null ? -1 : cells.indexOf(sketch.cells),
            variables.indexOf(sketch.variables),
        ])
        return {
            keys: keys.values,
            cells: cells.values,
            variables: variables.values,
            rows,
        }
    }

    fromWire(stored: StoredSketches): ClassSketch[] {
        const at = `${AT}.sketches`
        return stored.rows.map(([candidate, key, cells, variables]) => ({
            candidate,
            key: tableValue(stored.keys, key, `${at}.keys`),
            cells:
                cells === -1
                    ? null
                    : tableValue(stored.cells, cells, `${at}.cells`),
            variables: tableValue(
                stored.variables,
                variables,
                `${at}.variables`
            ),
        }))
    }
}

/** Level 1's store form, part by part. */
class LevelOneForm implements RecordCodec<LevelOneRecord, LevelOneWire> {
    readonly #catalogue = new CatalogueForm()
    readonly #summary = new SummaryClassesForm()
    readonly #sketches = new SketchesForm()

    toWire(value: LevelOneRecord): LevelOneWire {
        return {
            evidence: {
                ...value.evidence,
                catalogue: this.#catalogue.toWire(value.evidence.catalogue),
            },
            summary: {
                ...value.summary,
                classes: this.#summary.toWire(value.summary.classes),
            },
            sketches: this.#sketches.toWire(value.sketches),
            surface: value.surface,
        }
    }

    fromWire(wire: LevelOneWire): LevelOneRecord {
        return {
            evidence: {
                ...wire.evidence,
                catalogue: this.#catalogue.fromWire(wire.evidence.catalogue),
            },
            summary: {
                ...wire.summary,
                classes: this.#summary.fromWire(wire.summary.classes),
            },
            sketches: this.#sketches.fromWire(wire.sketches),
            // A verified store read bypasses the schema; restore fast properties once for subsequent host replies.
            surface: {
                ...wire.surface,
                defaultValues: Object.fromEntries(
                    Object.entries(wire.surface.defaultValues)
                ),
            },
        }
    }
}

export const LevelOneRecord: RecordType<LevelOneRecord> = codecRecord(
    'tx-level-one',
    LevelOneWireSchema,
    new LevelOneForm()
)
