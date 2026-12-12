// @ts-check
/**
 * Read the observation's fixed cut while its caller still owns the lease.
 * A current reader's failure must not fall back to a stale synchronous log.
 * @param {any} observation
 * @returns {Promise<any[]>}
 */
export async function readObservationEvents(observation) {
  const cursor = observation?.cursor
  const data = observation?.data
  if (typeof data?.readEvents === 'function') {
    if (!Number.isSafeInteger(cursor) || cursor < -1) throw new TypeError('Invalid observation cursor')
    const events = await data.readEvents(0, cursor + 1)
    if (!Array.isArray(events)) throw new TypeError('Invalid observation events')
    return events
  }
  if (data && 'readEvents' in data) throw new TypeError('Invalid observation reader')
  const events = observation?.events
  if (!Array.isArray(events)) throw new TypeError('Observation history unavailable')
  return Number.isSafeInteger(cursor) && cursor >= -1 ? events.slice(0, cursor + 1) : events.slice()
}
