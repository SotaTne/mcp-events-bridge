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

/**
 * Official requirements left untested here on purpose, and why. Each was tried once, with the
 * standard client and the polyfill where both could. One is kept as a test when it is the only one
 * to notice something broken in the polyfill.
 */
export const untested: Record<string, string> = {
  // サーバーの SDK だけで決まる。試すと SDK は要件どおりで、polyfill のコードは通らなかった。
  'events:capability:declared': 'サーバーの SDK が宣言する',
  'typescript:events:capability:empty': 'サーバーの SDK が宣言する',
  'events:fallback:method-not-found':
    '対応していないサーバーは -32601 で断る。polyfill はその前に断る。events:client:gating で確かめている',
  'typescript:events:definition:kinds': 'サーバーの SDK が registerEvent で断る',
  'typescript:events:extensions:rules': 'SDK の組み立て方の決まり',
  'typescript:events:experimental:subpaths': 'SDK のパッケージの公開のしかた',
  'typescript:events:trusted-origins':
    'サーバーの SDK の設定。polyfill の URL は https なので使わない',

  // 標準のクライアントと同じ結果だった。polyfill を壊すと、すでにあるテストも気づいた。
  'typescript:events:delivery:inferred':
    '使えない方式まで見せるように壊すと、events:list:delivery の場面が気づく',
  'typescript:events:emit-only:no-replay':
    '位置のないイベントを捨てるように壊すと、todo.viewed を使う場面が気づく',
  'events:push:active-first': '始める位置を捨てるように壊すと、events:poll:replay の場面が気づく',
  'events:mcp-name': '種類の名前を変えるように壊すと、webhook を解除する場面が気づく',
  'events:webhook:https-required': 'URL を http に壊すと、webhook の購読が 1 つも始まらない',
  'events:webhook:secret-format': '秘密を短く壊すと、webhook の購読が 1 つも始まらない',
  'typescript:events:webhook:no-expiry-refused':
    '無期限を頼むように壊すと、pipe の webhook.test.ts が気づく。頼まれても SDK が期限を付ける',
  'events:webhook:verification':
    '合言葉を返すのはクライアントの SDK。返せなければ webhook の購読は 1 つも始まらない',
  'events:webhook:webhook-id': 'webhook-id を変えるように壊すと、署名が合わず、1 つも届かない',
  'typescript:events:webhook:retry-schedule':
    '失敗しても受け取ったと答えるように壊すと、tools の webhook-subscriber.test.ts が気づく',
  'events:webhook:final-statuses':
    '失敗を 410 や 413 と答えるように壊すと、tools の sender.test.ts が気づく。1 通だけ失われ、購読は続く',
  'typescript:events:webhook:settled':
    '預ける前に答えるように壊すと、tools の webhook-subscriber.test.ts が気づく',
  'typescript:events:webhook:redelivery':
    'プロセスが止まり、別のプロセスが送り直しても届く。購読したプロセスでしか受け取らないように壊すと、typescript:events:store:restart の場面が気づく',
  'events:webhook:signature':
    '署名を確かめないように壊すと、tools の webhook-subscriber.test.ts が気づく。途中で書き換えたものは、どちらも 401 で断る',
  'events:webhook:auth-required':
    '名無しでも通すように壊すと、tools の subscription-operations.test.ts が気づく',
  'typescript:events:webhook:verify-request':
    '受け口を自分で作る人のための関数。Bridge も withVerifiedWebhook を通して使うので、webhook の場面すべてが通る',

  // 比べられない。
  'events:client:mode-selection':
    'polyfill では、クライアントではなくアプリケーションが modes で選ぶ',
}
