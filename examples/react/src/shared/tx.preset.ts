import type { TxPresetInput } from '@tailwind-x/core/config'

/** Controls both entries share; each entry owns its CSS, sources and theme in `tx.config.ts`. */
export const txPreset = {
    dynamicValues: { mode: 'css-variable', namespace: 'tx' },
    build: { minify: true },
} as const satisfies TxPresetInput
