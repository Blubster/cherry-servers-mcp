import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { CherryApiError, type CherryClient } from "../client.js";
import type { CherryIpAddress, CherryPlan, CherryServer, CherryServerRef } from "../types.js";

export type ToolRegistrar = (server: McpServer, client: CherryClient) => void;

export const READ_ONLY_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

export const CREATE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

export const UPDATE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

export const DESTRUCTIVE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

export const DEFAULT_PAGE_LIMIT = 25;
export const MAX_PAGE_LIMIT = 100;

export const resourceIdSchema = z.union([z.number().int().positive(), z.string().min(1)]);

export const fieldsParam = z
  .string()
  .optional()
  .describe("Optional comma-separated API fields to include in the response.");

export const paginationParams = {
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_LIMIT)
    .optional()
    .describe(
      `Maximum number of items to return (default ${DEFAULT_PAGE_LIMIT}, max ${MAX_PAGE_LIMIT}).`,
    ),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Number of items to skip for pagination (default 0)."),
};

export interface PaginatedResult<T> {
  total: number;
  count: number;
  offset: number;
  limit: number;
  has_more: boolean;
  items: T[];
}

export function paginateItems<T>(
  items: T[],
  options?: { limit?: number; offset?: number },
): PaginatedResult<T> {
  const safeList = Array.isArray(items) ? items : [];
  const limit = Math.min(Math.max(1, options?.limit ?? DEFAULT_PAGE_LIMIT), MAX_PAGE_LIMIT);
  const offset = Math.max(0, options?.offset ?? 0);
  const sliced = safeList.slice(offset, offset + limit);

  return {
    total: safeList.length,
    count: sliced.length,
    offset,
    limit,
    has_more: offset + sliced.length < safeList.length,
    items: sliced,
  };
}

export const REDACTED_VALUE = "[REDACTED]";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Compacts an embedded server object (such as `ip.assigned_to` or `ip.targeted_to`) into a
 * minimal `{ id, hostname, name, state, href }` reference. This eliminates repetitive nested
 * server payloads and guarantees embedded plaintext `password` fields are never leaked.
 */
function compactServerRef(value: unknown): unknown {
  if (!isPlainObject(value)) {
    return value;
  }

  const ref: CherryServerRef = {};
  if (typeof value.id === "number") ref.id = value.id;
  if (typeof value.hostname === "string") ref.hostname = value.hostname;
  if (typeof value.name === "string") ref.name = value.name;
  if (typeof value.state === "string") ref.state = value.state;
  if (typeof value.href === "string") ref.href = value.href;

  if (Object.keys(ref).length > 0) {
    return ref;
  }

  const { password: _password, ...rest } = value;
  return rest;
}

/**
 * Shapes an IP address payload by compacting redundant embedded server objects in `assigned_to`
 * and `targeted_to`, and recursively sanitizing nested `routed_to` IP objects.
 */
export function shapeIpAddressResponse(ip: CherryIpAddress, depth = 0): CherryIpAddress {
  if (!isPlainObject(ip)) {
    return ip;
  }

  const shaped: CherryIpAddress = { ...ip };

  if (shaped.assigned_to !== undefined) {
    shaped.assigned_to = compactServerRef(
      shaped.assigned_to,
    ) as CherryIpAddress["assigned_to"];
  }

  if (shaped.targeted_to !== undefined) {
    shaped.targeted_to = compactServerRef(
      shaped.targeted_to,
    ) as CherryIpAddress["targeted_to"];
  }

  if (depth < 4 && isPlainObject(shaped.routed_to)) {
    shaped.routed_to = shapeIpAddressResponse(shaped.routed_to as CherryIpAddress, depth + 1);
  }

  return shaped;
}

export interface ShapeServerOptions {
  /**
   * When true, preserves top-level plaintext `password` and bare-metal `bmc.password` fields
   * if returned by the API. Nested server objects inside `ip_addresses` are always compacted.
   * Defaults to false (non-empty password values are replaced with `"[REDACTED]"`).
   */
  includePassword?: boolean;
}

/**
 * Sanitizes and compacts a server payload:
 * - Redacts top-level plaintext `password` and bare-metal `bmc.password` by default
 *   (unless `includePassword` is true).
 * - Compacts redundant nested server objects in `ip_addresses[].assigned_to` and `targeted_to`.
 */
export function shapeServerResponse(
  server: CherryServer,
  options?: ShapeServerOptions,
): CherryServer {
  if (!isPlainObject(server)) {
    return server;
  }

  const includePassword = options?.includePassword === true;
  const shaped: CherryServer = { ...server };

  if (!includePassword && typeof shaped.password === "string" && shaped.password.length > 0) {
    shaped.password = REDACTED_VALUE;
  }

  if (
    !includePassword &&
    isPlainObject(shaped.bmc) &&
    typeof shaped.bmc.password === "string" &&
    shaped.bmc.password.length > 0
  ) {
    shaped.bmc = {
      ...shaped.bmc,
      password: REDACTED_VALUE,
    };
  }

  if (Array.isArray(shaped.ip_addresses)) {
    shaped.ip_addresses = shaped.ip_addresses.map((ip) => shapeIpAddressResponse(ip));
  }

  return shaped;
}

/**
 * Strips repetitive/bulky nested fields (`softwares` OS+addon matrix and per-region BGP hosts)
 * from plan listings by default to save ~90% of context tokens.
 */
export function shapePlanResponse(plan: CherryPlan, includeSoftwares = false): CherryPlan {
  const { softwares, available_regions, ...rest } = plan;

  const compactRegions = available_regions?.map((region) => {
    const { bgp: _bgp, ...regionRest } = region;
    return regionRest;
  });

  return {
    ...rest,
    ...(compactRegions ? { available_regions: compactRegions } : {}),
    ...(includeSoftwares && softwares !== undefined ? { softwares } : {}),
  };
}

export function jsonResult(data: unknown): CallToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

export function errorResult(error: unknown): CallToolResult {
  if (error instanceof CherryApiError) {
    const payload: Record<string, unknown> = {
      error: error.message,
      status: error.status,
    };
    if (error.details !== undefined) {
      payload.details = error.details;
    }
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify(payload, null, 2),
        },
      ],
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({ error: message }, null, 2),
      },
    ],
  };
}

export async function runTool(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const data = await fn();
    return jsonResult(data);
  } catch (error) {
    return errorResult(error);
  }
}
