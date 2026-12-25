import { tx } from '@tailwind-x/core'
import { tokens } from '../design/tokens.js'

const styles = tx.create({
    root: {
        backgroundColor: tokens.color.surface,
        color: tokens.color.foreground,
        borderRadius: tokens.radius.panel,
        boxShadow: tokens.shadow.panel,
        $hover: { boxShadow: tokens.shadow.modal },
        $sm: { padding: 'p-3' },
        $lg: { padding: 'p-6' },
    },
    icon: { display: 'block', fill: 'fill-current' },
    brandRoot: {
        backgroundColor: tokens.color.brand.DEFAULT,
        color: tokens.color.surface,
    },
    brandIcon: { fill: 'fill-current' },
    elevated: { boxShadow: tokens.shadow.modal },
    hero: {
        aspectRatio: tokens.aspect.card,
        $xl: { padding: 'p-8' },
        $2xl: { padding: 'p-10' },
    },
})

export const cardIconOverride = tx.style({ color: 'text-green-500' })

export const card = tx.slotRecipe({
    slots: ['root', 'icon'],
    base: { root: styles.root, icon: styles.icon },
    variants: {
        tone: {
            brand: { root: styles.brandRoot, icon: styles.brandIcon },
            neutral: {},
        },
        size: {
            standard: {},
            hero: { root: styles.hero },
        },
    },
    compoundVariants: [
        {
            when: { tone: 'brand', size: 'hero' },
            use: { root: styles.elevated },
        },
    ],
    defaultVariants: { tone: 'neutral', size: 'standard' },
})
