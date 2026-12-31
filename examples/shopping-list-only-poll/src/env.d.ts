declare namespace Cloudflare {
  interface Env {
    STORAGE: DurableObjectNamespace<import('./storage').Storage>
    /** Each member's name by their token, as JSON. */
    MEMBERS: string
  }
}
