import { tx } from '@tailwind-x/core'

// A module no other module imports: a consumer naming only `badgeClass` reads this shard alone.
const badge = tx.style({ margin: '{{p}}mt-4', borderRadius: '{{p}}rounded-lg' })

export const badgeClass = tx.className(badge)
