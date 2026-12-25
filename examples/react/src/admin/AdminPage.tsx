import type { HTMLAttributes } from 'react'
import type { ThemeMode } from '../scenarios/catalog.js'
import { adminTheme } from './theme.js'

type DataAttributes = {
    readonly [name: `data-${string}`]: string | number | boolean | undefined
}

export function AdminPage({
    mode = 'system',
    sectionProps,
}: {
    readonly mode?: ThemeMode
    readonly sectionProps?: HTMLAttributes<HTMLElement> & DataAttributes
} = {}) {
    return (
        <main
            {...adminTheme.attrs(mode)}
            className="grid min-h-screen place-items-center bg-surface text-foreground"
        >
            <section
                {...sectionProps}
                className={[
                    'admin-only-sentinel w-full max-w-md rounded-lg border border-border bg-surface p-8 text-center shadow-panel',
                    sectionProps?.className,
                ]
                    .filter(Boolean)
                    .join(' ')}
            >
                <h1 className="font-semibold text-2xl text-accent">Admin</h1>
                <p className="mt-2 text-sm">
                    Independent admin entry with its own theme.
                </p>
            </section>
        </main>
    )
}
