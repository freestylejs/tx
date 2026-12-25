/**
 * Markdown as the docs tests read it (f): heading anchors as GitHub renders them, the relative links of a page
 * outside its code fences, and the fenced code blocks with their info strings.
 */

/** A fenced block: its language, its info string after the language, its text and the line it starts on. */
export interface FencedBlock {
    readonly lang: string
    readonly info: string
    readonly text: string
    readonly line: number
}

const FENCE = /^```(\S*)([^\n]*)\n([\s\S]*?)^```[ \t]*$/gmu

/** Every fenced code block of `markdown`, in order. */
export function fencedBlocks(markdown: string): FencedBlock[] {
    return [...markdown.matchAll(FENCE)].map((match) => ({
        lang: match[1]!,
        info: match[2]!.trim(),
        text: match[3]!,
        line: markdown.slice(0, match.index).split('\n').length,
    }))
}

/** `markdown` with every fenced block blanked, so links and headings inside code are not read. */
function withoutFences(markdown: string): string {
    return markdown.replace(FENCE, (block) => block.replace(/[^\n]/gu, ' '))
}

/** One heading's anchor as GitHub renders it: lowercased, punctuation removed, spaces as hyphens. */
export function headingSlug(heading: string): string {
    return heading
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/ /gu, '-')
}

/** Every heading anchor of `markdown`; a repeated heading gets `-1`, `-2`, … as on GitHub. */
export function headingAnchors(markdown: string): Set<string> {
    const anchors = new Set<string>()
    const seen = new Map<string, number>()
    for (const match of withoutFences(markdown).matchAll(
        /^#{1,6}\s+(.+?)\s*#*\s*$/gmu
    )) {
        const slug = headingSlug(match[1]!)
        const count = seen.get(slug) ?? 0
        seen.set(slug, count + 1)
        anchors.add(count === 0 ? slug : `${slug}-${count}`)
    }
    return anchors
}

/** A relative link of a page: its target path (possibly empty: the page itself), its anchor, and its line. */
export interface MarkdownLink {
    readonly target: string
    readonly anchor: string | null
    readonly line: number
}

/** Every relative link of `markdown` outside code fences; `http(s):`, `mailto:` and other schemes are left out. */
export function relativeLinks(markdown: string): MarkdownLink[] {
    const text = withoutFences(markdown)
    const links: MarkdownLink[] = []
    for (const match of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu)) {
        const href = match[1]!
        if (/^[a-z][a-z0-9+.-]*:/iu.test(href)) continue
        const hash = href.indexOf('#')
        links.push({
            target: hash === -1 ? href : href.slice(0, hash),
            anchor: hash === -1 ? null : href.slice(hash + 1),
            line: text.slice(0, match.index).split('\n').length,
        })
    }
    return links
}
