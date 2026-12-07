import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CherryClient } from "../client.js";
import { registerDiscoveryTools } from "./discovery.js";
import type { ToolRegistrar } from "./helpers.js";
import { registerIpTools } from "./ips.js";
import { registerProjectTools } from "./projects.js";
import { registerServerTools } from "./servers.js";
import { registerSshKeyTools } from "./ssh-keys.js";
import { registerTeamTools } from "./teams.js";

/**
 * Ordered list of domain tool modules registered on every MCP server instance.
 * To add a new Cherry Servers resource group (e.g., storage, load-balancers, subnets),
 * create a module exporting a `ToolRegistrar` and append it here.
 */
export const TOOL_REGISTRARS: readonly ToolRegistrar[] = [
  registerTeamTools,
  registerProjectTools,
  registerDiscoveryTools,
  registerServerTools,
  registerSshKeyTools,
  registerIpTools,
];

export function registerAllTools(
  server: McpServer,
  client: CherryClient,
  registrars: readonly ToolRegistrar[] = TOOL_REGISTRARS,
): void {
  for (const register of registrars) {
    register(server, client);
  }
}
