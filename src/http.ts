#!/usr/bin/env node
import { createHash } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { pathToFileURL } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CherryClient, type CherryClientOptions, resolveApiToken } from "./client.js";
import { createCherryServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 3000;
const MAX_CACHED_CLIENTS = 128;

export interface CherryHttpServerOptions {
  /** Fallback API token when requests omit an Authorization header. */
  defaultApiToken?: string;
  /** Optional shared CherryClient overrides (baseUrl, fetchImpl, rate limits, etc.). */
  clientOptions?: Omit<CherryClientOptions, "apiToken">;
  /** Endpoint path for MCP Streamable HTTP (default: "/mcp"). */
  mcpPath?: string;
}

function extractBearerToken(req: IncomingMessage): string | undefined {
  const authHeader = req.headers.authorization;
  if (!authHeader) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match?.[1]?.trim() || undefined;
}

function writeJson(
  res: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): void {
  if (res.headersSent) return;
  res.writeHead(statusCode, {
    "content-type": "application/json",
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

/**
 * Creates a stateless Node.js HTTP server speaking MCP Streamable HTTP at `/mcp`
 * plus a lightweight health endpoint at `/health`.
 *
 * Authentication:
 * - Accepts per-request `Authorization: Bearer <cherry_token>` headers (multi-tenant safe).
 * - Falls back to `defaultApiToken` / `CHERRY_AUTH_TOKEN` / `CHERRY_API_KEY` for local single-user use.
 */
export function createCherryHttpServer(options: CherryHttpServerOptions = {}): Server {
  const mcpPath = options.mcpPath ?? "/mcp";

  // Pool CherryClient instances keyed by SHA-256(token) so each tenant keeps its own
  // sliding-window rate limiter across concurrent stateless requests.
  const clientsByTokenHash = new Map<string, CherryClient>();

  const getClientForToken = (token: string): CherryClient => {
    const key = createHash("sha256").update(token).digest("hex");
    const existing = clientsByTokenHash.get(key);
    if (existing) {
      // Refresh insertion order for simple LRU eviction.
      clientsByTokenHash.delete(key);
      clientsByTokenHash.set(key, existing);
      return existing;
    }

    if (clientsByTokenHash.size >= MAX_CACHED_CLIENTS) {
      const oldestKey = clientsByTokenHash.keys().next().value;
      if (oldestKey) {
        clientsByTokenHash.delete(oldestKey);
      }
    }

    const client = new CherryClient({
      ...options.clientOptions,
      apiToken: token,
    });
    clientsByTokenHash.set(key, client);
    return client;
  };

  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;

    if (pathname === "/health" && req.method === "GET") {
      writeJson(res, 200, {
        status: "ok",
        name: SERVER_NAME,
        version: SERVER_VERSION,
      });
      return;
    }

    if (pathname !== mcpPath) {
      writeJson(res, 404, { error: "Not found" });
      return;
    }

    if (req.method !== "POST") {
      writeJson(
        res,
        405,
        {
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message:
              "Method not allowed. Use POST for stateless Streamable HTTP MCP requests.",
          },
          id: null,
        },
        { allow: "POST" },
      );
      return;
    }

    const token = extractBearerToken(req) ?? resolveApiToken(options.defaultApiToken);

    if (!token) {
      writeJson(res, 401, {
        jsonrpc: "2.0",
        error: {
          code: -32001,
          message:
            "Unauthorized. Provide 'Authorization: Bearer <CHERRY_AUTH_TOKEN>' or configure CHERRY_AUTH_TOKEN on the server.",
        },
        id: null,
      });
      return;
    }

    const client = getClientForToken(token);
    const mcpServer = createCherryServer({ client });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close().catch(() => undefined);
      void mcpServer.close().catch(() => undefined);
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Error handling MCP HTTP request: ${message}`);
      writeJson(res, 500, {
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: "Internal server error",
        },
        id: null,
      });
    }
  });
}

async function main(): Promise<void> {
  const host = process.env.HOST ?? DEFAULT_HOST;
  const port = Number(process.env.PORT ?? DEFAULT_PORT);

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT value: ${process.env.PORT}`);
  }

  const httpServer = createCherryHttpServer();

  const shutdown = (): void => {
    httpServer.close(() => {
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  console.error(`Cherry Servers MCP HTTP server listening on http://${host}:${port}/mcp`);
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Failed to start Cherry Servers MCP HTTP server: ${message}`);
    process.exit(1);
  });
}
