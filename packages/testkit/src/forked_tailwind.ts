/** An installed Tailwind with a class hidden in it, in a shape a release could have. */
import fs from 'node:fs'
import path from 'node:path'
import { tempProject } from './edge_project.ts'

/** A branch of the utility `filter`, or of the variant `nth-last`, that takes a value no completion list names. */
export interface Fork {
    /** `utility` when it does not say. */
    readonly of?: 'utility' | 'variant'
    /** Statements before the bundle, such as the declaration of the names. */
    readonly table: string
    /** When it takes a candidate (or variant), with `candidate` and `value` (its named value, or `undefined`). */
    readonly takes: string
}

/** What a fork branches off, and what its branch does. */
const BRANCHES = {
    utility: {
        head: /functional\("filter",(\w+)=>\{/u,
        taken: 'return[{kind:"declaration",property:"filter",value:"blur(3px)",important:false}]',
    },
    variant: {
        head: /functional\("nth-last",\(\w+,(\w+)\)=>\{/u,
        taken: 'return',
    },
} as const

/** A copy of the Tailwind package in `directory` with the fork in the bundle file it branches; the copy's directory. */
export function forkedTailwind(
    directory: string,
    { of = 'utility', table, takes }: Fork
): string {
    const { head, taken } = BRANCHES[of]
    const copy = fs.realpathSync(tempProject({}, 'tx-oracle-fork-'))
    fs.cpSync(directory, copy, { recursive: true })
    let patched = 0
    for (const name of fs.readdirSync(path.join(copy, 'dist'))) {
        if (!name.endsWith('.mjs')) continue
        const file = path.join(copy, 'dist', name)
        const source = fs.readFileSync(file, 'utf8')
        const changed = source.replace(head, (found, candidate: string) => {
            patched++
            return `${found}{const candidate=${candidate},value=candidate.value?.value;if(value!==undefined&&(${takes}))${taken}}`
        })
        if (changed !== source) fs.writeFileSync(file, `${table}\n${changed}`)
    }
    if (patched !== 1)
        throw new Error(`${directory} has ${patched} places of ${head.source}`)
    return copy
}
