import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CherryClient } from "../client.js";
import {
  fieldsParam,
  paginateItems,
  paginationParams,
  READ_ONLY_ANNOTATIONS,
  resourceIdSchema,
  runTool,
} from "./helpers.js";

export function registerTeamTools(server: McpServer, client: CherryClient): void {
  server.registerTool(
    "list-teams",
    {
      title: "List Teams",
      description:
        "List all Cherry Servers teams accessible to the authenticated API token. Use a team ID to list projects, team-specific plans, or images.",
      inputSchema: {
        fields: fieldsParam,
        ...paginationParams,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ fields, limit, offset }) =>
      runTool(async () => {
        const teams = await client.listTeams({ fields });
        return paginateItems(teams, { limit, offset });
      }),
  );

  server.registerTool(
    "get-team",
    {
      title: "Get Team",
      description:
        "Get detailed information about a specific Cherry Servers team, including credit balance and billing info.",
      inputSchema: {
        team_id: resourceIdSchema.describe("The numeric ID of the Cherry Servers team."),
        fields: fieldsParam,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ team_id, fields }) => runTool(() => client.getTeam(team_id, { fields })),
  );
}
