import { authoringKeyName } from '../keys/key_rule.ts'
import { compareUtf8 } from '../text/utf8.ts'
import type { ClassFact } from './class_facts.ts'
import type { RootNamespaceRecord } from './evidence.ts'
import { KeyAdmission } from './key_admission.ts'

/**
 * Tokens under keys (keys-and-merging §5): a token of namespace `--N` written under key `K` (or `tx.member(P, …)`)
 * becomes the class `<root>-<name>` of a root of `K` that requests `--N` among its value theme keys and whose class
 * has the key (and is admitted for `P` alone); `widestRoot` chooses among the qualifying roots. The compiler and the
 * types read the same records through these functions (I8).
 */

/** The roots that request `namespace` among their value theme keys, in UTF-8 order. */
export function tokenRoots(
    records: readonly RootNamespaceRecord[],
    namespace: string
): string[] {
    return records
        .filter((record) =>
            record.groups.some((group) => group.values.includes(namespace))
        )
        .map((record) => record.root)
        .sort(compareUtf8)
}

/** `<root>-<name>`, under the state's theme prefix: the class a token makes on a root. */
export function tokenCandidate(
    prefix: string | null,
    root: string,
    name: string
): string {
    return `${prefix === null ? '' : `${prefix}:`}${root}-${name}`
}

/** Whether a root's token class qualifies it for `key` (aimed at `direction` for `tx.member`). */
export function tokenQualifies(
    fact: ClassFact,
    key: string,
    direction: string | null = null
): boolean {
    return (
        authoringKeyName(fact.key) === key &&
        new KeyAdmission([direction ?? key]).refusal(fact) === null
    )
}
