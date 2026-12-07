import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CherryClient } from "../src/client.js";
import { createCherryServer } from "../src/server.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function parseToolJson(
  result: Awaited<ReturnType<Client["callTool"]>>,
): Record<string, unknown> {
  const blocks = result.content as Array<{ type: string; text: string }>;
  return JSON.parse(blocks[0].text) as Record<string, unknown>;
}

async function setupConnectedPair(fetchMock: typeof fetch) {
  const apiClient = new CherryClient({
    apiToken: "test-token",
    fetchImpl: fetchMock,
    maxRequestsPerWindow: 0,
  });
  const mcpServer = createCherryServer({ client: apiClient });
  const mcpClient = new Client({ name: "test-client", version: "0.0.1" });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([mcpServer.connect(serverTransport), mcpClient.connect(clientTransport)]);

  return {
    mcpClient,
    mcpServer,
    close: async () => {
      await mcpClient.close();
      await mcpServer.close();
    },
  };
}

describe("Cherry Servers MCP Server", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("registers all 24 v1 tools with appropriate titles and MCP annotations", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const pair = await setupConnectedPair(fetchMock);
    cleanups.push(pair.close);

    const { tools } = await pair.mcpClient.listTools();
    const names = tools.map((t) => t.name).sort();

    expect(names).toEqual([
      "create-ip",
      "create-project",
      "create-server",
      "create-ssh-key",
      "delete-ip",
      "delete-project",
      "delete-server",
      "delete-ssh-key",
      "get-ip",
      "get-project",
      "get-server",
      "get-ssh-key",
      "get-team",
      "list-images",
      "list-ips",
      "list-plans",
      "list-projects",
      "list-regions",
      "list-servers",
      "list-ssh-keys",
      "list-teams",
      "server-action",
      "update-ip",
      "update-server",
    ]);

    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get("list-teams")?.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("delete-server")?.annotations?.destructiveHint).toBe(true);
    expect(byName.get("server-action")?.annotations?.destructiveHint).toBe(true);
    expect(byName.get("create-server")?.annotations?.readOnlyHint).toBe(false);
    expect(byName.get("create-server")?.annotations?.destructiveHint).toBe(false);
    expect(byName.get("update-ip")?.annotations?.idempotentHint).toBe(true);
  });

  it("compacts list-plans by stripping softwares and region BGP by default", async () => {
    const samplePlans = [
      {
        id: 1,
        name: "E3-1240v3",
        slug: "e3-1240v3",
        type: "baremetal",
        category: "lightweight",
        softwares: [
          { image: { slug: "ubuntu_24_04_64bit" }, addons: [{ name: "DirectAdmin" }] },
        ],
        available_regions: [
          {
            id: 1,
            name: "Lithuania",
            slug: "LT-Siauliai",
            stock_qty: 5,
            spot_qty: 2,
            bgp: { hosts: ["1.1.1.1"], asn: 16125 },
          },
        ],
      },
      {
        id: 2,
        name: "Heavy GPU",
        slug: "heavy-gpu",
        type: "baremetal",
        category: "gpu",
        softwares: [{ image: { slug: "ubuntu_24_04_64bit" } }],
        available_regions: [
          { id: 1, name: "Lithuania", slug: "LT-Siauliai", stock_qty: 0, spot_qty: 0 },
        ],
      },
    ];

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(samplePlans))
      .mockResolvedValueOnce(jsonResponse(samplePlans));

    const pair = await setupConnectedPair(fetchMock);
    cleanups.push(pair.close);

    // Default compact mode + filtering (must NOT send scalar `type=` query param)
    const compact = await pair.mcpClient.callTool({
      name: "list-plans",
      arguments: {
        team_id: 123,
        type: "baremetal",
        region: "lt-siauliai",
        category: "lightweight",
        in_stock_only: true,
        spot_only: true,
      },
    });

    expect(compact.isError).toBeFalsy();
    const parsedCompact = parseToolJson(compact);
    expect(parsedCompact.total).toBe(1);
    const items = parsedCompact.items as Array<Record<string, unknown>>;
    expect(items[0].slug).toBe("e3-1240v3");
    expect(items[0].softwares).toBeUndefined();
    const firstRegion = (items[0].available_regions as Array<Record<string, unknown>>)[0];
    expect(firstRegion.bgp).toBeUndefined();
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.cherryservers.com/v1/teams/123/plans",
    );

    // Opt-in include_softwares mode
    const verbose = await pair.mcpClient.callTool({
      name: "list-plans",
      arguments: {
        include_softwares: true,
        limit: 1,
      },
    });

    const verboseItems = parseToolJson(verbose).items as Array<Record<string, unknown>>;
    expect(verboseItems[0].softwares).toBeDefined();
  });

  it("filters list-images by search substring", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse([
        { id: 1, name: "Ubuntu 24.04 64bit", slug: "ubuntu_24_04_64bit" },
        { id: 2, name: "Debian 12 64bit", slug: "debian_12_64bit" },
      ]),
    );

    const pair = await setupConnectedPair(fetchMock);
    cleanups.push(pair.close);

    const result = await pair.mcpClient.callTool({
      name: "list-images",
      arguments: { plan: "e3-1240v3", team_id: 221876, search: "debian" },
    });

    expect(result.isError).toBeFalsy();
    const parsed = parseToolJson(result);
    expect(parsed.total).toBe(1);
    expect((parsed.items as Array<{ slug: string }>)[0].slug).toBe("debian_12_64bit");
    expect(fetchMock.mock.calls[0][0]).toContain("/teams/221876/plans/e3-1240v3/images");
  });

  it("creates, updates, and deletes a server", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ id: 555, hostname: "gpu-node-01", state: "pending" }, 201),
      )
      .mockResolvedValueOnce(
        jsonResponse({ id: 555, hostname: "gpu-node-02", state: "active" }, 200),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const pair = await setupConnectedPair(fetchMock);
    cleanups.push(pair.close);

    const created = await pair.mcpClient.callTool({
      name: "create-server",
      arguments: {
        project_id: 100,
        plan: "e3-1240v3",
        region: "LT-Siauliai",
        image: "ubuntu_24_04_64bit",
        hostname: "gpu-node-01",
        ssh_keys: [12],
        spot_market: true,
      },
    });

    expect(created.isError).toBeFalsy();
    const [createUrl, createInit] = fetchMock.mock.calls[0];
    expect(createUrl).toBe("https://api.cherryservers.com/v1/projects/100/servers");
    expect(createInit?.method).toBe("POST");
    expect(JSON.parse(String(createInit?.body))).toEqual({
      plan: "e3-1240v3",
      region: "LT-Siauliai",
      image: "ubuntu_24_04_64bit",
      hostname: "gpu-node-01",
      ssh_keys: [12],
      spot_market: true,
    });

    const parsedCreated = parseToolJson(created);
    expect((parsedCreated.server as { id: number }).id).toBe(555);
    expect(parsedCreated.message).toMatch(/get-server/);

    const updated = await pair.mcpClient.callTool({
      name: "update-server",
      arguments: { server_id: 555, hostname: "gpu-node-02", tags: { env: "prod" } },
    });
    expect(updated.isError).toBeFalsy();
    expect(fetchMock.mock.calls[1][0]).toBe("https://api.cherryservers.com/v1/servers/555");
    expect(fetchMock.mock.calls[1][1]?.method).toBe("PUT");

    const deleted = await pair.mcpClient.callTool({
      name: "delete-server",
      arguments: { server_id: 555 },
    });
    expect(deleted.isError).toBeFalsy();
    expect(parseToolJson(deleted).deleted).toBe(true);
    expect(fetchMock.mock.calls[2][1]?.method).toBe("DELETE");
  });

  it("validates rebuild action requires image and routes valid server actions", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ id: 555, state: "rebooting" }, 200));
    const pair = await setupConnectedPair(fetchMock);
    cleanups.push(pair.close);

    const invalid = await pair.mcpClient.callTool({
      name: "server-action",
      arguments: { server_id: 555, type: "rebuild" },
    });
    expect(invalid.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    const reboot = await pair.mcpClient.callTool({
      name: "server-action",
      arguments: { server_id: 555, type: "reboot" },
    });
    expect(reboot.isError).toBeFalsy();
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.cherryservers.com/v1/servers/555/actions",
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ type: "reboot" });
  });

  it("manages SSH keys and IP addresses and surfaces upstream API errors cleanly", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ id: 77, label: "deploy", key: "ssh-ed25519 AAAA" }, 201),
      )
      .mockResolvedValueOnce(jsonResponse({ id: "ip-uuid-1", address: "198.51.100.10" }, 201))
      .mockResolvedValueOnce(
        jsonResponse({ id: "ip-uuid-1", ptr_record: "node.example.com" }, 200),
      )
      .mockResolvedValueOnce(jsonResponse({ message: "IP address not found" }, 404));

    const pair = await setupConnectedPair(fetchMock);
    cleanups.push(pair.close);

    const sshKey = await pair.mcpClient.callTool({
      name: "create-ssh-key",
      arguments: { label: "deploy", key: "ssh-ed25519 AAAA" },
    });
    expect(sshKey.isError).toBeFalsy();
    expect(parseToolJson(sshKey).id).toBe(77);

    const createdIp = await pair.mcpClient.callTool({
      name: "create-ip",
      arguments: { project_id: 100, region: "LT-Siauliai", ptr_record: "node.example.com" },
    });
    expect(createdIp.isError).toBeFalsy();
    expect(fetchMock.mock.calls[1][0]).toBe(
      "https://api.cherryservers.com/v1/projects/100/ips",
    );

    const updatedIp = await pair.mcpClient.callTool({
      name: "update-ip",
      arguments: { ip_id: "ip-uuid-1", ptr_record: "node.example.com" },
    });
    expect(updatedIp.isError).toBeFalsy();
    expect(fetchMock.mock.calls[2][0]).toBe("https://api.cherryservers.com/v1/ips/ip-uuid-1");

    const notFound = await pair.mcpClient.callTool({
      name: "get-ip",
      arguments: { ip_id: "missing-uuid" },
    });
    expect(notFound.isError).toBe(true);
    const errPayload = parseToolJson(notFound);
    expect(errPayload.status).toBe(404);
    expect(errPayload.error).toContain("IP address not found");
  });

  it("deletes a project via DELETE /v1/projects/{projectId}", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const pair = await setupConnectedPair(fetchMock);
    cleanups.push(pair.close);

    const res = await pair.mcpClient.callTool({
      name: "delete-project",
      arguments: { project_id: 308744 },
    });
    expect(res.isError).toBeFalsy();
    expect(parseToolJson(res).deleted).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.cherryservers.com/v1/projects/308744",
    );
    expect(fetchMock.mock.calls[0][1]?.method).toBe("DELETE");
  });

  it("redacts server passwords by default, supports get-server include_password, and deduplicates nested IP server refs", async () => {
    const secretPassword = "SuperSecretRootPassword!123";
    const bmcSecretPassword = "SuperSecretBmcPassword!456";
    const nestedServerEcho = {
      id: 1086579,
      name: "Cloud VPS 1",
      hostname: "prod-node-01",
      href: "/servers/1086579",
      state: "active",
      username: "root",
      password: secretPassword,
      bmc: {
        ip: "10.0.0.50",
        username: "ADMIN",
        password: bmcSecretPassword,
      },
      region: { id: 1, name: "Lithuania", slug: "LT-Siauliai" },
      project: { id: 308744, name: "Production" },
      bandwidth_speed_mbps: { limit: 1000, maximum: 1000 },
    };

    const fullServerPayload = {
      ...nestedServerEcho,
      ip_addresses: [
        {
          id: "ip-primary-1",
          address: "84.32.149.200",
          type: "primary-ip",
          assigned_to: nestedServerEcho,
          targeted_to: nestedServerEcho,
          href: "/ips/ip-primary-1",
        },
        {
          id: "ip-private-1",
          address: "10.190.169.25",
          type: "private-ip",
          assigned_to: nestedServerEcho,
          targeted_to: null,
          href: "/ips/ip-private-1",
        },
      ],
    };

    const pendingServerPayload = {
      id: 1086580,
      hostname: "pending-node",
      state: "pending",
    };

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(fullServerPayload))
      .mockResolvedValueOnce(jsonResponse(fullServerPayload))
      .mockResolvedValueOnce(jsonResponse([fullServerPayload, pendingServerPayload]))
      .mockResolvedValueOnce(jsonResponse(fullServerPayload, 201))
      .mockResolvedValueOnce(jsonResponse(fullServerPayload))
      .mockResolvedValueOnce(jsonResponse(fullServerPayload));

    const pair = await setupConnectedPair(fetchMock);
    cleanups.push(pair.close);

    const expectedCompactRef = {
      id: 1086579,
      hostname: "prod-node-01",
      name: "Cloud VPS 1",
      state: "active",
      href: "/servers/1086579",
    };

    // 1. get-server (default: password and bmc.password redacted + nested refs compacted)
    const defaultGet = await pair.mcpClient.callTool({
      name: "get-server",
      arguments: { server_id: 1086579 },
    });
    expect(defaultGet.isError).toBeFalsy();
    const defaultGetText = (defaultGet.content as Array<{ text: string }>)[0].text;
    expect(defaultGetText).not.toContain(secretPassword);
    expect(defaultGetText).not.toContain(bmcSecretPassword);
    const defaultServer = parseToolJson(defaultGet);
    expect(defaultServer.password).toBe("[REDACTED]");
    expect(defaultServer.bmc).toEqual({
      ip: "10.0.0.50",
      username: "ADMIN",
      password: "[REDACTED]",
    });
    const defaultIps = defaultServer.ip_addresses as Array<Record<string, unknown>>;
    expect(defaultIps[0].assigned_to).toEqual(expectedCompactRef);
    expect(defaultIps[0].targeted_to).toEqual(expectedCompactRef);
    expect(defaultIps[1].assigned_to).toEqual(expectedCompactRef);
    expect(defaultIps[1].targeted_to).toBeNull();

    // 2. get-server with include_password: true (reveals top-level and bmc.password; nested refs remain compacted)
    const revealedGet = await pair.mcpClient.callTool({
      name: "get-server",
      arguments: { server_id: 1086579, include_password: true },
    });
    expect(revealedGet.isError).toBeFalsy();
    const revealedServer = parseToolJson(revealedGet);
    expect(revealedServer.password).toBe(secretPassword);
    expect(revealedServer.bmc).toEqual({
      ip: "10.0.0.50",
      username: "ADMIN",
      password: bmcSecretPassword,
    });
    const revealedIps = revealedServer.ip_addresses as Array<Record<string, unknown>>;
    expect(revealedIps[0].assigned_to).toEqual(expectedCompactRef);
    expect(revealedIps[0].targeted_to).toEqual(expectedCompactRef);

    // 3. list-servers (redacts active server, does not invent password or bmc on pending server)
    const listed = await pair.mcpClient.callTool({
      name: "list-servers",
      arguments: { project_id: 308744 },
    });
    expect(listed.isError).toBeFalsy();
    const listedText = (listed.content as Array<{ text: string }>)[0].text;
    expect(listedText).not.toContain(secretPassword);
    expect(listedText).not.toContain(bmcSecretPassword);
    const listedItems = parseToolJson(listed).items as Array<Record<string, unknown>>;
    expect(listedItems[0].password).toBe("[REDACTED]");
    expect((listedItems[0].bmc as Record<string, unknown>).password).toBe("[REDACTED]");
    expect("password" in listedItems[1]).toBe(false);
    expect("bmc" in listedItems[1]).toBe(false);

    // 4. create-server, update-server, server-action all redact and deduplicate
    const created = await pair.mcpClient.callTool({
      name: "create-server",
      arguments: { project_id: 308744, plan: "B1-1-1gb-20s-shared", region: "LT-Siauliai" },
    });
    const createdText = (created.content as Array<{ text: string }>)[0].text;
    expect(createdText).not.toContain(secretPassword);
    expect(createdText).not.toContain(bmcSecretPassword);
    expect((parseToolJson(created).server as Record<string, unknown>).password).toBe(
      "[REDACTED]",
    );

    const updated = await pair.mcpClient.callTool({
      name: "update-server",
      arguments: { server_id: 1086579, hostname: "prod-node-01" },
    });
    const updatedText = (updated.content as Array<{ text: string }>)[0].text;
    expect(updatedText).not.toContain(secretPassword);
    expect(updatedText).not.toContain(bmcSecretPassword);
    expect(parseToolJson(updated).password).toBe("[REDACTED]");

    const actioned = await pair.mcpClient.callTool({
      name: "server-action",
      arguments: { server_id: 1086579, type: "reboot" },
    });
    const actionedText = (actioned.content as Array<{ text: string }>)[0].text;
    expect(actionedText).not.toContain(secretPassword);
    expect(actionedText).not.toContain(bmcSecretPassword);
    expect(parseToolJson(actioned).password).toBe("[REDACTED]");
  });

  it("compacts embedded server refs and nested routed_to targets across IP tools", async () => {
    const secretPassword = "NeverLeakViaIpTools!999";
    const embeddedServer = {
      id: 1086579,
      name: "Cloud VPS 1",
      hostname: "prod-node-01",
      href: "/servers/1086579",
      state: "active",
      password: secretPassword,
      tags: { env: "prod" },
    };

    const floatingIpPayload = {
      id: "ip-floating-1",
      address: "84.32.51.220",
      type: "floating-ip",
      assigned_to: embeddedServer,
      targeted_to: embeddedServer,
      routed_to: {
        id: "ip-primary-1",
        address: "84.32.149.200",
        type: "primary-ip",
        assigned_to: embeddedServer,
        targeted_to: null,
        href: "/ips/ip-primary-1",
      },
      href: "/ips/ip-floating-1",
    };

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse([floatingIpPayload]))
      .mockResolvedValueOnce(jsonResponse(floatingIpPayload))
      .mockResolvedValueOnce(jsonResponse(floatingIpPayload, 201))
      .mockResolvedValueOnce(jsonResponse(floatingIpPayload));

    const pair = await setupConnectedPair(fetchMock);
    cleanups.push(pair.close);

    const expectedCompactRef = {
      id: 1086579,
      hostname: "prod-node-01",
      name: "Cloud VPS 1",
      state: "active",
      href: "/servers/1086579",
    };

    const listedIps = await pair.mcpClient.callTool({
      name: "list-ips",
      arguments: { project_id: 308744 },
    });
    expect((listedIps.content as Array<{ text: string }>)[0].text).not.toContain(
      secretPassword,
    );
    const listedItem = (parseToolJson(listedIps).items as Array<Record<string, unknown>>)[0];
    expect(listedItem.assigned_to).toEqual(expectedCompactRef);
    expect((listedItem.routed_to as Record<string, unknown>).assigned_to).toEqual(
      expectedCompactRef,
    );

    const gotIp = await pair.mcpClient.callTool({
      name: "get-ip",
      arguments: { ip_id: "ip-floating-1" },
    });
    expect((gotIp.content as Array<{ text: string }>)[0].text).not.toContain(secretPassword);
    expect(parseToolJson(gotIp).targeted_to).toEqual(expectedCompactRef);

    const createdIp = await pair.mcpClient.callTool({
      name: "create-ip",
      arguments: { project_id: 308744, region: "LT-Siauliai" },
    });
    expect((createdIp.content as Array<{ text: string }>)[0].text).not.toContain(
      secretPassword,
    );

    const updatedIp = await pair.mcpClient.callTool({
      name: "update-ip",
      arguments: { ip_id: "ip-floating-1", assigned_to: 1086579 },
    });
    expect((updatedIp.content as Array<{ text: string }>)[0].text).not.toContain(
      secretPassword,
    );
  });
});
