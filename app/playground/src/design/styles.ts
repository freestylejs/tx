import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

// Runtime layout values: pane sizes and the artboard width change while the
// user drags or picks a viewport, so they are CSS variables, not classes.
export const editorColumn = tx.css.variable('width', { name: 'pg-editor' })
export const inspectorRow = tx.css.variable('height', { name: 'pg-inspector' })
export const artboardWidth = tx.css.variable('width', { name: 'pg-artboard' })
export const stageBar = tx.css.variable('width', { name: 'pg-stage' })

export const surface = tx.create({
    app: {
        display: 'grid',
        gridTemplateRows: 'grid-rows-[auto_auto_minmax(0,1fr)]',
        height: 'h-dvh',
        overflow: 'overflow-hidden',
        backgroundColor: tokens.color.chrome,
        color: tokens.color.ink,
        fontFamily: tokens.font.sans,
        fontSize: tokens.text.ui,
        fontWeight: tokens.fontWeight.body,
        WebkitFontSmoothing: 'antialiased',
    },
    body: {
        display: 'flex',
        minHeight: 'min-h-0',
    },
    rail: {
        display: 'flex',
        flexDirection: 'flex-col',
        width: 'w-56',
        flexShrink: 'shrink-0',
        borderWidth: 'border-r',
        borderColor: tokens.color.hairline,
        backgroundColor: tokens.color.chrome,
        overflow: 'overflow-y-auto',
    },
    work: {
        display: 'flex',
        flexDirection: 'flex-col',
        flexGrow: 'grow',
        minWidth: 'min-w-0',
    },
    panes: {
        display: 'flex',
        flexGrow: 'grow',
        minHeight: 'min-h-0',
    },
    editorPane: {
        display: 'flex',
        flexDirection: 'flex-col',
        width: editorColumn.ref,
        minWidth: 'min-w-72',
        flexShrink: 'shrink-0',
        backgroundColor: tokens.color.paper,
    },
    previewPane: {
        display: 'flex',
        flexDirection: 'flex-col',
        flexGrow: 'grow',
        minWidth: 'min-w-72',
        backgroundColor: tokens.color.canvas,
    },
    inspector: {
        display: 'flex',
        flexDirection: 'flex-col',
        height: inspectorRow.ref,
        minHeight: 'min-h-24',
        flexShrink: 'shrink-0',
        borderWidth: 'border-t',
        borderColor: tokens.color.hairline,
        backgroundColor: tokens.color.paper,
    },
    splitterX: {
        width: 'w-px',
        flexShrink: 'shrink-0',
        backgroundColor: tokens.color.hairline,
        cursor: 'cursor-col-resize',
        position: 'relative',
        $after: {
            content: "content-['']",
            position: 'absolute',
            inset: ['inset-y-0', '-inset-x-1.5'],
        },
    },
    splitterY: {
        height: 'h-1.5',
        margin: '-mb-1.5',
        flexShrink: 'shrink-0',
        cursor: 'cursor-row-resize',
        position: 'relative',
        zIndex: 'z-10',
    },
    fill: {
        position: 'relative',
        flexGrow: 'grow',
        minHeight: 'min-h-0',
    },
    cover: {
        position: 'absolute',
        inset: 'inset-0',
    },
})

export const bar = tx.create({
    top: {
        display: 'flex',
        alignItems: 'items-center',
        gap: 'gap-2',
        height: 'h-11',
        padding: 'px-3',
        borderWidth: 'border-b',
        borderColor: tokens.color.hairline,
        backgroundColor: tokens.color.chrome,
    },
    pane: {
        display: 'flex',
        alignItems: 'items-center',
        gap: 'gap-1',
        height: 'h-9',
        padding: 'px-2',
        flexShrink: 'shrink-0',
        borderWidth: 'border-b',
        borderColor: tokens.color.hairline,
        backgroundColor: tokens.color.chrome,
    },
    spacer: { flexGrow: 'grow' },
    brand: {
        display: 'flex',
        alignItems: 'items-center',
        gap: 'gap-2',
        padding: 'pr-2',
        fontWeight: tokens.fontWeight.heading,
        fontSize: tokens.text.body,
        letterSpacing: 'tracking-tight',
    },
    mark: {
        display: 'grid',
        placeItems: 'place-items-center',
        width: 'w-6',
        height: 'h-6',
        borderRadius: tokens.radius.control,
        backgroundColor: tokens.color.ink,
        color: tokens.color.paper,
        fontFamily: tokens.font.mono,
        fontSize: tokens.text.caption,
        fontWeight: tokens.fontWeight.heading,
    },
    divider: {
        width: 'w-px',
        height: 'h-5',
        backgroundColor: tokens.color.hairline,
    },
    label: {
        color: tokens.color.inkTertiary,
        fontSize: tokens.text.caption,
        fontWeight: tokens.fontWeight.label,
        textTransform: 'uppercase',
        letterSpacing: 'tracking-wider',
    },
})

const controlStyles = tx.create({
    base: {
        display: 'inline-flex',
        alignItems: 'items-center',
        justifyContent: 'justify-center',
        gap: 'gap-1.5',
        height: 'h-7',
        padding: 'px-2.5',
        borderRadius: tokens.radius.control,
        fontSize: tokens.text.ui,
        fontWeight: tokens.fontWeight.label,
        whiteSpace: 'whitespace-nowrap',
        cursor: 'cursor-pointer',
        userSelect: 'select-none',
        transitionProperty: 'transition-colors',
        outlineStyle: 'outline-none',
        $focusVisible: {
            outlineWidth: 'outline-2',
            outlineStyle: 'outline-solid',
            outlineColor: tokens.color.accent,
            outlineOffset: 'outline-offset-1',
        },
        $disabled: { opacity: 'opacity-50', cursor: 'cursor-not-allowed' },
    },
    plain: {
        backgroundColor: tokens.color.control,
        color: tokens.color.ink,
        boxShadow: tokens.shadow.control,
        $hover: { backgroundColor: tokens.color.controlActive },
    },
    primary: {
        backgroundColor: tokens.color.ink,
        color: tokens.color.paper,
        $hover: { opacity: 'opacity-90' },
    },
    ghost: {
        backgroundColor: 'bg-transparent',
        color: tokens.color.inkSecondary,
        $hover: {
            backgroundColor: tokens.color.control,
            color: tokens.color.ink,
        },
    },
    selected: {
        backgroundColor: tokens.color.controlActive,
        color: tokens.color.ink,
        boxShadow: tokens.shadow.control,
    },
    icon: { padding: 'px-0', width: 'w-7' },
})

export const control = tx.recipe({
    base: controlStyles.base,
    variants: {
        tone: {
            plain: controlStyles.plain,
            primary: controlStyles.primary,
            ghost: controlStyles.ghost,
            selected: controlStyles.selected,
        },
        shape: { text: {}, icon: controlStyles.icon },
    },
    defaultVariants: { tone: 'plain', shape: 'text' },
})

export const field = tx.create({
    select: {
        height: 'h-7',
        padding: ['pl-2', 'pr-7'],
        borderRadius: tokens.radius.control,
        backgroundColor: tokens.color.control,
        color: tokens.color.ink,
        boxShadow: tokens.shadow.control,
        fontSize: tokens.text.ui,
        fontWeight: tokens.fontWeight.label,
        appearance: 'appearance-none',
        backgroundRepeat: 'bg-no-repeat',
        backgroundImage:
            "bg-[url(\"data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2012%2012'%3E%3Cpath%20d='M3%204.5%206%207.5%209%204.5'%20fill='none'%20stroke='%23888'%20stroke-width='1.3'/%3E%3C/svg%3E\")]",
        backgroundPosition: 'bg-[right_8px_center]',
        backgroundSize: 'bg-size-[12px]',
        cursor: 'cursor-pointer',
        outlineStyle: 'outline-none',
        $focusVisible: {
            outlineWidth: 'outline-2',
            outlineStyle: 'outline-solid',
            outlineColor: tokens.color.accent,
        },
    },
    segmented: {
        display: 'inline-flex',
        alignItems: 'items-center',
        gap: 'gap-0.5',
        padding: 'p-0.5',
        borderRadius: tokens.radius.control,
        backgroundColor: tokens.color.chrome,
        borderWidth: 'border',
        borderColor: tokens.color.hairline,
    },
})

const chipStyles = tx.create({
    base: {
        display: 'inline-flex',
        alignItems: 'items-center',
        gap: 'gap-1',
        height: 'h-5',
        padding: 'px-1.5',
        borderRadius: tokens.radius.pill,
        fontFamily: tokens.font.mono,
        fontSize: tokens.text.caption,
        fontWeight: tokens.fontWeight.label,
        whiteSpace: 'whitespace-nowrap',
    },
    neutral: {
        backgroundColor: tokens.color.control,
        color: tokens.color.inkSecondary,
        boxShadow: tokens.shadow.control,
    },
    accent: {
        backgroundColor: tokens.color.accentSoft,
        color: tokens.color.accentInk,
    },
    ok: { backgroundColor: tokens.color.okSoft, color: tokens.color.ok },
    warn: { backgroundColor: tokens.color.warnSoft, color: tokens.color.warn },
    danger: {
        backgroundColor: tokens.color.dangerSoft,
        color: tokens.color.danger,
    },
})

export const chip = tx.recipe({
    base: chipStyles.base,
    variants: {
        tone: {
            neutral: chipStyles.neutral,
            accent: chipStyles.accent,
            ok: chipStyles.ok,
            warn: chipStyles.warn,
            danger: chipStyles.danger,
        },
    },
    defaultVariants: { tone: 'neutral' },
})

const tabStyles = tx.create({
    base: {
        display: 'inline-flex',
        alignItems: 'items-center',
        gap: 'gap-1.5',
        height: 'h-9',
        padding: 'px-3',
        margin: '-mb-px',
        borderWidth: 'border-b-2',
        borderColor: 'border-transparent',
        color: tokens.color.inkTertiary,
        fontSize: tokens.text.ui,
        fontWeight: tokens.fontWeight.label,
        whiteSpace: 'whitespace-nowrap',
        cursor: 'cursor-pointer',
        outlineStyle: 'outline-none',
        $hover: { color: tokens.color.ink },
        $focusVisible: { color: tokens.color.accentInk },
    },
    active: { color: tokens.color.ink, borderColor: tokens.color.ink },
})

export const tab = tx.recipe({
    base: tabStyles.base,
    variants: { state: { idle: {}, active: tabStyles.active } },
    defaultVariants: { state: 'idle' },
})

const rowStyles = tx.create({
    base: {
        display: 'flex',
        alignItems: 'items-center',
        gap: 'gap-2',
        height: 'h-7',
        padding: 'px-3',
        margin: 'mx-1.5',
        borderRadius: tokens.radius.control,
        color: tokens.color.inkSecondary,
        fontSize: tokens.text.ui,
        whiteSpace: 'whitespace-nowrap',
        cursor: 'cursor-pointer',
        textAlign: 'text-left',
        outlineStyle: 'outline-none',
        $hover: {
            backgroundColor: tokens.color.control,
            color: tokens.color.ink,
        },
        $focusVisible: {
            outlineWidth: 'outline-2',
            outlineStyle: 'outline-solid',
            outlineColor: tokens.color.accent,
        },
    },
    active: {
        backgroundColor: tokens.color.controlActive,
        color: tokens.color.ink,
        boxShadow: tokens.shadow.control,
        $hover: { backgroundColor: tokens.color.controlActive },
    },
    generated: { color: tokens.color.inkTertiary, cursor: 'cursor-pointer' },
})

export const row = tx.recipe({
    base: rowStyles.base,
    variants: {
        state: { idle: {}, active: rowStyles.active },
        origin: { source: {}, generated: rowStyles.generated },
    },
    defaultVariants: { state: 'idle', origin: 'source' },
})

export const text = tx.create({
    mono: { fontFamily: tokens.font.mono, fontSize: tokens.text.caption },
    monoBody: { fontFamily: tokens.font.mono, fontSize: tokens.text.ui },
    caption: { fontSize: tokens.text.caption, color: tokens.color.inkTertiary },
    secondary: { color: tokens.color.inkSecondary },
    tertiary: { color: tokens.color.inkTertiary },
    strong: { fontWeight: tokens.fontWeight.heading, color: tokens.color.ink },
    title: {
        fontSize: tokens.text.title,
        fontWeight: tokens.fontWeight.heading,
        color: tokens.color.ink,
    },
    body: { fontSize: tokens.text.body, color: tokens.color.inkSecondary },
    ok: { color: tokens.color.ok },
    warn: { color: tokens.color.warn },
    danger: { color: tokens.color.danger },
    accent: { color: tokens.color.accentInk },
    truncate: {
        overflow: 'overflow-hidden',
        textOverflow: 'text-ellipsis',
        whiteSpace: 'whitespace-nowrap',
    },
    tabular: { fontVariantNumeric: 'tabular-nums' },
})

export const section = tx.create({
    heading: {
        display: 'flex',
        alignItems: 'items-center',
        justifyContent: 'justify-between',
        height: 'h-8',
        padding: 'px-3',
        margin: 'mt-2',
        color: tokens.color.inkTertiary,
        fontSize: tokens.text.caption,
        fontWeight: tokens.fontWeight.label,
        textTransform: 'uppercase',
        letterSpacing: 'tracking-wider',
    },
    list: { display: 'grid', gap: 'gap-px', padding: 'pb-2' },
    scroll: {
        overflow: 'overflow-auto',
        minHeight: 'min-h-0',
        flexGrow: 'grow',
    },
    padded: { padding: 'p-4' },
    stack: { display: 'grid', gap: 'gap-3', alignContent: 'content-start' },
})

/** The open template's summary and the tailwind-x APIs it uses. */
export const strip = tx.create({
    root: {
        display: 'flex',
        flexWrap: 'flex-wrap',
        alignItems: 'items-center',
        gap: ['gap-x-2', 'gap-y-1'],
        padding: ['px-3', 'py-1.5'],
        borderWidth: 'border-b',
        borderColor: tokens.color.hairline,
        backgroundColor: tokens.color.paper,
    },
    title: { fontWeight: tokens.fontWeight.heading, color: tokens.color.ink },
    summary: { color: tokens.color.inkSecondary, margin: 'mr-2' },
    apis: { display: 'contents' },
})
