/** Runs what has the same key one after another, whether or not the one before succeeded. */
export function createTurns() {
  const lastTurns = new Map<string, Promise<unknown>>()

  return async function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
    const turn = (lastTurns.get(key) ?? Promise.resolve()).then(run)
    const settled = Promise.allSettled([turn])
    lastTurns.set(key, settled)
    try {
      return await turn
    } finally {
      if (lastTurns.get(key) === settled) lastTurns.delete(key)
    }
  }
}
