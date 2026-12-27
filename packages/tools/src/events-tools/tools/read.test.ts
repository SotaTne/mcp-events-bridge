import { expect, it } from 'vitest'
import { createReadTool } from './read'

it('見つからなければ、エージェントに理由を伝える', async () => {
  const tool = createReadTool({ read: async () => null })
  await expect(tool.execute({ id: 'evt_1' }, undefined)).rejects.toThrow(
    'Event not found or expired.',
  )
})
