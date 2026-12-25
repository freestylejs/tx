import type { FileMap } from '../protocol.ts'

/** A computed style the preview must show, checked in Chromium (acceptance A1). */
export interface TemplateProbe {
    readonly selector: string
    readonly property: string
    readonly value: string
}

export interface Template {
    readonly id: string
    readonly title: string
    readonly summary: string
    readonly open: string
    readonly files: FileMap
    /** The tailwind-x APIs the template uses, shown in the template strip; each is backed by `API_EVIDENCE`. */
    readonly apis: readonly string[]
    /** What the preview shows in light mode once the first build commits. */
    readonly probes: readonly TemplateProbe[]
}
