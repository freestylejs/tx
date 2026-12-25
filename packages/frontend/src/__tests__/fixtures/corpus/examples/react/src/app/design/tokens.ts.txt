import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({
    color: {
        accent: tx.token({ description: 'Primary action background color' }),
        accentHover: tx.token({
            description: 'Primary action hover background',
        }),
        surface: tx.token({ description: 'Application canvas background' }),
        foreground: tx.token({ description: 'Default foreground text color' }),
        border: tx.token({ description: 'Default control border color' }),
        muted: tx.token({
            deprecated: 'Use color.foreground with reduced opacity instead',
        }),
        brand: {
            DEFAULT: tx.token({ description: 'Brand identity color' }),
            subtle: tx.token({ description: 'Soft brand tint for accents' }),
        },
    },
    font: {
        sans: tx.token({ override: 'tailwind-default' }),
        mono: tx.token({ override: 'tailwind-default' }),
        heading: tx.token(),
    },
    text: {
        body: tx.token(),
        heading: tx.token(),
        caption: tx.token(),
    },
    fontWeight: {
        medium: tx.token({ override: 'tailwind-default' }),
        semibold: tx.token({ override: 'tailwind-default' }),
    },
    tracking: {
        tight: tx.token({ override: 'tailwind-default' }),
        heading: tx.token(),
    },
    leading: {
        body: tx.token(),
        heading: tx.token(),
    },
    spacing: {
        controlX: tx.token(),
        controlY: tx.token(),
        compact: tx.token(),
        stack: tx.token(),
        gutter: tx.token(),
    },
    radius: {
        control: tx.token(),
        panel: tx.token(),
        pill: tx.token(),
    },
    shadow: {
        panel: tx.token(),
        modal: tx.token(),
    },
    insetShadow: {
        control: tx.token(),
    },
    textShadow: {
        heading: tx.token(),
    },
    dropShadow: {
        panel: tx.token(),
    },
    blur: {
        panel: tx.token(),
    },
    perspective: {
        modal: tx.token(),
    },
    aspect: {
        card: tx.token(),
    },
    ease: {
        emphasized: tx.token(),
        spring: tx.token(),
    },
    breakpoint: {
        md: tx.token({ override: 'tailwind-default' }),
        lg: tx.token({ override: 'tailwind-default' }),
    },
    container: {
        card: tx.token(),
    },
    animate: {
        spin: tx.token({ override: 'tailwind-default' }),
        fade: tx.token(),
    },
})
