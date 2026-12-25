/**
 * The user-code host child's entry in the published bundle (architecture §6): the session spawns `dist/child/main.js`, which
 * runs the user's Tailwind, Oxide, plugins and `tx.config.ts` out of the session's process.
 */
// oxlint-disable-next-line import/no-unassigned-import -- the child is a program: importing it starts it.
import '@tailwind-x/tailwind/child'
