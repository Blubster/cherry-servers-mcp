import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CherryClient } from "../client.js";
import {
  CREATE_ANNOTATIONS,
  DESTRUCTIVE_ANNOTATIONS,
  fieldsParam,
  paginateItems,
  paginationParams,
  READ_ONLY_ANNOTATIONS,
  resourceIdSchema,
  runTool,
} from "./helpers.js";

export function registerProjectTools(server: McpServer, client: CherryClient): void {
  server.registerTool(
    "list-projects",
    {
      title: "List Projects",
      description:
        "List all projects belonging to a Cherry Servers team. A project_id is required to list or provision servers and IP addresses.",
      inputSchema: {
        team_id: resourceIdSchema.describe("Team ID returned by list-teams."),
        fields: fieldsParam,
        ...paginationParams,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ team_id, fields, limit, offset }) =>
      runTool(async () => {
        const projects = await client.listProjects(team_id, { fields });
        return paginateItems(projects, { limit, offset });
      }),
  );

  server.registerTool(
    "get-project",
    {
      title: "Get Project",
      description: "Get details of a specific Cherry Servers project by ID.",
      inputSchema: {
        project_id: resourceIdSchema.describe("Project ID returned by list-projects."),
        fields: fieldsParam,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ project_id, fields }) => runTool(() => client.getProject(project_id, { fields })),
  );

  server.registerTool(
    "create-project",
    {
      title: "Create Project",
      description:
        "Create a new project inside a Cherry Servers team to group servers, IPs, and network resources.",
      inputSchema: {
        team_id: resourceIdSchema.describe("Team ID under which to create the project."),
        name: z.string().min(1).describe("Name of the new project."),
        bgp: z.boolean().optional().describe("Whether to enable Local BGP for the project."),
      },
      annotations: CREATE_ANNOTATIONS,
    },
    async ({ team_id, name, bgp }) =>
      runTool(() => client.createProject(team_id, { name, bgp })),
  );

  server.registerTool(
    "delete-project",
    {
      title: "Delete Project",
      description:
        "Permanently delete a Cherry Servers project. WARNING: Irreversible — any active services and memberships in the project will be terminated.",
      inputSchema: {
        project_id: resourceIdSchema.describe("Project ID to permanently delete."),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ project_id }) =>
      runTool(async () => {
        await client.deleteProject(project_id);
        return {
          deleted: true,
          project_id,
          message: `Project ${project_id} deleted.`,
        };
      }),
  );
}
