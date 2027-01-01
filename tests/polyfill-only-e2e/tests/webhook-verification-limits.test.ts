import { generateWebhookSecret } from '@modelcontextprotocol/client/ext/events'
import { it } from 'vitest'
import { authOf, startServer } from '../app/server'

// SDK は受信先の確認を、ホスト名ごとに 1 分 10 件、1 人が同時に 3 件までに制限している。
it('1 人が 11 個以上を一度に購読しても断られない', async () => {
  const { bridge } = startServer()
  const projects = Array.from({ length: 11 }, (_, index) => String(index))
  await Promise.all(
    projects.map((project) =>
      bridge.subscribe({ name: 'todo.created', arguments: { project } }, authOf('alice')),
    ),
  )
})

it('他人の宛先を計算して、確認を失敗させ続けても、本人の購読は邪魔できない', async () => {
  const target = { name: 'todo.created', arguments: { project: '仕事' } }
  // 攻撃者は、秘密の値のほかは全部知っている。
  const guess = startServer({ masterSecret: 'what-the-attacker-thinks-it-might-be' })
  await guess.bridge.subscribe(target, authOf('alice'))
  const { url } = guess.sent[0]!

  const { bridge, askDirectlyAs } = startServer()
  // 1 人では 3 回までしか失敗できない。
  for (const attacker of ['m1', 'm2', 'm3', 'm4']) {
    for (const n of [1, 2, 3]) {
      const destination = { url: `${url}&n=${attacker}${n}`, secret: generateWebhookSecret() }
      await askDirectlyAs(attacker)
        .subscribeWebhook(target, destination)
        .catch(() => {})
    }
  }
  await bridge.subscribe(target, authOf('alice'))
})
