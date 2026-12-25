import type { AstNode } from '../ast.ts'
import type { ParsedModule } from '../parser.ts'
import { unwrap } from './syntax.ts'

/** Syntax preceding an initializer, retaining parentheses that the parser folds away. */
export class InPlaceLiterals {
    readonly #text: string
    readonly #comments: ReadonlyMap<number, number>

    constructor(parsed: Pick<ParsedModule, 'source' | 'comments'>) {
        this.#text = parsed.source.text
        this.#comments = new Map(
            parsed.comments.map((comment) => [comment.end, comment.start])
        )
    }

    /** An unwrapped initializer starts immediately after its property colon or array separator. */
    after(node: AstNode, separators: string): boolean {
        if (unwrap(node) !== node) return false
        let offset = node.start
        while (offset > 0) {
            if (/\s/u.test(this.#text[offset - 1]!)) {
                offset--
                continue
            }
            const comment = this.#comments.get(offset)
            if (comment !== undefined) {
                offset = comment
                continue
            }
            return separators.includes(this.#text[offset - 1]!)
        }
        return false
    }
}
