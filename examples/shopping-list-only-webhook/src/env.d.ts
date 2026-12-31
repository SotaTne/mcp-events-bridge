declare namespace Cloudflare {
  interface Env {
    STORAGE: DurableObjectNamespace<import('./storage').Storage>
    /** Each member's name by their token, as JSON. */
    MEMBERS: string
    /** The Muse pairing of each member who has one, by name, as JSON. */
    MUSE_PAIRINGS: string
    WEBHOOK_MASTER_SECRET: string
  }
}
