/** Where the requirements are written, and which of them to read. */
export interface Source {
  repository: string
  commit: string
  path: string
  prefixes: string[]
}

/** The official requirements the tests are compared with. After a change: `pnpm requirements:update`. */
export const source: Source = {
  repository: 'modelcontextprotocol/typescript-sdk',
  /** The 2.6.0 release, the version the tests run with. Change both together. */
  commit: 'fae78de4b96fac9a5999e8dbbaf089750e60461f',
  /** From the root of the repository. */
  path: 'test/e2e/requirements.ts',
  /** Only the requirements whose IDs start with one of these. */
  prefixes: ['events:', 'typescript:events:'],
}

/** Official requirements left untested here on purpose, and why. */
export const untested: Record<string, string> = {
  // サーバーの SDK だけで決まる。polyfill はここに手を入れない。
  'events:capability:declared': 'サーバーの SDK が宣言する',
  'typescript:events:capability:empty': 'サーバーの SDK が宣言する',
  'events:fallback:method-not-found':
    'polyfill は、対応していないサーバーに events/* を送る前に断る。断ることは events:client:gating で確かめている',
  'typescript:events:delivery:inferred': 'サーバーの SDK が設定から決める',
  'typescript:events:definition:kinds': 'サーバーの SDK が registerEvent で断る',
  'typescript:events:extensions:rules': 'SDK の組み立て方の決まり',
  'typescript:events:experimental:subpaths': 'SDK のパッケージの公開のしかた',
  'typescript:events:emit-only:no-replay':
    '位置を渡しても今から始めるのは、サーバーの SDK。polyfill を壊して、これだけが見つける誤りはなかった',
  'events:push:heartbeat-grant': 'サーバーの SDK が送る',
  'events:webhook:https-required':
    'サーバーの SDK が断る。polyfill が作る URL は、いつも https で始まる',
  'typescript:events:trusted-origins':
    'サーバーの SDK の設定。polyfill が作る URL は https なので使わない',
  'events:webhook:secret-format':
    'サーバーの SDK が断る。polyfill が作る秘密の形式は、tools の secrets.test.ts で確かめている',
  'typescript:events:webhook:no-expiry-refused':
    'サーバーの SDK が期限を決める。polyfill は無期限を頼まない',
  'events:webhook:webhook-id': 'サーバーの SDK が付ける',
  'typescript:events:webhook:retry-schedule': 'サーバーの SDK が送り直す',
  'typescript:events:webhook:settled': 'サーバーの SDK の関数',

  // 受け取る側だが、SDK に任せている。
  'events:push:active-first': '順番を確かめるのは、polyfill も使うクライアントの SDK',
  'events:mcp-name': 'クライアントの SDK が付ける。polyfill も SDK を通して送る',
  'events:webhook:verification':
    '待つのはサーバーの SDK、応答するのはクライアントの SDK。応答しなければ webhook の購読は 1 つも始まらない',

  // 標準のクライアントとは比べられない。
  'events:client:mode-selection': 'polyfill では、方式をアプリケーションが modes で選ぶ',
  'events:webhook:auth-required':
    'polyfill は送る前に断る。tools の subscription-operations.test.ts で確かめている',
  'events:webhook:signature':
    '偽の署名は、標準のクライアントには届け方がない。tools の webhook-subscriber.test.ts で確かめている',
  'typescript:events:webhook:verify-request':
    '受け口を自分で作る人のための関数。tools の with-verified-webhook.test.ts で、使った結果を確かめている',

  // まだ確かめていない。
  'events:webhook:final-statuses':
    'polyfill の受け口が 410 や 413 を返す場面を、まだ調べていない。送り直さないのはサーバーの SDK',
  'typescript:events:webhook:redelivery':
    'webhookRetryQueue を使う構成は、まだ試していない。プロセスの凍結を試すときに一緒に確かめる',
}
