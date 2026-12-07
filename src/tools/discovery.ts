import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CherryClient } from "../client.js";
import {
  fieldsParam,
  paginateItems,
  paginationParams,
  READ_ONLY_ANNOTATIONS,
  resourceIdSchema,
  runTool,
  shapePlanResponse,
} from "./helpers.js";

export function registerDiscoveryTools(server: McpServer, client: CherryClient): void {
  server.registerTool(
    "list-regions",
    {
      title: "List Regions",
      description:
        "List available Cherry Servers data center regions (slugs such as LT-Siauliai, NL-Amsterdam, US-Chicago, etc.).",
      inputSchema: {
        fields: fieldsParam,
        ...paginationParams,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ fields, limit, offset }) =>
      runTool(async () => {
        const regions = await client.listRegions({ fields });
        return paginateItems(regions, { limit, offset });
      }),
  );

  server.registerTool(
    "list-plans",
    {
      title: "List Plans",
      description:
        "List available Cherry Servers hardware and virtual plans with specs, pricing, and regional stock. Omits the verbose softwares/addons matrix by default (use list-images for OS slugs, or set include_softwares=true).",
      inputSchema: {
        team_id: resourceIdSchema
          .optional()
          .describe("Optional team ID to include team-specific pricing and custom plans."),
        region: z
          .string()
          .optional()
          .describe(
            "Filter plans available in this region slug (case-insensitive, e.g., 'LT-Siauliai').",
          ),
        type: z
          .string()
          .optional()
          .describe("Filter by plan type (e.g., 'baremetal', 'vps', 'premium-vps')."),
        category: z
          .string()
          .optional()
          .describe("Filter by plan category (e.g., 'lightweight', 'heavyweight', 'gpu')."),
        in_stock_only: z
          .boolean()
          .optional()
          .describe(
            "If true, only return plans with stock_qty > 0 (in the filtered region if region is set).",
          ),
        spot_only: z
          .boolean()
          .optional()
          .describe(
            "If true, only return plans with spot_qty > 0 (in the filtered region if region is set).",
          ),
        search: z
          .string()
          .optional()
          .describe(
            "Case-insensitive substring filter matched against plan slug, name, category, or CPU name.",
          ),
        include_softwares: z
          .boolean()
          .optional()
          .describe(
            "Include the full softwares/addons pricing matrix in each plan (default false to keep responses compact).",
          ),
        fields: fieldsParam,
        ...paginationParams,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({
      team_id,
      region,
      type,
      category,
      in_stock_only,
      spot_only,
      search,
      include_softwares,
      fields,
      limit,
      offset,
    }) =>
      runTool(async () => {
        // Cherry Servers expects `type[]` (an iterable) as a query param and rejects scalar `type=...`;
        // filter `type` client-side alongside `region`, `category`, and stock filters.
        const plans = await client.listPlans(team_id, { fields });

        const regionLower = region?.toLowerCase();
        const typeLower = type?.toLowerCase();
        const categoryLower = category?.toLowerCase();
        const searchLower = search?.toLowerCase();

        const filtered = plans
          .filter((plan) => {
            if (typeLower && plan.type?.toLowerCase() !== typeLower) {
              return false;
            }

            if (categoryLower && plan.category?.toLowerCase() !== categoryLower) {
              return false;
            }

            if (searchLower) {
              const haystack = [
                plan.slug,
                plan.name,
                plan.title,
                plan.category,
                plan.specs?.cpus?.name,
              ]
                .filter(Boolean)
                .join(" ")
                .toLowerCase();
              if (!haystack.includes(searchLower)) {
                return false;
              }
            }

            const regions = plan.available_regions ?? [];
            if (regionLower) {
              const matchedRegion = regions.find(
                (r) =>
                  r.slug.toLowerCase() === regionLower || r.name.toLowerCase() === regionLower,
              );
              if (!matchedRegion) return false;
              if (in_stock_only && (matchedRegion.stock_qty ?? 0) <= 0) {
                return false;
              }
              if (spot_only && (matchedRegion.spot_qty ?? 0) <= 0) {
                return false;
              }
            } else {
              if (in_stock_only && !regions.some((r) => (r.stock_qty ?? 0) > 0)) {
                return false;
              }
              if (spot_only && !regions.some((r) => (r.spot_qty ?? 0) > 0)) {
                return false;
              }
            }

            return true;
          })
          .map((plan) => shapePlanResponse(plan, include_softwares));

        return paginateItems(filtered, { limit, offset });
      }),
  );

  server.registerTool(
    "list-images",
    {
      title: "List OS Images",
      description:
        "List operating system images compatible with a specific Cherry Servers hardware plan.",
      inputSchema: {
        plan: z
          .string()
          .min(1)
          .describe("Plan slug or ID returned by list-plans (e.g., 'e3-1240v3')."),
        team_id: resourceIdSchema
          .optional()
          .describe("Optional team ID for team-scoped plans/images."),
        search: z
          .string()
          .optional()
          .describe(
            "Optional case-insensitive substring filter on image slug or name (e.g., 'ubuntu').",
          ),
        fields: fieldsParam,
        ...paginationParams,
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ plan, team_id, search, fields, limit, offset }) =>
      runTool(async () => {
        const images = await client.listImages(plan, team_id, { fields });
        const searchLower = search?.toLowerCase();
        const filtered = searchLower
          ? images.filter(
              (img) =>
                img.slug?.toLowerCase().includes(searchLower) ||
                img.name?.toLowerCase().includes(searchLower),
            )
          : images;
        return paginateItems(filtered, { limit, offset });
      }),
  );
}
