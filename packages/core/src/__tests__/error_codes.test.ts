import { asTxError, TxError, type TxErrorCode } from '@tailwind-x/model'
import {
    HostDeadlineError,
    HostExitError,
    HostProtocolError,
    HostRequestError,
    TailwindHostError,
} from '@tailwind-x/tailwind'
import { describe, expect, test } from 'vitest'
import { TxAuthoringError } from '../authoring.ts'
import { tx as entryTx } from '../entries.ts'
import { tx } from '../index.ts'

describe('public TX errors expose code equal to diagnostic.code', () => {
    test('TxError sets readonly code equal to diagnostic.code without changing message', () => {
        const error = new TxError('TX0001', 'bad config')
        expect(error).toBeInstanceOf(TxError)
        expect(error.name).toBe('TxError')
        expect(error.code).toBe('TX0001')
        expect(error.code).toBe(error.diagnostic.code)
        expect(error.message).toBe('TX0001: bad config')
    })

    test('TxError.of sets readonly code from the first diagnostic', () => {
        const error = TxError.of([
            { code: 'TX1203', message: 'wrong key' },
            { code: 'TX1201', message: 'unknown utility' },
        ])
        expect(error).toBeInstanceOf(TxError)
        expect(error.code).toBe('TX1203')
        expect(error.code).toBe(error.diagnostic.code)
        expect(error.diagnostics).toHaveLength(2)
        expect(error.message).toBe('TX1203: wrong key')
    })

    test('TailwindHostError subclasses are TxError instances with code, diagnostic.code and unchanged messages', () => {
        const protocol = new HostProtocolError('bad frame')
        expect(protocol).toBeInstanceOf(TxError)
        expect(protocol).toBeInstanceOf(TailwindHostError)
        expect(protocol).toBeInstanceOf(HostProtocolError)
        expect(protocol.name).toBe('HostProtocolError')
        expect(protocol.code).toBe('TX1406')
        expect(protocol.code).toBe(protocol.diagnostic.code)
        expect(protocol.message).toBe(
            'the Tailwind host sent a message the protocol rejects: bad frame'
        )

        const deadline = new HostDeadlineError('facts', 5000)
        expect(deadline).toBeInstanceOf(TxError)
        expect(deadline).toBeInstanceOf(HostDeadlineError)
        expect(deadline.name).toBe('HostDeadlineError')
        expect(deadline.code).toBe('TX1406')
        expect(deadline.code).toBe(deadline.diagnostic.code)
        expect(deadline.message).toBe(
            'the Tailwind host gave no answer to "facts" within 5000 ms (a plugin or config may loop); it was stopped'
        )

        const exit = new HostExitError({
            exitCode: 1,
            signal: null,
            output: 'boom',
        })
        expect(exit).toBeInstanceOf(TxError)
        expect(exit).toBeInstanceOf(HostExitError)
        expect(exit.name).toBe('HostExitError')
        expect(exit.code).toBe('TX1406')
        expect(exit.code).toBe(exit.diagnostic.code)
        expect(exit.message).toBe(
            'the Tailwind host exited (code 1) before it answered:\nboom'
        )

        const request = new HostRequestError({
            reason: 'entry-failed',
            message: 'cannot load tailwindcss',
        })
        expect(request).toBeInstanceOf(TxError)
        expect(request).toBeInstanceOf(HostRequestError)
        expect(request.name).toBe('HostRequestError')
        expect(request.code).toBe('TX1402')
        expect(request.code).toBe(request.diagnostic.code)
        expect(request.message).toBe('cannot load tailwindcss')

        for (const [hostError, expectedCode] of [
            [protocol, 'TX1406'],
            [request, 'TX1402'],
        ] as const) {
            const preserved = asTxError(hostError)
            expect(preserved).toBe(hostError)
            expect(preserved).toBeInstanceOf(TxError)
            expect(preserved.code).toBe(expectedCode)
            expect(preserved.diagnostic.code).toBe(expectedCode)
        }
    })

    test('TxAuthoringError triggers every code in its union and stays a subset of TxErrorCode', () => {
        const asModelCode = (code: TxAuthoringError['code']): TxErrorCode =>
            code
        const triggers: Record<TxAuthoringError['code'], () => unknown> = {
            TX1003: () => tx.props(),
            TX1102: () => tx.condition('' as never),
            TX1107: () => tx.condition('[& .prop-token::after]' as never),
            TX1201: () => tx.css.raw('' as never),
            TX1202: () =>
                tx.css.variable('color' as never, { name: '' } as never),
            TX1203: () => tx.member('' as never, 'p-4' as never),
            TX1804: () => (entryTx as unknown as Record<string, unknown>).props,
        }
        for (const [expectedCode, trigger] of Object.entries(triggers) as [
            TxAuthoringError['code'],
            () => unknown,
        ][]) {
            let caught: unknown
            try {
                trigger()
            } catch (error) {
                caught = error
            }
            expect(caught).toBeInstanceOf(TxAuthoringError)
            const authoringError = caught as TxAuthoringError
            expect(authoringError.name).toBe('TxError')
            expect(asModelCode(authoringError.code)).toBe(expectedCode)
            expect(authoringError.code).toBe(authoringError.diagnostic.code)
            expect(authoringError.message).toMatch(
                new RegExp(`^${expectedCode}: `, 'u')
            )
        }
    })
})
