import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

export const theme = tx.createTheme(
    tokens,
    {
        color: {
            paper: ['#fcfcf9', '#181818'],
            canvas: ['#e3e3e0', '#101010'],
            chrome: ['#f3f3f0', '#222222'],
            control: ['#fafaf8', '#2e2e2e'],
            controlActive: ['#ffffff', '#3a3a3a'],
            hairline: ['#e0e0dc', '#343434'],
            ink: ['#161616', '#ededea'],
            inkSecondary: ['#5b5b58', '#a8a8a4'],
            inkTertiary: ['#8e8e8a', '#76766f'],
            accent: ['#4c8eef', '#679eee'],
            accentInk: ['#2d6fcd', '#81adec'],
            accentSoft: ['#e4eefc', '#1f2c3f'],
            ok: ['#2f7d4f', '#6fcf95'],
            okSoft: ['#e3f1e7', '#1a2e22'],
            warn: ['#8a6100', '#ffcf3f'],
            warnSoft: ['#fbf1d3', '#352c12'],
            danger: ['#c2382f', '#ff8a7f'],
            dangerSoft: ['#fbe5e2', '#3a1d1a'],
        },
        font: {
            sans: '"Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif',
            mono: '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
        },
        text: {
            caption: {
                size: '11px',
                lineHeight: '14px',
                letterSpacing: '0.01em',
            },
            ui: { size: '12px', lineHeight: '16px' },
            body: { size: '13px', lineHeight: '20px' },
            title: {
                size: '15px',
                lineHeight: '20px',
                letterSpacing: '-0.015em',
            },
        },
        fontWeight: {
            body: 430,
            label: 480,
            heading: 550,
        },
        radius: {
            control: '6px',
            panel: '10px',
            pill: '999px',
        },
        shadow: {
            control: [
                '0 0 0 0.5px rgb(0 0 0 / 0.12), 0 1px 1px rgb(0 0 0 / 0.06)',
                '0 0 0 0.5px rgb(255 255 255 / 0.1), 0 1px 1px rgb(0 0 0 / 0.5)',
            ],
            artboard: [
                '0 0 0 0.5px rgb(0 0 0 / 0.1), 0 12px 32px -12px rgb(0 0 0 / 0.18)',
                '0 0 0 0.5px rgb(255 255 255 / 0.1), 0 12px 32px -12px rgb(0 0 0 / 0.7)',
            ],
            popover: [
                '0 0 0 0.5px rgb(0 0 0 / 0.12), 0 8px 24px -6px rgb(0 0 0 / 0.2)',
                '0 0 0 0.5px rgb(255 255 255 / 0.12), 0 8px 24px -6px rgb(0 0 0 / 0.7)',
            ],
        },
    },
    { defaultMode: 'system' }
)
