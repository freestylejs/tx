import { sha256 } from '../hash.ts'

/**
 * The knowledge store's record file (architecture §7), the one owner of its format: a header line naming the key digest and
 * the payload digest, then the payload, a record's `encode` text. The session's store and the user-code host (which
 * reads and writes the large Level 1 record by path, never over IPC) both read and write through these functions.
 */

const HEADER = 'tx-store 1'

/** The file text of a payload stored under `keyDigest`. */
export function storeFileText(keyDigest: string, payload: string): string {
    return `${HEADER} ${keyDigest} ${sha256(payload)}\n${payload}`
}

/**
 * The payload of a record file written under `keyDigest`; `undefined` for a truncated, corrupt or mismatched file (a
 * miss, never an error).
 */
export function storeFilePayload(
    text: string,
    keyDigest: string
): string | undefined {
    const newline = text.indexOf('\n')
    if (newline < 0) return undefined
    const [header, version, key, payloadDigest] = text
        .slice(0, newline)
        .split(' ')
    if (`${header} ${version}` !== HEADER || key !== keyDigest) return undefined
    const payload = text.slice(newline + 1)
    return sha256(payload) === payloadDigest ? payload : undefined
}
