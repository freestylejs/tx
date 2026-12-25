/**
 * Class spellings under a key (styling guide "Explicit property candidates"): the important flag in either position is
 * accepted; a value Tailwind's catalogue lacks is typed by one loose pattern and rejected at build, located at its
 * literal. TX1202 names the nearest catalogue class when the host finds one; the edges may name different ones.
 */
import { type FormCases, IMPORT } from './cases.ts'

export const CLASS_FORMS: FormCases = {
    accepted: {
        'src/classes/accepted.ts': `${IMPORT}export const loud = tx.style({ padding: 'p-4!', margin: '!m-2' })
`,
    },
    rejected: [
        {
            file: 'src/classes/unknown_value.ts',
            codes: ['TX1202'],
            source: `${IMPORT}export const out = tx.style({ padding: 'p-banana!' })\n`,
            reportedAt: 'export const out',
            // The class itself, inside its quotes.
            columnAt: "p-banana!'",
            buildOnly:
                'the important flag is one loose pattern per key (owner rule); the build checks the value',
        },
    ],
}
