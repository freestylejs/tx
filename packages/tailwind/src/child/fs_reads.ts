/**
 * Every way user code can read the file system through `node:fs`, reported to a sink. Content reads are taken
 * where every path goes through: `open` (sync, callback, promises), which covers `FileHandle.readFile`, `fs.read` on
 * a descriptor and `createReadStream`; and the three `readFile` functions, which Node serves without the JavaScript
 * `open`. Directory listings (`readdir`), symlink reads (`readlink`) and existence probes (`existsSync`, `stat`,
 * `lstat`, `access`, `exists`) are reported as such, so a file or link created or retargeted where a plugin looked
 * respawns the host.
 */
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { promisify } from 'node:util'

/** What the wrappers report; each method decides itself whether to record. */
export interface FsReadSink {
    /** The import-time owner, captured before an async read returns. */
    reader(): string | null
    /** A read of `file`'s bytes; `bytes` when the call returned them. */
    content(file: unknown, bytes: unknown, reader: string | null): void
    /** A read or open of `file` that failed. */
    failed(file: unknown, error: unknown, reader: string | null): void
    /** A listing of `dir`, successful or not. */
    listing(dir: unknown, reader: string | null): void
    /** A read of `target`’s symlink, successful or not. */
    link(target: unknown, reader: string | null): void
    /** A probe of `target`'s presence, whatever it found. */
    presence(target: unknown, reader: string | null): void
}

type Report = (
    args: readonly unknown[],
    result: unknown,
    reader: string | null
) => void
type ReportError = (
    args: readonly unknown[],
    error: unknown,
    reader: string | null
) => void

const reading = (flags: unknown): boolean => {
    if (flags === undefined || flags === null) return true
    if (typeof flags === 'string') return flags.startsWith('r')
    if (typeof flags === 'number') return (flags & 3) !== fs.constants.O_WRONLY
    return true
}

/** Replaces the `node:fs` read functions with reporting wrappers. Call once. */
export function installFsReads(sink: FsReadSink): void {
    const onContent: Report = (args, result, reader) =>
        sink.content(args[0], result, reader)
    const onOpen: Report = (args, _result, reader) => {
        if (reading(args[1])) sink.content(args[0], undefined, reader)
    }
    const onFailure: ReportError = (args, error, reader) =>
        sink.failed(args[0], error, reader)
    const onOpenFailure: ReportError = (args, error, reader) => {
        if (reading(args[1])) sink.failed(args[0], error, reader)
    }
    const onListing: Report = (args, _result, reader) =>
        sink.listing(args[0], reader)
    const onListingError: ReportError = (args, _error, reader) =>
        sink.listing(args[0], reader)
    const onLink: Report = (args, _result, reader) => sink.link(args[0], reader)
    const onLinkError: ReportError = (args, _error, reader) =>
        sink.link(args[0], reader)
    const onProbe: Report = (args, _result, reader) =>
        sink.presence(args[0], reader)
    const onProbeError: ReportError = (args, _error, reader) =>
        sink.presence(args[0], reader)

    const target = fs as unknown as Record<string, unknown>
    const promises = fs.promises as unknown as Record<string, unknown>
    for (const [name, report, reportError] of [
        ['readFileSync', onContent, onFailure],
        ['openSync', onOpen, onOpenFailure],
        ['readdirSync', onListing, onListingError],
        ['readlinkSync', onLink, onLinkError],
        ['existsSync', onProbe, onProbeError],
        ['statSync', onProbe, onProbeError],
        ['lstatSync', onProbe, onProbeError],
        ['accessSync', onProbe, onProbeError],
    ] as const)
        wrapSync(target, name, report, reportError, sink.reader)
    for (const [name, report, reportError] of [
        ['readFile', onContent, onFailure],
        ['open', onOpen, onOpenFailure],
        ['readdir', onListing, onListingError],
        ['readlink', onLink, onLinkError],
        ['stat', onProbe, onProbeError],
        ['lstat', onProbe, onProbeError],
        ['access', onProbe, onProbeError],
        ['exists', onProbe, onProbeError],
    ] as const)
        wrapCallback(target, name, report, reportError, sink.reader)
    for (const [name, report, reportError] of [
        ['readFile', onContent, onFailure],
        ['open', onOpen, onOpenFailure],
        ['readdir', onListing, onListingError],
        ['readlink', onLink, onLinkError],
        ['stat', onProbe, onProbeError],
        ['lstat', onProbe, onProbeError],
        ['access', onProbe, onProbeError],
    ] as const)
        wrapPromise(promises, name, report, reportError, sink.reader)
    syncBuiltinESMExports()
}

// `node:fs` functions never read `this`; the wrappers call them on their own object.

function wrapSync(
    owner: Record<string, unknown>,
    name: string,
    report: Report,
    reportError: ReportError,
    reader: () => string | null
): void {
    const original = owner[name] as (...args: unknown[]) => unknown
    owner[name] = function (...args: unknown[]) {
        const origin = reader()
        let result: unknown
        try {
            result = Reflect.apply(original, owner, args)
        } catch (error) {
            reportError(args, error, origin)
            throw error
        }
        report(args, result, origin)
        return result
    }
}

function wrapCallback(
    owner: Record<string, unknown>,
    name: string,
    report: Report,
    reportError: ReportError,
    reader: () => string | null
): void {
    const original = owner[name] as (...args: unknown[]) => unknown
    owner[name] = function (...args: unknown[]) {
        const callback = args.at(-1)
        if (typeof callback !== 'function')
            return Reflect.apply(original, owner, args)
        const origin = reader()
        // `exists` answers with a boolean, never an error.
        const wrapped =
            name === 'exists'
                ? (found: unknown) => {
                      report(args, found, origin)
                      ;(callback as (found: unknown) => void)(found)
                  }
                : (error: unknown, ...results: unknown[]) => {
                      if (error) reportError(args, error, origin)
                      else report(args, results[0], origin)
                      ;(callback as (...values: unknown[]) => void)(
                          error,
                          ...results
                      )
                  }
        return Reflect.apply(original, owner, [...args.slice(0, -1), wrapped])
    }
    // `promisify(fs.exists)` uses the function's own promise form: keep it, reporting too.
    const custom = (original as unknown as Record<symbol, unknown>)[
        promisify.custom
    ]
    if (typeof custom === 'function') {
        const holder: Record<string, unknown> = { custom }
        wrapPromise(holder, 'custom', report, reportError, reader)
        Object.defineProperty(owner[name], promisify.custom, {
            value: holder.custom,
        })
    }
}

function wrapPromise(
    owner: Record<string, unknown>,
    name: string,
    report: Report,
    reportError: ReportError,
    reader: () => string | null
): void {
    const original = owner[name] as (...args: unknown[]) => Promise<unknown>
    owner[name] = async function (...args: unknown[]) {
        const origin = reader()
        let result: unknown
        try {
            result = await Reflect.apply(original, owner, args)
        } catch (error) {
            reportError(args, error, origin)
            throw error
        }
        report(args, result, origin)
        return result
    }
}
