import { describe, expect, it, vi } from "vitest";
import { CherryApiError, CherryClient } from "../src/client.js";

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...headers,
    },
  });
}

describe("CherryClient", () => {
  it("throws when no API token is provided", () => {
    const prevAuth = process.env.CHERRY_AUTH_TOKEN;
    const prevKey = process.env.CHERRY_API_KEY;
    delete process.env.CHERRY_AUTH_TOKEN;
    delete process.env.CHERRY_API_KEY;

    try {
      expect(() => new CherryClient()).toThrow(/Missing Cherry Servers API token/);
    } finally {
      if (prevAuth !== undefined) process.env.CHERRY_AUTH_TOKEN = prevAuth;
      if (prevKey !== undefined) process.env.CHERRY_API_KEY = prevKey;
    }
  });

  it("sends Bearer auth header, query params, and JSON body", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ id: 42, name: "prod" }, 201));

    const client = new CherryClient({
      apiToken: "secret-token-123",
      fetchImpl: fetchMock,
      maxRequestsPerWindow: 0,
    });

    const project = await client.createProject(
      7,
      { name: "prod", bgp: true },
      { fields: "project" },
    );

    expect(project).toEqual({ id: 42, name: "prod" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.cherryservers.com/v1/teams/7/projects?fields=project");
    expect(init?.method).toBe("POST");
    const headers = init?.headers as Record<string, string> | undefined;
    expect(headers?.Authorization).toBe("Bearer secret-token-123");
    expect(init?.body).toBe(JSON.stringify({ name: "prod", bgp: true }));
  });

  it("handles 204 No Content responses cleanly", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const client = new CherryClient({
      apiToken: "tok",
      fetchImpl: fetchMock,
      maxRequestsPerWindow: 0,
    });

    const result = await client.deleteServer(999);
    expect(result).toBeUndefined();
  });

  it("retries 429 responses using Retry-After header", async () => {
    const sleepMock = vi.fn(async () => undefined);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ message: "Too many requests" }, 429, { "retry-after": "1" }),
      )
      .mockResolvedValueOnce(jsonResponse([{ id: 1, name: "Team A" }]));

    const client = new CherryClient({
      apiToken: "tok",
      fetchImpl: fetchMock,
      sleepImpl: sleepMock,
      maxRequestsPerWindow: 0,
    });

    const teams = await client.listTeams();
    expect(teams).toEqual([{ id: 1, name: "Team A" }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleepMock).toHaveBeenCalledWith(1000);
  });

  it("does NOT retry POST requests on 500 to prevent duplicate server orders", async () => {
    const sleepMock = vi.fn(async () => undefined);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ message: "Internal error" }, 500));

    const client = new CherryClient({
      apiToken: "tok",
      fetchImpl: fetchMock,
      sleepImpl: sleepMock,
      maxRequestsPerWindow: 0,
    });

    await expect(
      client.createServer(10, { plan: "e5_1620v4", region: "LT-Siauliai" }),
    ).rejects.toThrow(CherryApiError);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleepMock).not.toHaveBeenCalled();
  });

  it("redacts API token from error messages and details", async () => {
    const secret = "cherry_live_supersecret999";
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        {
          message: `Invalid token ${secret}`,
          errors: [{ detail: `Rejected header Bearer ${secret}` }],
        },
        401,
      ),
    );

    const client = new CherryClient({
      apiToken: secret,
      fetchImpl: fetchMock,
      maxRequestsPerWindow: 0,
    });

    try {
      await client.listTeams();
      expect.fail("Expected listTeams to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(CherryApiError);
      const apiErr = err as CherryApiError;
      expect(apiErr.message).not.toContain(secret);
      expect(apiErr.message).toContain("[REDACTED]");
      const serializedDetails = JSON.stringify(apiErr.details);
      expect(serializedDetails).not.toContain(secret);
      expect(serializedDetails).toContain("[REDACTED]");
    }
  });

  it("enforces sliding-window rate limit across burst calls", async () => {
    const sleepMock = vi.fn(async () => undefined);
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => jsonResponse([]));

    const client = new CherryClient({
      apiToken: "tok",
      fetchImpl: fetchMock,
      sleepImpl: sleepMock,
      maxRequestsPerWindow: 2,
      windowMs: 1000,
    });

    await Promise.all([client.listTeams(), client.listTeams(), client.listTeams()]);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleepMock).toHaveBeenCalledTimes(1);
  });
});
