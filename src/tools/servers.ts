import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CherryClient } from "../client.js";
import type { CherryServer } from "../types.js";
import {
  CREATE_ANNOTATIONS,
  DESTRUCTIVE_ANNOTATIONS,
  fieldsParam,
  paginateItems,
  paginationParams,
  READ_ONLY_ANNOTATIONS,
  resourceIdSchema,
  runTool,
  shapeServerResponse,
  UPDATE_ANNOTATIONS,
} from "./helpers.js";

const SERVER_ACTIONS = [
  "power-on",
  "power-off",
  "reboot",
  "rebuild",
  "enter-rescue-mode",
  "exit-rescue-mode",
  "reset-bmc-password",
  "create-console-access",
] as const;

export function registerServerTools(server: McpServer, client: CherryClient): void {
  server.registerTool(
    "list-servers",
    {
      title: "List Servers",
      description:
        "List all servers inside a Cherry Servers project. Supports optional state/hostname filtering and pagination.",
      inputSchema: {
        project_id: resourceIdSchema.describe("Project ID returned by list-projects."),
        state: z
          .string()
          .optional()
          .describe(
            "Optional case-insensitive filter on server state (e.g., 'active', 'pending', 'terminating').",
          ),
        search: z
          .string()
          .optional()
          .describe(
            "Optional case-insensitive substring filter matched against hostname or name.",
          ),
        fields: fieldsParam,
        ...paginationParams,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ project_id, state, search, fields, limit, offset }) =>
      runTool(async () => {
        const servers = await client.listServers(project_id, { fields });
        const stateLower = state?.toLowerCase();
        const searchLower = search?.toLowerCase();

        const filtered = servers
          .filter((srv) => {
            if (stateLower && srv.state?.toLowerCase() !== stateLower) {
              return false;
            }
            if (searchLower) {
              const haystack = [srv.hostname, srv.name, String(srv.id)]
                .filter(Boolean)
                .join(" ")
                .toLowerCase();
              if (!haystack.includes(searchLower)) {
                return false;
              }
            }
            return true;
          })
          .map((srv) => shapeServerResponse(srv));

        return paginateItems(filtered, { limit, offset });
      }),
  );

  server.registerTool(
    "get-server",
    {
      title: "Get Server",
      description:
        "Get full details of a specific Cherry Servers server by ID, including current state, IP addresses, plan, region, and tags. Plaintext root and bare-metal BMC passwords are redacted by default (set include_password=true to reveal). Use this to poll provisioning status after create-server.",
      inputSchema: {
        server_id: resourceIdSchema.describe("Numeric server ID."),
        include_password: z
          .boolean()
          .optional()
          .describe(
            "Set true to include plaintext root (`password`) and bare-metal BMC (`bmc.password`) passwords returned by the API. Defaults to false (redacted to '[REDACTED]').",
          ),
        fields: fieldsParam,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ server_id, include_password, fields }) =>
      runTool(async () =>
        shapeServerResponse(await client.getServer(server_id, { fields }), {
          includePassword: include_password,
        }),
      ),
  );

  server.registerTool(
    "create-server",
    {
      title: "Create Server",
      description:
        "Order and provision a new bare-metal or cloud server in a Cherry Servers project. WARNING: Incurs billing charges. Provisioning is asynchronous and may take several minutes; poll get-server with the returned server ID to monitor deployment state.",
      inputSchema: {
        project_id: resourceIdSchema.describe("Project ID under which to deploy the server."),
        plan: z
          .string()
          .min(1)
          .describe("Hardware plan slug returned by list-plans (e.g., 'e3-1240v3')."),
        region: z
          .string()
          .min(1)
          .describe(
            "Data center region slug returned by list-regions or list-plans (e.g., 'LT-Siauliai').",
          ),
        image: z
          .string()
          .min(1)
          .optional()
          .describe("OS image slug returned by list-images (e.g., 'ubuntu_24_04_64bit')."),
        hostname: z.string().min(1).optional().describe("Hostname for the new server."),
        ssh_keys: z
          .array(resourceIdSchema)
          .optional()
          .describe(
            "Array of Cherry Servers SSH key IDs (from list-ssh-keys) to inject on boot.",
          ),
        ip_addresses: z
          .array(z.string().min(1))
          .optional()
          .describe("Optional array of existing floating/project IP UUIDs to attach."),
        user_data: z
          .string()
          .optional()
          .describe(
            "Base64-encoded cloud-init or bash user-data script executed on first boot.",
          ),
        tags: z
          .record(z.string(), z.string())
          .optional()
          .describe("Key-value metadata tags for the server."),
        spot_market: z
          .boolean()
          .optional()
          .describe(
            "Set true to provision from the discounted spot market (subject to termination).",
          ),
        cycle: z
          .string()
          .optional()
          .describe("Billing cycle slug (e.g., 'hourly', 'monthly'). Defaults to hourly."),
        discount_code: z.string().optional().describe("Optional promotional discount code."),
        os_partition_size: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Optional OS partition size in GB."),
        extra_ip_addresses_count: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Optional number of additional IP addresses to order with the server."),
      },
      annotations: CREATE_ANNOTATIONS,
    },
    async ({ project_id, ...body }) =>
      runTool(async () => {
        const created = await client.createServer(project_id, body);
        return {
          message:
            "Server provisioning initiated. Bare-metal deployment is asynchronous; call get-server with this ID to monitor when state becomes 'active'.",
          server: shapeServerResponse(created),
        };
      }),
  );

  server.registerTool(
    "update-server",
    {
      title: "Update Server",
      description:
        "Update metadata on an existing Cherry Servers server (hostname, display name, tags, or BGP toggle).",
      inputSchema: {
        server_id: resourceIdSchema.describe("Numeric server ID to update."),
        hostname: z.string().min(1).optional().describe("New hostname for the server."),
        name: z.string().min(1).optional().describe("New display name for the server."),
        tags: z
          .record(z.string(), z.string())
          .optional()
          .describe("Updated key-value metadata tags."),
        bgp: z.boolean().optional().describe("Enable or disable BGP on this server."),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ server_id, ...body }) =>
      runTool(async () => shapeServerResponse(await client.updateServer(server_id, body))),
  );

  server.registerTool(
    "delete-server",
    {
      title: "Delete Server",
      description:
        "Permanently terminate and delete a Cherry Servers server. WARNING: Irreversible — all local data on the server will be destroyed.",
      inputSchema: {
        server_id: resourceIdSchema.describe("Numeric server ID to permanently terminate."),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ server_id }) =>
      runTool(async () => {
        await client.deleteServer(server_id);
        return {
          deleted: true,
          server_id,
          message: `Server ${server_id} termination requested.`,
        };
      }),
  );

  server.registerTool(
    "server-action",
    {
      title: "Server Action",
      description:
        "Execute a power or lifecycle action on a Cherry Servers server: power-on, power-off, reboot, rebuild (reinstall OS — wipes disk!), enter-rescue-mode, exit-rescue-mode, reset-bmc-password, or create-console-access.",
      inputSchema: {
        server_id: resourceIdSchema.describe("Numeric server ID."),
        type: z
          .enum(SERVER_ACTIONS)
          .describe(
            "Action type: 'power-on', 'power-off', 'reboot', 'rebuild' (reinstalls OS), 'enter-rescue-mode', 'exit-rescue-mode', 'reset-bmc-password', or 'create-console-access'.",
          ),
        image: z
          .string()
          .min(1)
          .optional()
          .describe("Required for 'rebuild': OS image slug returned by list-images."),
        hostname: z
          .string()
          .min(1)
          .optional()
          .describe("Optional new hostname when running 'rebuild'."),
        password: z
          .string()
          .min(1)
          .optional()
          .describe("Optional root/rescue password for 'rebuild' or 'enter-rescue-mode'."),
        ssh_keys: z
          .array(resourceIdSchema)
          .optional()
          .describe("Optional SSH key IDs to inject during 'rebuild'."),
        os_partition_size: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Optional OS partition size in GB for 'rebuild'."),
        os_disk: z
          .string()
          .optional()
          .describe("Optional target OS disk specification for 'rebuild'."),
        os_raid_level: z.string().optional().describe("Optional RAID level for 'rebuild'."),
        user_data: z
          .string()
          .optional()
          .describe("Optional base64-encoded user-data script for 'rebuild'."),
        allowed_ip: z
          .string()
          .optional()
          .describe("Optional allowed client IP address for 'create-console-access'."),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ server_id, ...body }) =>
      runTool(async () => {
        if (body.type === "rebuild" && !body.image) {
          throw new Error("The 'image' parameter is required when type is 'rebuild'.");
        }
        const response = await client.serverAction(server_id, body);
        if (response && typeof response === "object" && !Array.isArray(response)) {
          return shapeServerResponse(response as CherryServer);
        }
        return (
          response ?? {
            ok: true,
            server_id,
            action: body.type,
            message: `Action '${body.type}' submitted for server ${server_id}.`,
          }
        );
      }),
  );
}
