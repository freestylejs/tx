import type { ReactNode } from 'react'
import { tx } from '@tailwind-x/core'
import { appTokens as a } from '../design/tokens.js'

export type Page = 'overview' | 'invoices' | 'settings'

const PAGES: readonly { readonly id: Page; readonly label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'invoices', label: 'Invoices' },
    { id: 'settings', label: 'Settings' },
]

const styles = tx.create({
    frame: {
        display: 'grid',
        minHeight: 'min-h-screen',
        backgroundColor: 'bg-canvas',
        color: 'text-ink',
        fontFamily: 'font-sans',
        $md: { gridTemplateColumns: 'grid-cols-[var(--spacing-rail)_1fr]' },
    },
    rail: {
        display: 'hidden',
        flexDirection: 'flex-col',
        gap: 'gap-6',
        padding: ['px-4', 'py-5'],
        backgroundColor: a.color.sidebar,
        color: a.color.sidebarInk,
        $md: { display: 'flex' },
    },
    logo: {
        display: 'flex',
        alignItems: 'items-center',
        gap: 'gap-2',
        padding: 'px-2',
        fontWeight: 'font-semibold',
        color: 'text-white',
    },
    mark: {
        display: 'block',
        width: 'w-6',
        height: 'h-6',
        borderRadius: 'rounded-md',
        backgroundColor: 'bg-brand',
    },
    nav: { display: 'grid', gap: 'gap-1' },
    main: { display: 'flex', flexDirection: 'flex-col', minWidth: 'min-w-0' },
    header: {
        position: 'sticky',
        inset: 'top-0',
        zIndex: 'z-10',
        display: 'flex',
        flexWrap: 'flex-wrap',
        alignItems: 'items-center',
        gap: 'gap-3',
        padding: ['px-page', 'py-3'],
        backgroundColor: 'bg-canvas/85',
        backdropFilter: 'backdrop-blur-sm',
        borderWidth: 'border-b',
        borderColor: 'border-line',
    },
    title: {
        fontSize: 'text-lg',
        fontWeight: 'font-semibold',
        margin: 'mr-auto',
    },
    content: { display: 'grid', gap: 'gap-6', padding: 'p-page' },
})

const navItemStyles = tx.create({
    base: {
        display: 'flex',
        alignItems: 'items-center',
        gap: 'gap-3',
        padding: ['px-3', 'py-2'],
        borderRadius: 'rounded-control',
        fontSize: 'text-sm',
        textAlign: 'text-left',
        cursor: 'cursor-pointer',
        transitionProperty: 'transition-colors',
        $hover: { backgroundColor: 'bg-white/5', color: 'text-white' },
    },
    active: {
        backgroundColor: 'bg-white/10',
        color: 'text-white',
        fontWeight: 'font-medium',
        $hover: { backgroundColor: 'bg-white/10' },
    },
    dot: {
        display: 'block',
        width: 'w-1.5',
        height: 'h-1.5',
        borderRadius: 'rounded-full',
        backgroundColor: 'bg-current',
        opacity: 'opacity-40',
    },
    activeDot: { backgroundColor: 'bg-brand', opacity: 'opacity-100' },
})

const navItem = tx.slotRecipe({
    slots: ['item', 'dot'],
    base: { item: navItemStyles.base, dot: navItemStyles.dot },
    variants: {
        active: {
            true: { item: navItemStyles.active, dot: navItemStyles.activeDot },
            false: {},
        },
    },
    defaultVariants: { active: false },
})

export type ShellProps = {
    readonly page: Page
    readonly onNavigate: (page: Page) => void
    readonly toolbar: ReactNode
    readonly children: ReactNode
}

export function Shell({ page, onNavigate, toolbar, children }: ShellProps) {
    const current = PAGES.find((entry) => entry.id === page)!
    return (
        <div {...tx.props(styles.frame)}>
            <aside {...tx.props(styles.rail)}>
                <div {...tx.props(styles.logo)}>
                    <span {...tx.props(styles.mark)} aria-hidden="true" />
                    Northwind
                </div>
                <nav aria-label="Main" {...tx.props(styles.nav)}>
                    {PAGES.map((entry) => {
                        const slots = navItem({ active: entry.id === page })
                        return (
                            <button
                                key={entry.id}
                                type="button"
                                aria-current={
                                    entry.id === page ? 'page' : undefined
                                }
                                onClick={() => onNavigate(entry.id)}
                                {...tx.props(slots.item)}
                            >
                                <span
                                    {...tx.props(slots.dot)}
                                    aria-hidden="true"
                                />
                                {entry.label}
                            </button>
                        )
                    })}
                </nav>
            </aside>
            <div {...tx.props(styles.main)}>
                <header {...tx.props(styles.header)}>
                    <h1 {...tx.props(styles.title)}>{current.label}</h1>
                    {toolbar}
                </header>
                <main {...tx.props(styles.content)}>{children}</main>
            </div>
        </div>
    )
}
