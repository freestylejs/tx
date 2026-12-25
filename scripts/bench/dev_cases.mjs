// The dev edits of the bench (architecture §8), each as a person makes it in an editor: a file write, then what the server
// must serve for the edit to count as seen. Every edit `n` of a case starts from the app's own files (dev_once resets
// them before the server starts) and the case's previous edit, so no case inherits another's state.
// Text and class edits (target <= 0.2 s): `text` (a non-class change in a sheet), `sheet` (a class in a `tx.create`
// sheet), `raw` (a class in a raw string). Structural edits (target <= 0.4 s): `theme` (an `@theme` value), `utility`
// (an `@utility` body), `token` (a `tx.createTheme` value; plain: the same value as a CSS variable), `plugin` (the local
// `@plugin` file).
import {
    BRAND,
    CSS,
    EDIT_SHADES,
    FRAME,
    PLAIN_THEME,
    PLUGIN,
    TARGETS,
    THEME,
} from './fixture.mjs'

/**
 * The idle gap between edits, in ms: after an edit's update has been served, the next edit waits this long, for TX
 * and plain alike, as a person pauses between saves (run.mjs `--gap=`; `--gap=0` edits back to back). The gap only
 * spaces the edits: no edit's own time includes it, and nothing an edit must serve is skipped.
 */
export const EDIT_GAP_MS = 2000

export const DEV_CASES = [
    'text',
    'sheet',
    'raw',
    'theme',
    'utility',
    'token',
    'plugin',
]

const has = (needle) => (code) => code.includes(needle)
const matches = (pattern) => (code) => pattern.test(code)
/** The app's stylesheet as served, passing `test`. */
const css = (test) => ({ file: TARGETS.css, test })

/**
 * The edits of case `name` for an app of `kind` whose pristine files are `files`: `edit(n)` gives the file to write,
 * its text, and the targets (a served file and the test its code must pass).
 */
export function devEdits(kind, files, name) {
    if (name === 'text') {
        // A text edit changes no class: a label export beside the sheet.
        return (n) => ({
            file: TARGETS.sheet,
            text: `${files[TARGETS.sheet]}\nexport const label = 'edit-${n}'\n`,
            targets: [{ file: TARGETS.sheet, test: has(`edit-${n}`) }],
        })
    }
    if (name === 'sheet') {
        let sheet = files[TARGETS.sheet]
        let previous = TARGETS.sheetClass
        return (n) => {
            const next = `bg-emerald-${EDIT_SHADES[n % EDIT_SHADES.length]}`
            sheet = sheet.replace(previous, next)
            previous = next
            // TX inlines the sheet's strings into its consumers, so they must serve the edit too.
            const modules =
                kind === 'tx'
                    ? [TARGETS.sheet, ...TARGETS.consumers]
                    : [TARGETS.sheet]
            return {
                file: TARGETS.sheet,
                text: sheet,
                targets: [
                    css(has(`.${next}`)),
                    ...modules.map((file) => ({ file, test: has(next) })),
                ],
            }
        }
    }
    if (name === 'raw') {
        let raw = files[TARGETS.raw]
        let previous = TARGETS.rawClass
        return (n) => {
            const next = `text-fuchsia-${EDIT_SHADES[n % EDIT_SHADES.length]}`
            raw = raw.replace(previous, next)
            previous = next
            return {
                file: TARGETS.raw,
                text: raw,
                targets: [
                    css(has(`.${next}`)),
                    { file: TARGETS.raw, test: has(next) },
                ],
            }
        }
    }
    if (name === 'theme')
        return (n) => {
            const brand = `#2a5c${(0x10 + n).toString(16)}`
            return {
                file: TARGETS.css,
                text: CSS(brand, FRAME),
                targets: [css(has(brand))],
            }
        }
    if (name === 'utility')
        return (n) => ({
            file: TARGETS.css,
            text: CSS(BRAND, `${11 + n}px`),
            targets: [
                css(matches(new RegExp(`border-width:\\s*${11 + n}px`, 'u'))),
            ],
        })
    if (name === 'token')
        return (n) => {
            const canvas = `#3b6d${(0x10 + n).toString(16)}`
            const file = TARGETS.theme(kind)
            // TX renders the theme's values into the app's CSS; plain serves its own theme stylesheet.
            const served = kind === 'tx' ? TARGETS.css : file
            return {
                file,
                text: kind === 'tx' ? THEME(canvas) : PLAIN_THEME(canvas),
                targets: [
                    { file: served, test: matches(new RegExp(canvas, 'iu')) },
                ],
            }
        }
    if (name === 'plugin')
        return (n) => ({
            file: TARGETS.plugin,
            text: PLUGIN(`${4 + n}px`),
            targets: [
                css(matches(new RegExp(`outline-width:\\s*${4 + n}px`, 'u'))),
            ],
        })
    throw new Error(`dev case ${name}: one of ${DEV_CASES.join(', ')}`)
}
