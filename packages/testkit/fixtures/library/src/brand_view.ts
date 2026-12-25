import { tx } from '@tailwind-x/core'

// The library's own token, used without importing the token module: the package's token and theme sidecars still
// reach a consumer (library reference A).
const brand = tx.create({ root: { backgroundColor: '{{p}}bg-brand' } })

export const brandProps = tx.props(brand.root)
