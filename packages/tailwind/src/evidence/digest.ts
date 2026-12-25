import { sha256 } from '@tailwind-x/model'

/**
 * The digest of a record as serialized. Records are built with a fixed field order and hold only JSON values, so
 * `JSON.stringify` is canonical for them.
 */
export function digestRecord(value: unknown): string {
    return sha256(JSON.stringify(value))
}
