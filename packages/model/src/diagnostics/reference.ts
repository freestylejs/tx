import { compareUtf8 } from '../text/utf8.ts'
import { TX_DIAGNOSTIC_CATALOG } from './catalog.ts'
import type { TxDiagnosticCatalogEntry } from './entry.ts'

interface DiagnosticRangeGroup {
    readonly prefix: string
    readonly heading: string
}

const DIAGNOSTIC_RANGE_GROUPS: readonly DiagnosticRangeGroup[] = [
    {
        prefix: 'TX0',
        heading: 'TX0xxx — Configuration, files, and build state',
    },
    {
        prefix: 'TX10',
        heading: 'TX10xx — Static authoring rules',
    },
    {
        prefix: 'TX11',
        heading: 'TX11xx — Variants and conditions',
    },
    {
        prefix: 'TX12',
        heading: 'TX12xx — Utilities, authoring keys, tokens, and themes',
    },
    {
        prefix: 'TX13',
        heading: 'TX13xx — Style Contracts and dynamic variables',
    },
    {
        prefix: 'TX14',
        heading: 'TX14xx — Tailwind and scanner installation',
    },
    {
        prefix: 'TX15',
        heading: 'TX15xx — Source ownership and syntax',
    },
    {
        prefix: 'TX16',
        heading: 'TX16xx — Linked and precompiled packages',
    },
    {
        prefix: 'TX17',
        heading: 'TX17xx — Entry identity, linking, and publication',
    },
    {
        prefix: 'TX18',
        heading: 'TX18xx — Transforms, runtime entry facades, and build hosts',
    },
    {
        prefix: 'TX19',
        heading: 'TX19xx — Package publishing and CSS sharding',
    },
]

function renderEntry(entry: TxDiagnosticCatalogEntry): string {
    const lines: string[] = [
        `### ${entry.code}: ${entry.title}`,
        '',
        entry.summary,
    ]

    if (entry.reserved) {
        lines.push('', `> **Reserved:** ${entry.reserved}.`)
    }

    if (entry.causes.length > 0) {
        lines.push('', '**Common causes:**', '')
        for (const cause of entry.causes) {
            lines.push(`- ${cause}`)
        }
    }

    lines.push('', `**How to fix:** ${entry.fix}`)

    if (entry.example) {
        lines.push(
            '',
            '**Example:**',
            '',
            '```ts',
            '// Wrong',
            entry.example.wrong,
            '',
            '// Right',
            entry.example.right,
            '```'
        )
    }

    if (entry.guide) {
        const relativeGuide = `../${entry.guide.replace(/^docs\//u, '')}`
        lines.push('', `**Guide:** [\`${entry.guide}\`](${relativeGuide})`)
    }

    return lines.join('\n')
}

/** The diagnostics reference page (`docs/reference/diagnostics.md`), rendered from the catalogue. */
export function renderDiagnosticsReference(): string {
    const entries = Object.values(TX_DIAGNOSTIC_CATALOG).sort((a, b) =>
        compareUtf8(a.code, b.code)
    )

    const sections: string[] = [
        '# Diagnostics reference',
        '',
        'Every Tailwind-X error and warning carries a stable `TXnnnn` code. Run `tx explain <code>` to print an entry from this catalog in the terminal, or pass `--format json` to read it as structured data. This page is generated from `packages/model/src/diagnostics` by `pnpm docs:diagnostics`.',
    ]

    for (const group of DIAGNOSTIC_RANGE_GROUPS) {
        const matching = entries.filter((entry) =>
            entry.code.startsWith(group.prefix)
        )
        if (matching.length === 0) continue

        sections.push('', `## ${group.heading}`)
        for (const entry of matching) {
            sections.push('', renderEntry(entry))
        }
    }

    return `${sections.join('\n')}\n`
}
