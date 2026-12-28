import { it } from 'vitest'
import { authOf } from '../app/server'
import { createWebhookBridge } from '../app/webhook'

// SDK は受信先の確認を、ホスト名ごとに 1 分 10 件、1 人が同時に 3 件までに制限している。
it('1 人が 11 個以上を一度に購読しても断られない', async () => {
  const bridge = createWebhookBridge()
  const projects = Array.from({ length: 11 }, (_, index) => String(index))
  await Promise.all(
    projects.map((project) =>
      bridge.subscribe({ name: 'todo.created', arguments: { project } }, authOf('alice')),
    ),
  )
})
