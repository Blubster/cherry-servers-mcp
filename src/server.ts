import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CherryClient, type CherryClientOptions } from "./client.js";
import type { ToolRegistrar } from "./tools/helpers.js";
import { registerAllTools, TOOL_REGISTRARS } from "./tools/index.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

export { SERVER_NAME, SERVER_VERSION };

export interface CreateCherryServerOptions {
  client?: CherryClient;
  clientOptions?: CherryClientOptions;
  registrars?: readonly ToolRegistrar[];
}

/**
 * Creates a transport-agnostic Cherry Servers MCP server instance.
 * Can be attached to StdioServerTransport, StreamableHTTPServerTransport, or InMemoryTransport.
 */
export function createCherryServer(options: CreateCherryServerOptions = {}): McpServer {
  const client = options.client ?? new CherryClient(options.clientOptions);

  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  registerAllTools(server, client, options.registrars ?? TOOL_REGISTRARS);

  return server;
}
