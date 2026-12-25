// Unit tests of the read-set check's variables (architecture §6 reload): a recorded variable is checked against the session's
// environment as a host spawned now is given it (`hostVariable`), since the host records each one as it was spawned.
import { type ReadEntry, sha256 } from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import { FileReadSetCheck } from './read_set_check.ts'

const variable = (name: string, value: string | null): ReadEntry => ({
    kind: 'env',
    path: name,
    digest: value === null ? null : sha256(value),
    scope: 'user',
    selected: name,
})

const changed = (env: NodeJS.ProcessEnv, entries: readonly ReadEntry[]) =>
    new FileReadSetCheck(env).firstChanged('/p', {
        entries: [...entries],
        digest: '',
    })

describe('a recorded variable, checked', () => {
    test('one the host is never given holds while the session has it (NODE_PATH)', () => {
        expect(
            changed({ NODE_PATH: '/repo/node_modules', BRAND: 'blue' }, [
                variable('NODE_PATH', null),
                variable('BRAND', 'blue'),
            ])
        ).toBeNull()
    })

    test('NODE_OPTIONS with a withheld flag holds as unset; without one, as its value', () => {
        expect(
            changed({ NODE_OPTIONS: '--input-type=module' }, [
                variable('NODE_OPTIONS', null),
            ])
        ).toBeNull()
        const options = variable('NODE_OPTIONS', null)
        expect(changed({ NODE_OPTIONS: '--stack-size=900' }, [options])).toBe(
            options
        )
    })

    test('a variable changed, set or unset since is the first change', () => {
        const blue = variable('BRAND', 'blue')
        expect(changed({ BRAND: 'green' }, [blue])).toBe(blue)
        expect(changed({}, [blue])).toBe(blue)
        const unset = variable('BRAND', null)
        expect(changed({ BRAND: 'blue' }, [unset])).toBe(unset)
        expect(changed({ BRAND: 'blue' }, [blue])).toBeNull()
    })
})
