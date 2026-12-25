import { tx } from '@tailwind-x/core'

// A customer's avatar color comes from data, so it is a runtime value.
const hue = tx.css.variable('backgroundColor', { name: 'avatar-color' })

const styles = tx.create({
    avatar: {
        display: 'inline-grid',
        placeItems: 'place-items-center',
        flexShrink: 'shrink-0',
        width: 'w-8',
        height: 'h-8',
        borderRadius: 'rounded-full',
        backgroundColor: hue.ref,
        color: 'text-white',
        fontSize: 'text-xs',
        fontWeight: 'font-semibold',
    },
    small: { width: 'w-6', height: 'h-6', fontSize: 'text-[10px]' },
})

export type AvatarProps = {
    readonly name: string
    readonly small?: boolean
}

/** Initials on a color derived from the name, stable across renders. */
export function Avatar({ name, small = false }: AvatarProps) {
    let hash = 0
    for (const character of name)
        hash = (hash * 31 + character.charCodeAt(0)) % 360
    const initials = name
        .split(/\s+/u)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('')
    return (
        <span
            aria-hidden="true"
            {...tx.props(
                styles.avatar,
                small && styles.small,
                hue.set(`oklch(0.58 0.13 ${hash})`)
            )}
        >
            {initials}
        </span>
    )
}
