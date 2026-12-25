/**
 * Store records the host reads and writes by path (architecture §7): the session places and evicts them; the file format is
 * model's (`storeFileText`, `storeFilePayload`). Reads and writes stay out of the read set: the store is TX's own
 * output, not an input of the user's Tailwind.
 */
import fs from 'node:fs'
import {
    type RecordType,
    storeFilePayload,
    storeFileText,
} from '@tailwind-x/model'

export interface StoredReadOptions {
    /** Reads a file without recording it. */
    readonly read: (file: string) => string
    /**
     * Whether the payload goes through the record's validator again. The key digest names TX's code version and the
     * payload digest authenticates the bytes, so a match is this code's own `encode` output (architecture §7): `false` by
     * default; `true` only to measure or test the validator.
     */
    readonly validate?: boolean
}

/** The record stored at `file` under `keyDigest`; `undefined` when it is missing, truncated, corrupt or of another key. */
export function readStored<T>(
    type: RecordType<T>,
    file: string,
    keyDigest: string,
    options: StoredReadOptions
): T | undefined {
    let text: string
    try {
        text = options.read(file)
    } catch {
        return undefined
    }
    const payload = storeFilePayload(text, keyDigest)
    if (payload === undefined) return undefined
    try {
        return options.validate === true
            ? type.decode(payload)
            : type.decodeVerified(payload)
    } catch {
        return undefined
    }
}

/**
 * Writes `value` as the record file of `keyDigest` to `file`, a staged path the session adopts; never overwrites. The
 * value is the host's own record (`encodeTrusted`: no second validation of what this code just built).
 */
export function writeStored<T>(
    type: RecordType<T>,
    file: string,
    keyDigest: string,
    value: T
): void {
    fs.writeFileSync(
        file,
        storeFileText(keyDigest, type.encodeTrusted(value)),
        {
            flag: 'wx',
        }
    )
}
