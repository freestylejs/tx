import { tx } from '@tailwind-x/core'
import { uiTokens } from './tokens.js'

/** The design system's root Theme Family: every leaf, light and dark. */
export const uiTheme = tx.createTheme(
    uiTokens,
    (t) => ({
        color: {
            canvas: ['#f6f7f9', '#0b0d12'],
            surface: ['#ffffff', '#141821'],
            raised: ['#f0f2f5', '#1c212c'],
            ink: ['#141821', '#e8ebf1'],
            subtle: ['#5b6475', '#9aa3b5'],
            line: ['#e1e5eb', '#262c39'],
            brand: ['#3157e0', '#7d98ff'],
            brandInk: ['#ffffff', '#0b0d12'],
            brandSoft: ['#e8edff', '#1b2342'],
            positive: [
                t.native.color('emerald-600'),
                t.native.color('emerald-400'),
            ],
            positiveSoft: ['#e3f6ee', '#10291f'],
            caution: [t.native.color('amber-600'), t.native.color('amber-400')],
            cautionSoft: ['#fdf3dc', '#2b2210'],
            critical: [t.native.color('red-600'), t.native.color('red-400')],
            criticalSoft: ['#fde7e7', '#2e1416'],
        },
        radius: { control: '0.5rem', surface: '0.875rem' },
        spacing: { controlX: '0.875rem', controlY: '0.5rem' },
        shadow: {
            surface: tx.css.shadow([
                '0 1px 2px rgb(16 24 40 / 0.06)',
                '0 1px 3px rgb(16 24 40 / 0.08)',
            ]),
            overlay: tx.css.shadow([
                '0 12px 32px rgb(16 24 40 / 0.18)',
                '0 2px 6px rgb(16 24 40 / 0.08)',
            ]),
        },
        ease: { standard: tx.css.cubicBezier(0.2, 0, 0, 1) },
    }),
    { defaultMode: 'system' }
)
