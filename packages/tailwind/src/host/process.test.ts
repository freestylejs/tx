import { describe, expect, test } from 'vitest'
import {
    EnvironmentSnapshot,
    environmentIdentity,
    hostEnvironment,
    hostVariable,
    withoutWithheldFlags,
} from './process.ts'

describe('parent input format', () => {
    test.each([['--input-type=module'], ['--input-type', 'module']])(
        'input format flags do not change a file-based child: %j',
        (...flags) => {
            expect(
                withoutWithheldFlags([
                    ...flags,
                    '--conditions=project',
                    '--stack-size=900',
                ])
            ).toEqual(['--conditions=project', '--stack-size=900'])
        }
    )

    test('input format in NODE_OPTIONS is withheld without losing other environment values', () => {
        expect(
            hostEnvironment({
                NODE_OPTIONS: '--input-type=module',
                EXAMPLE: 'kept',
            })
        ).toEqual({ EXAMPLE: 'kept' })
    })
})

describe('a variable as a host spawned now is given it', () => {
    const session = {
        NODE_PATH: '/repo/node_modules/.pnpm/node_modules',
        NODE_OPTIONS: '--input-type=module',
        BRAND: 'blue',
    }

    test('equals the host environment, variable by variable, without copying it', () => {
        const host = hostEnvironment(session)
        for (const name of [...Object.keys(session), 'ABSENT'])
            expect(hostVariable(session, name)).toBe(host[name])
    })

    test('NODE_PATH is never given; NODE_OPTIONS only without a withheld flag', () => {
        expect(hostVariable(session, 'NODE_PATH')).toBeUndefined()
        expect(hostVariable(session, 'NODE_OPTIONS')).toBeUndefined()
        expect(
            hostVariable({ NODE_OPTIONS: '--stack-size=900' }, 'NODE_OPTIONS')
        ).toBe('--stack-size=900')
        expect(hostVariable(session, 'BRAND')).toBe('blue')
    })
})

/** Windows' `process.env`, as Node documents it: a name matches in any case. */
const windows = (values: Record<string, string>): NodeJS.ProcessEnv =>
    new Proxy(
        { ...values },
        {
            get: (target, name) =>
                typeof name === 'string'
                    ? Object.entries(target).find(
                          ([key]) => key.toUpperCase() === name.toUpperCase()
                      )?.[1]
                    : undefined,
        }
    )

describe('variable names as the platform matches them', () => {
    test('on Windows, what a child records is what the check reads, in every spelling', () => {
        const session = windows({
            Path: 'C:\\bin',
            ComSpec: 'C:\\Windows\\system32\\cmd.exe',
            SystemRoot: 'C:\\Windows',
            Node_Path: 'C:\\repo\\node_modules',
            NODE_OPTIONS: '--input-type=module',
        })
        const spawned = new EnvironmentSnapshot(
            hostEnvironment(session, 'win32'),
            'win32'
        )
        const names = [
            'PATH',
            'Path',
            'path',
            'comspec',
            'COMSPEC',
            'SYSTEMROOT',
            'node_path',
            'NODE_PATH',
            'node_options',
            'NODE_OPTIONS',
            'ABSENT',
        ]
        const recorded = names.map((name) => [name, spawned.get(name)])
        const checked = names.map((name) => [
            name,
            hostVariable(session, name, 'win32'),
        ])
        expect(recorded).toEqual(checked)
        expect(spawned.get('PATH')).toBe('C:\\bin')
        expect(spawned.get('comspec')).toBe('C:\\Windows\\system32\\cmd.exe')
        expect(spawned.get('node_path')).toBeUndefined()
        expect(spawned.get('node_options')).toBeUndefined()
    })

    test('elsewhere a name is exact, in the record as in the check', () => {
        const session = { PATH: '/usr/bin' }
        const spawned = new EnvironmentSnapshot(
            hostEnvironment(session, 'linux'),
            'linux'
        )
        expect(spawned.get('PATH')).toBe('/usr/bin')
        expect(spawned.get('Path')).toBeUndefined()
        expect(hostVariable(session, 'Path', 'linux')).toBeUndefined()
    })

    test('the environment a host is given has one identity; a changed variable changes it, NODE_PATH does not', () => {
        const base = { BRAND: 'blue', HOME: '/home/user' }
        expect(environmentIdentity({ ...base })).toBe(environmentIdentity(base))
        expect(environmentIdentity({ ...base, BRAND: 'green' })).not.toBe(
            environmentIdentity(base)
        )
        expect(environmentIdentity({ ...base, EXTRA: '1' })).not.toBe(
            environmentIdentity(base)
        )
        expect(
            environmentIdentity({ ...base, NODE_PATH: '/repo/node_modules' })
        ).toBe(environmentIdentity(base))
    })
})
