/**
 * The members every JavaScript object inherits (`constructor`, `toString`). A values object answers them without holding
 * them (`stripe-constructor` on 4.0.0), and such a class is an accident of the lookup; a table that names one has a class
 * of that name. The two differ in what is left when no object inherits the member.
 */

const MEMBERS: ReadonlySet<string> = new Set(
    Object.getOwnPropertyNames(Object.prototype)
)

/** Whether every object answers to `word`. */
export const isInheritedMember = (word: string): boolean => MEMBERS.has(word)

/** What `read` gives while no object inherits `member`. Synchronous: nothing else runs in between. */
export function withoutInherited<T>(member: string, read: () => T): T {
    const descriptor = Object.getOwnPropertyDescriptor(Object.prototype, member)
    if (descriptor === undefined) return read()
    Reflect.deleteProperty(Object.prototype, member)
    try {
        return read()
    } finally {
        Reflect.defineProperty(Object.prototype, member, descriptor)
    }
}
