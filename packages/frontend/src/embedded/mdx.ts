/**
 * MDX documents: the ESM prelude (the leading `import` / `export` / declaration lines) is module code; every `{…}`
 * expression outside code (fenced blocks, inline code spans) is a place TX may not appear in.
 */
import { MarkdownFences } from './markdown_fences.ts'
import { esmBlockEnd } from './mdx_esm.ts'
import type { EmbeddedFormat, EmbeddedRegions, ScriptRegion } from './format.ts'
import {
    braceExpressions,
    escapedAt,
    type TextRegion,
} from './markup_scanner.ts'

const ESM_START =
    /^(?:import\b|export\b|const\b|let\b|var\b|type\b|interface\b|enum\b)/u
const ESM_LINE =
    /^(?:import\b|export\b|const\b|let\b|var\b|type\b|interface\b|enum\b|\/\/|\/\*|\*|$)/u

export const MDX: EmbeddedFormat = {
    extension: '.mdx',
    scriptName: 'ESM block',
    regions(text: string): EmbeddedRegions {
        const fences = new MarkdownFences(text)
        const markdownLiteral = markdownLiteralAt(text, fences)
        let prelude: ScriptRegion | null = null
        const guards = braceExpressions(text, [], {
            jsx: true,
            literalAt: (at, insideElement) => {
                const literal = markdownLiteral(at)
                if (literal) return literal
                if (
                    prelude ||
                    insideElement ||
                    fences.insideContainer ||
                    (at > 0 && text[at - 1] !== '\n')
                )
                    return null
                const newline = text.indexOf('\n', at)
                const line = text
                    .slice(at, newline < 0 ? text.length : newline)
                    .trim()
                if (!ESM_START.test(line)) return null
                prelude = {
                    start: at,
                    end: esmBlockEnd(text, at, (nextLine) =>
                        ESM_LINE.test(nextLine)
                    ),
                    language: 'tsx',
                    label: 'esm-prelude',
                    moduleLevel: true,
                }
                return prelude
            },
        })
        return {
            scripts: prelude ? [prelude] : [],
            guards,
            issues: [],
        }
    },
    // The prelude ends after a blank line; the import keeps a blank line before the Markdown.
    importSite: (text, region, statement) => ({
        offset: region.end,
        text: `${text[region.end - 1] === '\n' ? '' : '\n'}${statement}\n\n`,
    }),
}

/**
 * Markdown literals are recognized only when reached by the markup cursor.
 * Fences or backticks inside a JSX expression/comment cannot start a code span.
 * Index exact delimiter runs once, so unclosed inline spans do not cause rescans.
 */
function markdownLiteralAt(
    text: string,
    blocks: MarkdownFences
): (at: number) => TextRegion | null {
    const ticks = [...text.matchAll(/\x60+/gu)]
    const next = new Map<number, number>()
    const inlineEnds = new Map<number, number>()
    for (let i = ticks.length - 1; i >= 0; i--) {
        const run = ticks[i]
        if (!run) continue
        const close = next.get(run[0].length)
        if (close !== undefined) inlineEnds.set(run.index, close)
        next.set(run[0].length, run.index + run[0].length)
    }
    // A potential block fence cannot close an inline span that starts before it.
    const fences = [
        ...text.matchAll(
            /^[ \t]*(?:>[ \t]*|(?:[-+*]|\d{1,9}[.)])[ \t]+)*(?:\x60{3,}|~{3,})/gmu
        ),
    ].map((match) => match.index)
    let fenceIndex = 0
    return (at) => {
        let fenceStart = fences[fenceIndex]
        while (fenceStart !== undefined && fenceStart < at)
            fenceStart = fences[++fenceIndex]
        if (at === 0 || text[at - 1] === '\n') {
            const block = blocks.at(at)
            if (block) return block
        }
        const end = inlineEnds.get(at)
        const fence = fences[fenceIndex]
        if (
            end !== undefined &&
            (fence === undefined || end <= fence) &&
            !escapedAt(text, at)
        )
            return { start: at, end }
        return null
    }
}
