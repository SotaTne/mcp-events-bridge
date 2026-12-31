import { McpServer } from '@modelcontextprotocol/server'
import { createEventInbox, formatEventRef } from '@mcp-events-polyfill/core'
import { registerReadTool } from '@mcp-events-polyfill/tools'

async function main() {
  const server = new McpServer({ name: 'minimal-example', version: '0.0.1' })
  const inbox = createEventInbox({ toolName: 'github_events_read_by_id' })
  registerReadTool(server, inbox)

  const ref = await inbox.put({
    name: 'github.push',
    data: { repo: 'example/repo', ref: 'refs/heads/main' },
  })

  console.log(formatEventRef(ref))
  console.log('Stored event:', await inbox.read(ref.id))
}

await main()
