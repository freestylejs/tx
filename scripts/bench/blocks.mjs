// A measured block of the bench and its load gate: every block records the load before and after;
// a block measured above LOAD_LIMIT is re-run once the machine is quieter, and the rejected measurement is kept apart,
// never averaged in. A block still above the limit after `attempts` is kept with `valid: false`, and the report says so.
import { load } from './env.mjs'

export const LOAD_LIMIT = 8
const WAIT_MS = 120_000

/** The one-minute load average of an `uptime` load line. */
export const loadOne = (line) => Number.parseFloat(line.split(',')[0])

const pause = (ms) =>
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** Waits until the one-minute load is at or under LOAD_LIMIT, at most WAIT_MS. */
function quieter() {
    const deadline = Date.now() + WAIT_MS
    while (loadOne(load()) > LOAD_LIMIT && Date.now() < deadline) pause(5_000)
}

/**
 * Runs `measure()` (synchronous; it returns the block's numbers) until the load before and after are both at or under
 * LOAD_LIMIT; the block, with its loads, the rejected runs' loads, and whether it is valid.
 */
export function gated(name, measure, { attempts = 3, log = () => {} } = {}) {
    const rejected = []
    for (let attempt = 1; ; attempt++) {
        const loadBefore = load()
        const result = measure()
        const loadAfter = load()
        const valid =
            Math.max(loadOne(loadBefore), loadOne(loadAfter)) <= LOAD_LIMIT
        if (valid || attempt >= attempts)
            return { name, ...result, loadBefore, loadAfter, valid, rejected }
        rejected.push({ loadBefore, loadAfter })
        log(
            `[bench] ${name}: load ${loadBefore} -> ${loadAfter} is above ${LOAD_LIMIT}; re-running (attempt ${attempt + 1})`
        )
        quieter()
    }
}
