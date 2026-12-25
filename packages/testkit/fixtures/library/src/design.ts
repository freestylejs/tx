import { tx } from '@tailwind-x/core'

// The library's Token Contract and its root Theme Family: a consumer without a root adopts it.
export const libTokens = tx.defineTokens({ color: { brand: tx.token() } })

export const libTheme = tx.createTheme(
    libTokens,
    { color: { brand: ['#101010', '#fafafa'] } },
    { defaultMode: 'system' }
)
