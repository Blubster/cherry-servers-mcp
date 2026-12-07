import type {
  CherryImage,
  CherryIpAddress,
  CherryPlan,
  CherryProject,
  CherryRegion,
  CherryServer,
  CherrySshKey,
  CherryTeam,
  CreateIpBody,
  CreateProjectBody,
  CreateServerBody,
  CreateSshKeyBody,
  ServerActionBody,
  UpdateIpBody,
  UpdateServerBody,
} from "./types.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

export const DEFAULT_BASE_URL = "https://api.cherryservers.com/v1";
const DEFAULT_MAX_REQUESTS_PER_WINDOW = 4;
const DEFAULT_WINDOW_MS = 1050;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 3;

export interface CherryClientOptions {
  apiToken?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  maxRequestsPerWindow?: number;
  windowMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

export class CherryApiError extends Error {
  public readonly status: number;
  public readonly details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "CherryApiError";
    this.status = status;
    this.details = details;
  }
}

export type QueryParams = Record<string, string | number | boolean | undefined>;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Resolves the Cherry Servers API token from explicit input or environment variables.
 */
export function resolveApiToken(explicitToken?: string): string {
  const token =
    explicitToken ?? process.env.CHERRY_AUTH_TOKEN ?? process.env.CHERRY_API_KEY ?? "";
  return token.trim();
}

/**
 * Sliding-window async rate limiter to stay within Cherry Servers' 4 req/s limit.
 */
class SlidingWindowRateLimiter {
  private readonly timestamps: number[] = [];
  private tail: Promise<void> = Promise.resolve();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly sleep: (ms: number) => Promise<void>,
  ) {}

  acquire(): Promise<void> {
    const next = this.tail.then(async () => {
      if (this.maxRequests <= 0 || this.windowMs <= 0) {
        return;
      }

      const now = Date.now();
      while (this.timestamps.length > 0 && now - this.timestamps[0] >= this.windowMs) {
        this.timestamps.shift();
      }

      if (this.timestamps.length >= this.maxRequests) {
        const waitMs = this.windowMs - (now - this.timestamps[0]);
        if (waitMs > 0) {
          await this.sleep(waitMs);
        }
        const afterWait = Date.now();
        while (this.timestamps.length > 0 && afterWait - this.timestamps[0] >= this.windowMs) {
          this.timestamps.shift();
        }
      }

      this.timestamps.push(Date.now());
    });

    this.tail = next.catch(() => undefined);
    return next;
  }
}

export class CherryClient {
  private readonly apiToken: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly rateLimiter: SlidingWindowRateLimiter;

  constructor(options: CherryClientOptions = {}) {
    const token = resolveApiToken(options.apiToken);
    if (!token) {
      throw new Error(
        "Missing Cherry Servers API token. Set CHERRY_AUTH_TOKEN (or CHERRY_API_KEY) in the environment.",
      );
    }

    this.apiToken = token;
    this.baseUrl = (
      options.baseUrl ??
      process.env.CHERRY_API_BASE_URL ??
      DEFAULT_BASE_URL
    ).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.sleep = options.sleepImpl ?? defaultSleep;
    this.rateLimiter = new SlidingWindowRateLimiter(
      options.maxRequestsPerWindow ?? DEFAULT_MAX_REQUESTS_PER_WINDOW,
      options.windowMs ?? DEFAULT_WINDOW_MS,
      this.sleep,
    );
  }

  private sanitize(text: string): string {
    if (!this.apiToken) return text;
    return text.split(this.apiToken).join("[REDACTED]");
  }

  private sanitizeValue(value: unknown, depth = 0): unknown {
    if (!this.apiToken || depth > 8) return value;
    if (typeof value === "string") {
      return this.sanitize(value);
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.sanitizeValue(item, depth + 1));
    }
    if (value && typeof value === "object") {
      const sanitized: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
        sanitized[this.sanitize(key)] = this.sanitizeValue(val, depth + 1);
      }
      return sanitized;
    }
    return value;
  }

  private buildUrl(path: string, query?: QueryParams): string {
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(`${this.baseUrl}${normalizedPath}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url.toString();
  }

  private parseRetryAfterMs(headerValue: string | null): number | null {
    if (!headerValue) return null;
    const seconds = Number(headerValue);
    if (!Number.isNaN(seconds) && seconds >= 0) {
      return Math.ceil(seconds * 1000);
    }
    const dateMs = Date.parse(headerValue);
    if (!Number.isNaN(dateMs)) {
      return Math.max(0, dateMs - Date.now());
    }
    return null;
  }

  public async request<T>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    options?: {
      query?: QueryParams;
      body?: unknown;
    },
  ): Promise<T> {
    const url = this.buildUrl(path, options?.query);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiToken}`,
      Accept: "application/json",
      "User-Agent": `${SERVER_NAME}/${SERVER_VERSION}`,
    };

    let serializedBody: string | undefined;
    if (options?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(options.body);
    }

    const isIdempotent = method === "GET" || method === "PUT";

    for (let attempt = 0; ; attempt++) {
      await this.rateLimiter.acquire();

      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers,
          body: serializedBody,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        const message = this.sanitize(err instanceof Error ? err.message : String(err));
        if (isIdempotent && attempt < this.maxRetries) {
          await this.sleep(500 * 2 ** attempt);
          continue;
        }
        throw new CherryApiError(`Network error calling Cherry Servers API: ${message}`, 0);
      }

      if (response.status === 429 && attempt < this.maxRetries) {
        const retryAfterMs =
          this.parseRetryAfterMs(response.headers.get("retry-after")) ?? 500 * 2 ** attempt;
        await this.sleep(Math.min(retryAfterMs, 10_000));
        continue;
      }

      if (response.status >= 500 && isIdempotent && attempt < this.maxRetries) {
        await this.sleep(500 * 2 ** attempt);
        continue;
      }

      if (response.status === 204) {
        return undefined as T;
      }

      const rawText = await response.text();
      let parsed: unknown;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = rawText;
        }
      }

      if (!response.ok) {
        const extractedMessage = this.extractErrorMessage(
          parsed,
          response.status,
          response.statusText,
        );
        throw new CherryApiError(
          this.sanitize(extractedMessage),
          response.status,
          this.sanitizeValue(parsed),
        );
      }

      return parsed as T;
    }
  }

  private extractErrorMessage(parsed: unknown, status: number, statusText: string): string {
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      if (typeof record.message === "string" && record.message.trim()) {
        return `Cherry Servers API error (${status}): ${record.message}`;
      }
      if (typeof record.error === "string" && record.error.trim()) {
        return `Cherry Servers API error (${status}): ${record.error}`;
      }
      if (Array.isArray(record.errors) && record.errors.length > 0) {
        return `Cherry Servers API error (${status}): ${JSON.stringify(record.errors)}`;
      }
    }
    if (typeof parsed === "string" && parsed.trim()) {
      return `Cherry Servers API error (${status}): ${parsed.trim()}`;
    }
    return `Cherry Servers API error (${status} ${statusText})`;
  }

  // --- Teams ---
  listTeams(query?: QueryParams): Promise<CherryTeam[]> {
    return this.request<CherryTeam[]>("GET", "/teams", { query });
  }

  getTeam(teamId: number | string, query?: QueryParams): Promise<CherryTeam> {
    return this.request<CherryTeam>("GET", `/teams/${encodeURIComponent(String(teamId))}`, {
      query,
    });
  }

  // --- Projects ---
  listProjects(teamId: number | string, query?: QueryParams): Promise<CherryProject[]> {
    return this.request<CherryProject[]>(
      "GET",
      `/teams/${encodeURIComponent(String(teamId))}/projects`,
      { query },
    );
  }

  getProject(projectId: number | string, query?: QueryParams): Promise<CherryProject> {
    return this.request<CherryProject>(
      "GET",
      `/projects/${encodeURIComponent(String(projectId))}`,
      { query },
    );
  }

  createProject(
    teamId: number | string,
    body: CreateProjectBody,
    query?: QueryParams,
  ): Promise<CherryProject> {
    return this.request<CherryProject>(
      "POST",
      `/teams/${encodeURIComponent(String(teamId))}/projects`,
      { body, query },
    );
  }

  deleteProject(projectId: number | string): Promise<void> {
    return this.request<void>("DELETE", `/projects/${encodeURIComponent(String(projectId))}`);
  }

  // --- Discovery (Regions, Plans, Images) ---
  listRegions(query?: QueryParams): Promise<CherryRegion[]> {
    return this.request<CherryRegion[]>("GET", "/regions", { query });
  }

  listPlans(teamId?: number | string, query?: QueryParams): Promise<CherryPlan[]> {
    const path =
      teamId !== undefined ? `/teams/${encodeURIComponent(String(teamId))}/plans` : "/plans";
    return this.request<CherryPlan[]>("GET", path, { query });
  }

  listImages(
    plan: string,
    teamId?: number | string,
    query?: QueryParams,
  ): Promise<CherryImage[]> {
    const encodedPlan = encodeURIComponent(plan);
    const path =
      teamId !== undefined
        ? `/teams/${encodeURIComponent(String(teamId))}/plans/${encodedPlan}/images`
        : `/plans/${encodedPlan}/images`;
    return this.request<CherryImage[]>("GET", path, { query });
  }

  // --- Servers ---
  listServers(projectId: number | string, query?: QueryParams): Promise<CherryServer[]> {
    return this.request<CherryServer[]>(
      "GET",
      `/projects/${encodeURIComponent(String(projectId))}/servers`,
      { query },
    );
  }

  getServer(serverId: number | string, query?: QueryParams): Promise<CherryServer> {
    return this.request<CherryServer>(
      "GET",
      `/servers/${encodeURIComponent(String(serverId))}`,
      { query },
    );
  }

  createServer(
    projectId: number | string,
    body: CreateServerBody,
    query?: QueryParams,
  ): Promise<CherryServer> {
    return this.request<CherryServer>(
      "POST",
      `/projects/${encodeURIComponent(String(projectId))}/servers`,
      { body, query },
    );
  }

  updateServer(
    serverId: number | string,
    body: UpdateServerBody,
    query?: QueryParams,
  ): Promise<CherryServer> {
    return this.request<CherryServer>(
      "PUT",
      `/servers/${encodeURIComponent(String(serverId))}`,
      { body, query },
    );
  }

  deleteServer(serverId: number | string): Promise<void> {
    return this.request<void>("DELETE", `/servers/${encodeURIComponent(String(serverId))}`);
  }

  serverAction(serverId: number | string, body: ServerActionBody): Promise<unknown> {
    return this.request<unknown>(
      "POST",
      `/servers/${encodeURIComponent(String(serverId))}/actions`,
      { body },
    );
  }

  // --- SSH Keys ---
  listSshKeys(query?: QueryParams): Promise<CherrySshKey[]> {
    return this.request<CherrySshKey[]>("GET", "/ssh-keys", { query });
  }

  getSshKey(keyId: number | string, query?: QueryParams): Promise<CherrySshKey> {
    return this.request<CherrySshKey>(
      "GET",
      `/ssh-keys/${encodeURIComponent(String(keyId))}`,
      { query },
    );
  }

  createSshKey(body: CreateSshKeyBody): Promise<CherrySshKey> {
    return this.request<CherrySshKey>("POST", "/ssh-keys", { body });
  }

  deleteSshKey(keyId: number | string): Promise<void> {
    return this.request<void>("DELETE", `/ssh-keys/${encodeURIComponent(String(keyId))}`);
  }

  // --- IP Addresses ---
  listIps(projectId: number | string, query?: QueryParams): Promise<CherryIpAddress[]> {
    return this.request<CherryIpAddress[]>(
      "GET",
      `/projects/${encodeURIComponent(String(projectId))}/ips`,
      { query },
    );
  }

  getIp(ipId: string, query?: QueryParams): Promise<CherryIpAddress> {
    return this.request<CherryIpAddress>("GET", `/ips/${encodeURIComponent(ipId)}`, {
      query,
    });
  }

  createIp(
    projectId: number | string,
    body: CreateIpBody,
    query?: QueryParams,
  ): Promise<CherryIpAddress> {
    return this.request<CherryIpAddress>(
      "POST",
      `/projects/${encodeURIComponent(String(projectId))}/ips`,
      { body, query },
    );
  }

  updateIp(ipId: string, body: UpdateIpBody, query?: QueryParams): Promise<CherryIpAddress> {
    return this.request<CherryIpAddress>("PUT", `/ips/${encodeURIComponent(ipId)}`, {
      body,
      query,
    });
  }

  deleteIp(ipId: string): Promise<void> {
    return this.request<void>("DELETE", `/ips/${encodeURIComponent(ipId)}`);
  }
}
