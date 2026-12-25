import { type PointerEvent, type RefObject, useRef, useState } from 'react'
import { Reader } from '../../shared/reader.ts'

interface Layout {
    /** The editor's share of the pane row. */
    readonly editor: number
    /** The inspector's height in pixels. */
    readonly inspector: number
}

const KEY = 'tx-playground-layout'

const DEFAULT_LAYOUT: Layout = { editor: 0.42, inspector: 300 }

interface StoredLayout {
    readonly layout: Layout
    /** Why the stored value was not used: a value that is not a layout is reported, never defaulted silently. */
    readonly problem: string | null
}

/** The stored layout; nothing stored (or no storage) is the default. */
function readLayout(): StoredLayout {
    let stored: string | null = null
    try {
        stored = localStorage.getItem(KEY)
    } catch {
        // Storage can be unavailable: the layout is a convenience.
        return { layout: DEFAULT_LAYOUT, problem: null }
    }
    if (stored === null) return { layout: DEFAULT_LAYOUT, problem: null }
    try {
        const reader = Reader.json(stored, KEY)
        return {
            layout: {
                editor: reader.number('editor'),
                inspector: reader.number('inspector'),
            },
            problem: null,
        }
    } catch (error) {
        return {
            layout: DEFAULT_LAYOUT,
            problem: error instanceof Error ? error.message : String(error),
        }
    }
}

/** The pane sizes and the two drags that change them; the layout persists as a convenience. */
export function useLayout(): {
    readonly layout: Layout
    /** Why the stored layout was ignored, if it was. */
    readonly problem: string | null
    readonly panes: RefObject<HTMLDivElement | null>
    readonly work: RefObject<HTMLDivElement | null>
    readonly dragX: (event: PointerEvent) => void
    readonly dragY: (event: PointerEvent) => void
} {
    const [initial] = useState(readLayout)
    const [layout, setLayout] = useState(initial.layout)
    const panes = useRef<HTMLDivElement>(null)
    const work = useRef<HTMLDivElement>(null)

    const save = (next: Layout) => {
        try {
            localStorage.setItem(KEY, JSON.stringify(next))
        } catch {
            // Layout persistence is a convenience.
        }
    }

    const drag = (
        event: PointerEvent,
        move: (pointer: globalThis.PointerEvent) => Partial<Layout>
    ) => {
        const onMove = (pointer: globalThis.PointerEvent) =>
            setLayout((current) => ({ ...current, ...move(pointer) }))
        const onUp = () => {
            removeEventListener('pointermove', onMove)
            removeEventListener('pointerup', onUp)
            setLayout((current) => {
                save(current)
                return current
            })
        }
        addEventListener('pointermove', onMove)
        addEventListener('pointerup', onUp)
        event.preventDefault()
    }

    return {
        layout,
        problem: initial.problem,
        panes,
        work,
        dragX: (event) => {
            const node = panes.current
            if (!node) return
            const box = node.getBoundingClientRect()
            drag(event, (pointer) => ({
                editor: Math.min(
                    0.75,
                    Math.max(0.2, (pointer.clientX - box.left) / box.width)
                ),
            }))
        },
        dragY: (event) => {
            const node = work.current
            if (!node) return
            const box = node.getBoundingClientRect()
            drag(event, (pointer) => ({
                inspector: Math.min(
                    box.height - 160,
                    Math.max(96, box.bottom - pointer.clientY)
                ),
            }))
        },
    }
}
