# Cherry Servers MCP Server

> **Status: Beta (`v0.2.0`) — Unofficial Implementation**
>
> This is an **unofficial, community-maintained** [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server for the [Cherry Servers](https://www.cherryservers.com/) API and is not affiliated with or endorsed by Cherry Servers.
>
> It is currently in **beta**: all 24 core tools (read, write, and destructive) have been verified live against the Cherry Servers v1 API and covered by automated unit and transport tests. Additional resource coverage and minor schema refinements may occur before `1.0.0`.

A production-structured MCP server for the [Cherry Servers](https://www.cherryservers.com/) bare-metal and cloud infrastructure API (`https://api.cherryservers.com/v1`), inspired by [`runpod/runpod-mcp`](https://github.com/runpod/runpod-mcp).

Connect AI coding assistants and agents—such as **Antigravity**, **Claude Code**, **Claude Desktop**, **Cursor**, and **Windsurf**—directly to your Cherry Servers infrastructure to inspect teams, projects, regional hardware availability, manage servers, SSH keys, and IP addresses.

## Highlights

- **24 core tools** covering teams, projects, catalog discovery (regions, plans, OS images), servers, SSH keys, and IP addresses
- **Dual transports out of the box:**
  - **Stdio (`dist/stdio.js`)** for local MCP clients (zero daemon management)
  - **Streamable HTTP (`dist/http.js`)** for local HTTP or multi-tenant remote deployments (`POST /mcp` + `GET /health`)
- **Built-in rate limiting & safe retries:**
  - Sliding-window rate limiter capped at **4 req/s** (matching Cherry Servers API limits)
  - Automatic `429 Too Many Requests` backoff honoring `Retry-After`
  - Transient `5xx`/network retries **only on idempotent methods (`GET`, `PUT`)**—never double-orders a server on `POST`
- **Context-window efficiency:**
  - Pagination (`limit`/`offset`, default `25`, max `100`) on all list tools
  - Smart response compaction on `list-plans` (strips the bulky `softwares`/addons matrix and repeated BGP router arrays by default, reducing payload size by ~90%, with `include_softwares: true` opt-in)
  - Automatic deduplication of redundant embedded server objects inside `ip_addresses[].assigned_to`, `targeted_to`, and `routed_to` across server and IP tools
- **Safety & security first:**
  - Every tool declares MCP `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) so MCP clients prompt before billing or destructive operations
  - Plaintext server `password` and bare-metal `bmc.password` fields returned by the Cherry Servers API are redacted (`[REDACTED]`) by default across server and IP tools, with an explicit opt-in `include_password: true` on `get-server`
  - API tokens are never logged and are automatically redacted from error messages
  - Per-token isolated client pooling in Streamable HTTP mode

---

## Prerequisites

- **Node.js `>= 20`**
- A **Cherry Servers API token** generated in the [Cherry Servers Client Portal](https://portal.cherryservers.com/)

## Installation

```bash
git clone https://github.com/Blubster/cherry-servers-mcp.git
cd cherry-servers-mcp
npm install
npm run build
```

---

## Client Configuration

### Option 1: Stdio Transport (Recommended for Local Use)

Your MCP client spawns the server automatically and passes your API token via `CHERRY_AUTH_TOKEN` (matching `cherryctl`; `CHERRY_API_KEY` from `cherrygo` is also accepted).

#### Antigravity (`~/.gemini/config/mcp_config.json`)

```json
{
  "mcpServers": {
    "cherry-servers": {
      "command": "node",
      "args": ["/absolute/path/to/cherry-servers-mcp/dist/stdio.js"],
      "env": {
        "CHERRY_AUTH_TOKEN": "your-cherry-servers-api-token"
      }
    }
  }
}
```

> **Note (nvm / fnm / volta users):** If your MCP client launches without loading your shell profile, use the absolute path to your `node` binary (find it with `which node`).

#### Claude Desktop (`claude_desktop_config.json`) / Cursor (`.cursor/mcp.json`)

Use the exact same `mcpServers` JSON block shown above.

#### Claude Code

```bash
claude mcp add cherry-servers \
  -e CHERRY_AUTH_TOKEN=your-cherry-servers-api-token \
  -- node /absolute/path/to/cherry-servers-mcp/dist/stdio.js
```

---

### Option 2: Streamable HTTP Transport (Local Service or Hosted)

Start the stateless Streamable HTTP server (binds to `127.0.0.1:3000` by default):

```bash
# Single-user local mode (uses env token as fallback)
CHERRY_AUTH_TOKEN=your-token PORT=33334 npm run start:http

# Multi-tenant mode (clients pass Authorization: Bearer <token> per request)
PORT=33334 npm run start:http
```

Endpoints:
- `POST /mcp` — MCP Streamable HTTP endpoint
- `GET /health` — Health check returning `{ "status": "ok", "name": "...", "version": "..." }`

Then configure your MCP client (e.g., Antigravity `mcp_config.json`):

```json
{
  "mcpServers": {
    "cherry-servers": {
      "url": "http://127.0.0.1:33334/mcp",
      "headers": {
        "Authorization": "Bearer your-cherry-servers-api-token"
      }
    }
  }
}
```

---

## Available Tools

### Teams
| Tool | Access | Description |
| --- | --- | --- |
| `list-teams` | Read-only | List teams accessible to the token (start here to obtain a `team_id`) |
| `get-team` | Read-only | Get team details, remaining credit, and billing metadata |

### Projects
| Tool | Access | Description |
| --- | --- | --- |
| `list-projects` | Read-only | List projects in a team (obtain a `project_id` for servers/IPs) |
| `get-project` | Read-only | Get details of a specific project |
| `create-project` | Write | Create a new project in a team (optionally with Local BGP) |
| `delete-project` | Destructive | Permanently delete a project |

### Catalog Discovery
| Tool | Access | Description |
| --- | --- | --- |
| `list-regions` | Read-only | List data center regions (`LT-Siauliai`, `NL-Amsterdam`, `US-Chicago`, etc.) |
| `list-plans` | Read-only | List hardware/virtual plans with filters (`region`, `type`, `category`, `in_stock_only`, `spot_only`, `search`, `include_softwares`) |
| `list-images` | Read-only | List compatible OS images for a hardware plan (with optional `search`) |

### Servers
| Tool | Access | Description |
| --- | --- | --- |
| `list-servers` | Read-only | List servers in a project (filterable by `state` and `search`) |
| `get-server` | Read-only | Get full server details and poll provisioning state (redacts `password` by default; pass `include_password: true` to reveal) |
| `create-server` | Write (Billed) | Order a new bare-metal or cloud server (returns immediately; poll `get-server`) |
| `update-server` | Write | Update hostname, display name, tags, or BGP setting |
| `delete-server` | Destructive | Permanently terminate a server |
| `server-action` | Destructive | Run `power-on`, `power-off`, `reboot`, `rebuild`, `enter-rescue-mode`, `exit-rescue-mode`, `reset-bmc-password`, or `create-console-access` |

### SSH Keys
| Tool | Access | Description |
| --- | --- | --- |
| `list-ssh-keys` | Read-only | List registered SSH public keys |
| `get-ssh-key` | Read-only | Get details for a specific SSH key |
| `create-ssh-key` | Write | Register a new OpenSSH public key |
| `delete-ssh-key` | Destructive | Delete an SSH public key |

### IP Addresses
| Tool | Access | Description |
| --- | --- | --- |
| `list-ips` | Read-only | List IP addresses in a project (filterable by `type`) |
| `get-ip` | Read-only | Get details of an IP address by UUID |
| `create-ip` | Write (Billed) | Order a floating IP in a project/region |
| `update-ip` | Write | Assign/route an IP, update PTR/A/AAAA records, or update tags |
| `delete-ip` | Destructive | Permanently release a floating IP |

---

## Test & Verification Matrix

Summary of what has been verified for **`v0.2.0`** via automated tests (`npm test`) and live end-to-end runs against the Cherry Servers v1 API (`✅` Verified · `🟡` Partial · `❌` Not yet tested):

| Area | Automated Tests | Live API Verified | Notes |
| --- | :---: | :---: | --- |
| **Teams** (`list-teams`, `get-team`) | ✅ | ✅ | Verified account listing, credit, and billing retrieval |
| **Projects** (`list-projects`, `get-project`, `create-project`, `delete-project`) | ✅ | ✅ | Full create → get → delete lifecycle verified live |
| **Discovery** (`list-regions`, `list-plans`, `list-images`) | ✅ | ✅ | Verified compaction, `type: "vps"`, `in_stock_only`, `spot_only`, and OS image lookup |
| **Servers** (`list-servers`, `get-server`, `create-server`, `update-server`, `delete-server`) | ✅ | ✅ | Full Cloud VPS (`B1-1-1gb-20s-shared`, Ubuntu 24.04) provision → update → terminate lifecycle verified live |
| **Server Actions** (`server-action`) | ✅ | 🟡 | `reboot` verified live; `rebuild` validation & payload verified via unit tests; `power-on`, `power-off`, `enter-rescue-mode`, `exit-rescue-mode`, `reset-bmc-password`, and `create-console-access` follow documented v1 action payloads |
| **SSH Keys** (`list-ssh-keys`, `get-ssh-key`, `create-ssh-key`, `delete-ssh-key`) | ✅ | ✅ | Full create → get → delete lifecycle verified live |
| **IP Addresses** (`list-ips`, `get-ip`, `create-ip`, `update-ip`, `delete-ip`) | ✅ | ✅ | Full floating IP create → get → list (`type: "floating-ip"`) → update tags → delete lifecycle verified live |
| **REST Client** (auth, 4 req/s rate limit, `429` retry, `POST` non-retry, token redaction) | ✅ | 🟡 | Live auth & traffic verified; retry/rate-limit/redaction edge cases verified in [tests/client.test.ts](tests/client.test.ts) |
| **Stdio Transport** (`dist/stdio.js`) | ✅ | ✅ | Smoke-tested via `StdioClientTransport` and verified live via Antigravity MCP client |
| **Streamable HTTP Transport** (`dist/http.js`) | ✅ | ✅ | Verified `/health`, `401`/`404`/`405`, and per-request Bearer auth in [tests/http.test.ts](tests/http.test.ts), plus live API calls via Antigravity MCP client |

---

## Architecture & Extending the Server

```text
src/
├── client.ts          # Rate-limited Cherry Servers REST v1 client + safe retries + token redaction
├── types.ts           # TypeScript interfaces for Cherry Servers API payloads
├── version.ts         # Single source of truth for package name & version
├── server.ts          # Transport-agnostic createCherryServer() factory
├── stdio.ts           # Stdio CLI entrypoint
├── http.ts            # Stateless Streamable HTTP server entrypoint
├── index.ts           # Programmatic library exports
└── tools/
    ├── helpers.ts     # Shared Zod schemas, annotations, pagination, plan compaction, error shaping
    ├── index.ts       # Ordered TOOL_REGISTRARS registry
    ├── teams.ts
    ├── projects.ts
    ├── discovery.ts
    ├── servers.ts
    ├── ssh-keys.ts
    └── ips.ts
```

### Adding a New Resource Group (e.g., Storage, Load Balancers, Subnets)

1. Add the API request/response types in [src/types.ts](src/types.ts).
2. Add typed client methods in [src/client.ts](src/client.ts).
3. Create `src/tools/<resource>.ts` exporting a `ToolRegistrar` function using `server.registerTool(...)` and the shared schemas/annotations from [src/tools/helpers.ts](src/tools/helpers.ts).
4. Append your registrar to `TOOL_REGISTRARS` in [src/tools/index.ts](src/tools/index.ts).
5. Add unit/protocol tests in `tests/` and run `npm run check`.

### Programmatic Usage

You can embed the MCP server or API client directly in your own Node.js/TypeScript service:

```ts
import { createCherryServer, createCherryHttpServer } from "cherry-servers-mcp";

const mcpServer = createCherryServer({
  clientOptions: { apiToken: process.env.CHERRY_AUTH_TOKEN },
});
```

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `CHERRY_AUTH_TOKEN` | Yes (stdio) / Optional (HTTP) | — | Cherry Servers Bearer API token |
| `CHERRY_API_KEY` | Fallback | — | Alternative token variable (matches `cherrygo`) |
| `CHERRY_API_BASE_URL` | No | `https://api.cherryservers.com/v1` | Override API base URL |
| `HOST` | No (HTTP only) | `127.0.0.1` | Bind address for Streamable HTTP server |
| `PORT` | No (HTTP only) | `3000` | Listen port for Streamable HTTP server |

---

## Development

```bash
npm run format     # Auto-format and fix lint issues with Biome
npm run lint       # Check lint & formatting (CI gate)
npm run typecheck  # Strict TypeScript type checking
npm run build      # Compile to dist/
npm test           # Run Vitest unit & transport integration tests
npm run check      # Run lint + typecheck + test
```

## Security Notes

- Server `password` and bare-metal `bmc.password` fields returned by the Cherry Servers API are redacted (`[REDACTED]`) by default to avoid leaking credentials into LLM chat logs; only pass `include_password: true` to `get-server` when explicitly needed.
- Treat your Cherry Servers API token as a root infrastructure credential—prefer environment variables or per-request headers over committing secrets to files.
- Never bind the Streamable HTTP server directly to `0.0.0.0` on a public network without TLS termination (e.g., reverse proxy) and proper network/auth controls.
- Bare-metal provisioning (`create-server`), floating IP orders (`create-ip`), OS rebuilds (`server-action` with `rebuild`), and deletions (`delete-server`, `delete-ip`) incur charges or destroy data. Ensure your MCP client requires confirmation for non-read-only tools.

## License

[Apache-2.0](LICENSE)
