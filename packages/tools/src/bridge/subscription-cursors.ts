import type { CursorStore, OptionsForEveryMode, SubscribeParams } from './types'

interface SubscriptionCursorsOptions extends Pick<Required<OptionsForEveryMode>, 'onError'> {
  cursorStore: CursorStore | undefined
}

/** How far each subscription got, by its key. Without a `cursorStore`, nothing is remembered. */
export function createSubscriptionCursors({ cursorStore, onError }: SubscriptionCursorsOptions) {
  return {
    /** Where to start: from what the caller says, or else from what is remembered. */
    async startOf(key: string, { cursor }: SubscribeParams): Promise<string | null | undefined> {
      return cursor === undefined ? cursorStore?.get(key) : cursor
    },
    /** Never rejects: going on from an older cursor only makes some events come again. */
    async remember(key: string, cursor: string | null | undefined): Promise<void> {
      if (cursor) await cursorStore?.put(key, cursor).catch(onError)
    },
    /** The next subscription starts from now, not from where this one ended. Never rejects. */
    async forget(key: string): Promise<void> {
      await cursorStore?.delete(key).catch(onError)
    },
  }
}
