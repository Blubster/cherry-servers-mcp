import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCherryHttpServer } from "../src/http.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("Cherry Servers Streamable HTTP Server", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  async function startTestServer(fetchMock: typeof fetch, defaultApiToken?: string) {
    const server = createCherryHttpServer({
      defaultApiToken,
      clientOptions: {
        fetchImpl: fetchMock,
        maxRequestsPerWindow: 0,
      },
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    cleanups.push(
      () =>
        new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        }),
    );

    return { baseUrl };
  }

  it("exposes /health, rejects unauthenticated /mcp requests, and enforces POST", async () => {
    const prevAuth = process.env.CHERRY_AUTH_TOKEN;
    const prevKey = process.env.CHERRY_API_KEY;
    delete process.env.CHERRY_AUTH_TOKEN;
    delete process.env.CHERRY_API_KEY;

    try {
      const fetchMock = vi.fn<typeof fetch>();
      const { baseUrl } = await startTestServer(fetchMock);

      const health = await fetch(`${baseUrl}/health`);
      expect(health.status).toBe(200);
      const healthBody = (await health.json()) as { status: string; name: string };
      expect(healthBody.status).toBe("ok");
      expect(healthBody.name).toBe("cherry-servers-mcp");

      const getMcp = await fetch(`${baseUrl}/mcp`);
      expect(getMcp.status).toBe(405);
      expect(getMcp.headers.get("allow")).toBe("POST");

      const noAuth = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(noAuth.status).toBe(401);

      const notFound = await fetch(`${baseUrl}/unknown`);
      expect(notFound.status).toBe(404);
    } finally {
      if (prevAuth !== undefined) process.env.CHERRY_AUTH_TOKEN = prevAuth;
      if (prevKey !== undefined) process.env.CHERRY_API_KEY = prevKey;
    }
  });

  it("serves MCP tools over Streamable HTTP using per-request Bearer auth", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse([{ id: 1, name: "HTTP Team" }]));

    const { baseUrl } = await startTestServer(fetchMock);

    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: {
          Authorization: "Bearer per-request-cherry-token",
        },
      },
    });
    const mcpClient = new Client({ name: "http-test-client", version: "1.0.0" });

    await mcpClient.connect(transport);
    cleanups.push(async () => {
      await mcpClient.close();
    });

    const { tools } = await mcpClient.listTools();
    expect(tools).toHaveLength(23);

    const result = await mcpClient.callTool({
      name: "list-teams",
      arguments: {},
    });

    expect(result.isError).toBeFalsy();
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    expect(JSON.parse(text).items[0].name).toBe("HTTP Team");

    const [, init] = fetchMock.mock.calls[0];
    const headers = init?.headers as Record<string, string> | undefined;
    expect(headers?.Authorization).toBe("Bearer per-request-cherry-token");
  });
});
