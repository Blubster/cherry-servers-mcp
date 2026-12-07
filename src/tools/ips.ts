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
  shapeIpAddressResponse,
  UPDATE_ANNOTATIONS,
} from "./helpers.js";

export function registerIpTools(server: McpServer, client: CherryClient): void {
  server.registerTool(
    "list-ips",
    {
      title: "List IP Addresses",
      description:
        "List all IP addresses (floating IPs, primary IPs, subnets) in a Cherry Servers project.",
      inputSchema: {
        project_id: resourceIdSchema.describe("Project ID returned by list-projects."),
        type: z
          .string()
          .optional()
          .describe(
            "Optional filter by IP type (e.g., 'floating-ip', 'primary-ip', 'subnet').",
          ),
        fields: fieldsParam,
        ...paginationParams,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ project_id, type, fields, limit, offset }) =>
      runTool(async () => {
        const ips = await client.listIps(project_id, { fields, type });
        const typeLower = type?.toLowerCase();
        const filtered = (
          typeLower ? ips.filter((ip) => ip.type?.toLowerCase() === typeLower) : ips
        ).map((ip) => shapeIpAddressResponse(ip));
        return paginateItems(filtered, { limit, offset });
      }),
  );

  server.registerTool(
    "get-ip",
    {
      title: "Get IP Address",
      description:
        "Get detailed information about a specific Cherry Servers IP address by UUID.",
      inputSchema: {
        ip_id: z.string().min(1).describe("UUID of the IP address returned by list-ips."),
        fields: fieldsParam,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ ip_id, fields }) =>
      runTool(async () => shapeIpAddressResponse(await client.getIp(ip_id, { fields }))),
  );

  server.registerTool(
    "create-ip",
    {
      title: "Create IP Address",
      description:
        "Order a new floating IP address in a Cherry Servers project. WARNING: Ordering floating IPs incurs billing charges.",
      inputSchema: {
        project_id: resourceIdSchema.describe(
          "Project ID under which to order the IP address.",
        ),
        region: z
          .string()
          .min(1)
          .describe("Region slug where the IP should be allocated (e.g., 'LT-Siauliai')."),
        routed_to: z
          .string()
          .optional()
          .describe("Optional subnet or server primary IP UUID to route this IP to."),
        assigned_to: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Optional server ID to assign this IP to."),
        targeted_to: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Optional target server ID."),
        ptr_record: z.string().optional().describe("Optional reverse DNS (PTR) record."),
        a_record: z.string().optional().describe("Optional DNS A record."),
        aaaa_record: z.string().optional().describe("Optional DNS AAAA record."),
        tags: z
          .record(z.string(), z.string())
          .optional()
          .describe("Optional key-value metadata tags."),
      },
      annotations: CREATE_ANNOTATIONS,
    },
    async ({ project_id, ...body }) =>
      runTool(async () => shapeIpAddressResponse(await client.createIp(project_id, body))),
  );

  server.registerTool(
    "update-ip",
    {
      title: "Update IP Address",
      description:
        "Update an existing Cherry Servers IP address (assign/route to a server or subnet, update PTR/A/AAAA DNS records, or update tags).",
      inputSchema: {
        ip_id: z.string().min(1).describe("UUID of the IP address to update."),
        routed_to: z
          .string()
          .optional()
          .describe("Subnet or server primary IP UUID to route this IP to."),
        assigned_to: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Server ID to assign this IP to."),
        targeted_to: z.number().int().positive().optional().describe("Target server ID."),
        ptr_record: z.string().optional().describe("Reverse DNS (PTR) record."),
        a_record: z.string().optional().describe("DNS A record."),
        aaaa_record: z.string().optional().describe("DNS AAAA record."),
        tags: z
          .record(z.string(), z.string())
          .optional()
          .describe("Updated key-value metadata tags."),
        configure: z
          .string()
          .optional()
          .describe(
            "Optional configuration command/flag supported by the Cherry Servers API.",
          ),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ ip_id, ...body }) =>
      runTool(async () => shapeIpAddressResponse(await client.updateIp(ip_id, body))),
  );

  server.registerTool(
    "delete-ip",
    {
      title: "Delete IP Address",
      description:
        "Release and permanently delete a floating IP address from Cherry Servers. WARNING: Irreversible; the IP address cannot be guaranteed back once released.",
      inputSchema: {
        ip_id: z.string().min(1).describe("UUID of the IP address to delete."),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ ip_id }) =>
      runTool(async () => {
        await client.deleteIp(ip_id);
        return {
          deleted: true,
          ip_id,
          message: `IP address ${ip_id} deleted.`,
        };
      }),
  );
}
