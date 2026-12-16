import { McpServer } from '@modelcontextprotocol/server'
import { createBridge, formatEventRef } from '@mcp-events-bridge/core'
import { registerTools } from '@mcp-events-bridge/tools'

async function main() {
  const server = new McpServer({ name: 'minimal-example', version: '0.0.1' })
  const bridge = createBridge({ toolName: 'github_events_fetch' })
  registerTools(server, bridge)

  const ref = await bridge.publish({
    name: 'github.push',
    data: { repo: 'example/repo', ref: 'refs/heads/main' },
  })

  console.log(formatEventRef(ref))
  console.log('Stored event:', await bridge.fetch(ref.id))
}

await main()
