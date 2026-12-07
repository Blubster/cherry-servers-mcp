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

export function registerSshKeyTools(server: McpServer, client: CherryClient): void {
  server.registerTool(
    "list-ssh-keys",
    {
      title: "List SSH Keys",
      description:
        "List all SSH public keys registered in your Cherry Servers account. Use returned key IDs when creating or rebuilding servers.",
      inputSchema: {
        fields: fieldsParam,
        ...paginationParams,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ fields, limit, offset }) =>
      runTool(async () => {
        const keys = await client.listSshKeys({ fields });
        return paginateItems(keys, { limit, offset });
      }),
  );

  server.registerTool(
    "get-ssh-key",
    {
      title: "Get SSH Key",
      description: "Get details of a specific Cherry Servers SSH public key by ID.",
      inputSchema: {
        key_id: resourceIdSchema.describe("SSH key ID returned by list-ssh-keys."),
        fields: fieldsParam,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ key_id, fields }) => runTool(() => client.getSshKey(key_id, { fields })),
  );

  server.registerTool(
    "create-ssh-key",
    {
      title: "Create SSH Key",
      description: "Register a new SSH public key in your Cherry Servers account.",
      inputSchema: {
        label: z.string().min(1).describe("Human-readable label for the SSH key."),
        key: z
          .string()
          .min(1)
          .describe("Full OpenSSH public key string (e.g., 'ssh-ed25519 AAAA... user@host')."),
      },
      annotations: CREATE_ANNOTATIONS,
    },
    async ({ label, key }) => runTool(() => client.createSshKey({ label, key })),
  );

  server.registerTool(
    "delete-ssh-key",
    {
      title: "Delete SSH Key",
      description: "Delete an SSH public key from your Cherry Servers account.",
      inputSchema: {
        key_id: resourceIdSchema.describe("SSH key ID to delete."),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async ({ key_id }) =>
      runTool(async () => {
        await client.deleteSshKey(key_id);
        return {
          deleted: true,
          key_id,
          message: `SSH key ${key_id} deleted.`,
        };
      }),
  );
}
