import { McpServer } from '@modelcontextprotocol/server'
import { createEventKeeper, formatEventRef } from '@mcp-events-polyfill/core'
import { registerReadTool } from '@mcp-events-polyfill/tools'

async function main() {
  const server = new McpServer({ name: 'minimal-example', version: '0.0.1' })
  const keeper = createEventKeeper({ toolName: 'github_events_read_by_id' })
  registerReadTool(server, keeper)

  const ref = await keeper.keep({
    name: 'github.push',
    data: { repo: 'example/repo', ref: 'refs/heads/main' },
  })

  console.log(formatEventRef(ref))
  console.log('Stored event:', await keeper.read(ref.id))
}

await main()
