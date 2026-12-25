import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

/** The full-page gates (launch link, shared project) and the notice bars. */
export const notice = tx.create({
    bar: {
        display: 'flex',
        alignItems: 'items-center',
        gap: 'gap-2',
        height: 'h-9',
        padding: 'px-3',
        borderWidth: 'border-b',
        borderColor: tokens.color.hairline,
        backgroundColor: tokens.color.warnSoft,
        color: tokens.color.warn,
        fontSize: tokens.text.ui,
    },
    gate: {
        display: 'grid',
        placeContent: 'place-content-center',
        gap: 'gap-4',
        height: 'h-dvh',
        padding: 'p-8',
        backgroundColor: tokens.color.paper,
        color: tokens.color.ink,
        fontFamily: tokens.font.sans,
        fontSize: tokens.text.body,
    },
    card: {
        display: 'grid',
        gap: 'gap-3',
        width: 'w-[min(34rem,90vw)]',
        padding: 'p-6',
        borderRadius: tokens.radius.panel,
        backgroundColor: tokens.color.controlActive,
        boxShadow: tokens.shadow.popover,
    },
    input: {
        height: 'h-8',
        padding: 'px-2.5',
        borderRadius: tokens.radius.control,
        backgroundColor: tokens.color.control,
        boxShadow: tokens.shadow.control,
        color: tokens.color.ink,
        fontFamily: tokens.font.mono,
        fontSize: tokens.text.ui,
    },
    code: {
        padding: ['px-1.5', 'py-0.5'],
        borderRadius: tokens.radius.control,
        backgroundColor: tokens.color.chrome,
        fontFamily: tokens.font.mono,
        fontSize: tokens.text.ui,
    },
})
