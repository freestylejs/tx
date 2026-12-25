import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

export const appTheme = tx.createTheme(
    tokens,
    (t) => ({
        color: {
            accent: ['oklch(0.65 0.2 250)', 'oklch(0.72 0.16 250)'],
            accentHover: ['oklch(0.58 0.22 250)', 'oklch(0.78 0.14 250)'],
            surface: ['#ffffff', '#111318'],
            foreground: ['#111318', '#f7f8fa'],
            border: ['oklch(0.9 0.01 255)', 'oklch(0.3 0.018 255)'],
            muted: [t.native.color('zinc-200'), t.native.color('zinc-800')],
            brand: {
                DEFAULT: 'oklch(0.65 0.2 250)',
                subtle: tx.css.cssValue`
          color-mix(
            in oklab,
            ${t.color.accent} 30%,
            transparent
          )
        `,
            },
        },
        font: {
            sans: 'Inter, ui-sans-serif, system-ui, sans-serif',
            mono: {
                family: [
                    'ui-monospace',
                    'SFMono-Regular',
                    'Menlo',
                    'monospace',
                ],
            },
            heading: {
                family: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
            },
        },
        text: {
            body: { size: '1rem', lineHeight: '1.5rem' },
            heading: {
                size: '2rem',
                lineHeight: '1.15',
                letterSpacing: '-0.025em',
                fontWeight: 700,
            },
            caption: {
                size: '0.875rem',
                lineHeight: '1.25rem',
                letterSpacing: '0.01em',
            },
        },
        fontWeight: {
            medium: 500,
            semibold: 600,
        },
        tracking: {
            tight: '-0.025em',
            heading: '-0.02em',
        },
        leading: {
            body: '1.5rem',
            heading: '1.15',
        },
        spacing: {
            controlX: '1rem',
            controlY: '0.5rem',
            compact: '0.25rem',
            stack: '1.25rem',
            gutter: '1.5rem',
        },
        radius: {
            control: '0.5rem',
            panel: '0.75rem',
            pill: '9999px',
        },
        shadow: {
            panel: tx.css.shadow([
                '0 1px 3px rgb(0 0 0 / 0.08)',
                '0 1px 2px rgb(0 0 0 / 0.04)',
            ]),
            modal: tx.css.shadow([
                '0 10px 25px rgb(0 0 0 / 0.12)',
                '0 4px 10px rgb(0 0 0 / 0.06)',
            ]),
        },
        insetShadow: {
            control: tx.css.shadow(['inset 0 1px 2px rgb(0 0 0 / 0.06)']),
        },
        textShadow: {
            heading: tx.css.shadow(['0 1px 2px rgb(0 0 0 / 0.4)']),
        },
        dropShadow: {
            panel: tx.css.shadow(['0 4px 8px rgb(0 0 0 / 0.12)']),
        },
        blur: {
            panel: '12px',
        },
        perspective: {
            modal: '900px',
        },
        aspect: {
            card: '4 / 3',
        },
        ease: {
            emphasized: tx.css.cubicBezier(0.2, 0, 0, 1),
            spring: tx.css.cubicBezier(0.34, 1.56, 0.64, 1),
        },
        breakpoint: {
            md: '48rem',
            lg: '64rem',
        },
        container: {
            card: '24rem',
        },
        animate: {
            spin: tx.css.animation({
                value: 'spin 1s linear infinite',
                keyframes: {
                    to: { transform: 'rotate(360deg)' },
                },
            }),
            fade: tx.css.animation({
                value: 'fade 160ms ease-out',
                keyframes: {
                    from: { opacity: 0 },
                    to: { opacity: 1 },
                },
            }),
        },
    }),
    { defaultMode: 'system', root: true }
)
