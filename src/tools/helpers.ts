import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { CherryApiError, type CherryClient } from "../client.js";
import type { CherryPlan } from "../types.js";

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
