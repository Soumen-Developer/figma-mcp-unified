/**
 * Figma REST API backend (https://api.figma.com/v1).
 *
 * Works for any file the token can see, whether it is open in the browser,
 * in Figma Desktop, or not open at all. Read-only for design content (the REST
 * API cannot create or edit layers); it can also read and post comments.
 *
 * Rate limits depend on the seat: Starter plans and View/Collab seats get a few
 * Tier 1 calls per month, Dev/Full seats on paid plans get per-minute limits.
 */

import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_BASE = "https://api.figma.com/v1";
const MAX_RETRY_WAIT_SECONDS = 30;

export class FigmaRestError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryAfterSeconds?: number
  ) {
    super(message);
  }
}

export interface ParsedFigmaUrl {
  fileKey: string;
  nodeId?: string;
  kind?: string;
  branchKey?: string;
  fileName?: string;
}

/** Private per-user config written by `scripts/install.mjs --save-pat`. */
export const USER_CONFIG_PATH = path.join(os.homedir(), ".figma-mcp-unified", "config.json");

/**
 * Reads the personal access token from the environment, or from
 * ~/.figma-mcp-unified/config.json so GUI apps (which don't inherit shell
 * variables) can use it without copying the token into every client config.
 */
export function readFigmaToken(): string | undefined {
  const fromEnv =
    process.env.FIGMA_PAT ?? process.env.FIGMA_ACCESS_TOKEN ?? process.env.FIGMA_API_KEY ?? "";
  if (fromEnv.trim()) return fromEnv.trim();
  try {
    const cfg = JSON.parse(readFileSync(USER_CONFIG_PATH, "utf8")) as { figmaPat?: string };
    return cfg.figmaPat?.trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Parses a Figma URL (design, file, board, proto, slides, make) into a file key
 * and node id. Node ids in URLs use hyphens ("12-34"); the API uses colons.
 * Branch URLs (/design/<key>/branch/<branchKey>/...) resolve to the branch key.
 */
export function parseFigmaUrl(input: string): ParsedFigmaUrl | undefined {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return undefined;
  }
  if (!/(^|\.)figma\.com$/.test(url.hostname)) return undefined;
  const parts = url.pathname.split("/").filter(Boolean);
  const kinds = ["design", "file", "board", "proto", "slides", "make", "deck"];
  const idx = parts.findIndex((p) => kinds.includes(p));
  if (idx === -1 || !parts[idx + 1]) return undefined;
  const result: ParsedFigmaUrl = { kind: parts[idx], fileKey: parts[idx + 1] };
  if (parts[idx + 2] === "branch" && parts[idx + 3]) {
    result.branchKey = parts[idx + 3];
    result.fileKey = parts[idx + 3];
    if (parts[idx + 4]) result.fileName = decodeURIComponent(parts[idx + 4]);
  } else if (parts[idx + 2]) {
    result.fileName = decodeURIComponent(parts[idx + 2]);
  }
  const nodeId = url.searchParams.get("node-id");
  if (nodeId) result.nodeId = nodeId.replace(/-/g, ":");
  return result;
}

/** Accepts a bare file key or any Figma URL and returns the file key (plus node id if present). */
export function resolveFileRef(ref: string): ParsedFigmaUrl {
  const parsed = parseFigmaUrl(ref);
  if (parsed) return parsed;
  const key = ref.trim();
  if (!/^[A-Za-z0-9]{10,}$/.test(key)) {
    throw new Error(
      `"${ref}" is not a Figma file key or URL. Pass a URL like https://www.figma.com/design/<fileKey>/... or the key itself.`
    );
  }
  return { fileKey: key };
}

export class FigmaRestClient {
  constructor(
    private token: string,
    private base: string = process.env.FIGMA_API_BASE ?? DEFAULT_BASE
  ) {}

  private async request<T>(
    path: string,
    init: { method?: string; body?: unknown; query?: Record<string, unknown> } = {}
  ): Promise<T> {
    const url = new URL(/^https?:\/\//.test(path) ? path : this.base + path);
    for (const [k, v] of Object.entries(init.query ?? {})) {
      if (v === undefined || v === null || v === "") continue;
      url.searchParams.set(k, Array.isArray(v) ? v.join(",") : String(v));
    }
    for (let attempt = 0; ; attempt++) {
      const resp = await fetch(url, {
        method: init.method ?? "GET",
        headers: {
          "X-Figma-Token": this.token,
          ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(60_000),
      });
      if (resp.status === 429) {
        const retryAfter = Number(resp.headers.get("retry-after") ?? "0");
        if (attempt < 2 && retryAfter > 0 && retryAfter <= MAX_RETRY_WAIT_SECONDS) {
          await new Promise((r) => setTimeout(r, retryAfter * 1000));
          continue;
        }
        const planHint = resp.headers.get("x-figma-plan-tier");
        throw new FigmaRestError(
          `Figma REST rate limit reached${planHint ? ` (plan tier: ${planHint})` : ""}` +
            (retryAfter ? `; retry after ${retryAfter}s` : "") +
            ". Starter plans and View/Collab seats get very few REST calls per month — use the desktop plugin bridge or the official Figma MCP server instead.",
          429,
          retryAfter || undefined
        );
      }
      const text = await resp.text();
      let json: unknown;
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        json = { raw: text };
      }
      if (!resp.ok) {
        const msg =
          (json as { err?: string; message?: string }).err ??
          (json as { message?: string }).message ??
          text.slice(0, 300);
        const hint =
          resp.status === 403
            ? " Check that the token has the needed scopes (file_content:read, file_comments:write, file_variables:read) and access to this file."
            : resp.status === 404
              ? " Check the file key; branch files use the branch key."
              : "";
        throw new FigmaRestError(`Figma REST ${resp.status}: ${msg}.${hint}`, resp.status);
      }
      return json as T;
    }
  }

  me() {
    return this.request<{ id: string; handle: string; img_url?: string }>("/me");
  }

  getFile(fileKey: string, opts: { depth?: number; ids?: string[]; geometry?: boolean; version?: string } = {}) {
    return this.request<Record<string, unknown>>(`/files/${fileKey}`, {
      query: { depth: opts.depth, ids: opts.ids, geometry: opts.geometry ? "paths" : undefined, version: opts.version },
    });
  }

  getNodes(fileKey: string, ids: string[], opts: { depth?: number; geometry?: boolean } = {}) {
    return this.request<Record<string, unknown>>(`/files/${fileKey}/nodes`, {
      query: { ids, depth: opts.depth, geometry: opts.geometry ? "paths" : undefined },
    });
  }

  getImages(
    fileKey: string,
    ids: string[],
    opts: { format?: string; scale?: number; svgIncludeId?: boolean } = {}
  ) {
    return this.request<{ err?: string; images: Record<string, string | null> }>(
      `/images/${fileKey}`,
      {
        query: {
          ids,
          format: (opts.format ?? "png").toLowerCase(),
          scale: opts.scale,
          svg_include_id: opts.svgIncludeId ? "true" : undefined,
        },
      }
    );
  }

  /** Downloads a rendered image URL (from getImages) and returns it as base64. */
  async downloadAsBase64(imageUrl: string): Promise<{ base64: string; mimeType: string }> {
    const u = new URL(imageUrl);
    if (u.protocol !== "https:") throw new Error("Refusing non-https image URL");
    const resp = await fetch(u, { signal: AbortSignal.timeout(60_000) });
    if (!resp.ok) throw new Error(`Image download failed: ${resp.status}`);
    const buf = Buffer.from(await resp.arrayBuffer());
    return {
      base64: buf.toString("base64"),
      mimeType: resp.headers.get("content-type") ?? "image/png",
    };
  }

  getComponents(fileKey: string) {
    return this.request<Record<string, unknown>>(`/files/${fileKey}/components`);
  }

  getComponentSets(fileKey: string) {
    return this.request<Record<string, unknown>>(`/files/${fileKey}/component_sets`);
  }

  getStyles(fileKey: string) {
    return this.request<Record<string, unknown>>(`/files/${fileKey}/styles`);
  }

  getComments(fileKey: string) {
    return this.request<Record<string, unknown>>(`/files/${fileKey}/comments`, {
      query: { as_md: "true" },
    });
  }

  postComment(
    fileKey: string,
    message: string,
    opts: { nodeId?: string; x?: number; y?: number; replyTo?: string } = {}
  ) {
    const body: Record<string, unknown> = { message };
    if (opts.replyTo) body.comment_id = opts.replyTo;
    else if (opts.nodeId)
      body.client_meta = { node_id: opts.nodeId, node_offset: { x: opts.x ?? 0, y: opts.y ?? 0 } };
    else if (opts.x !== undefined && opts.y !== undefined)
      body.client_meta = { x: opts.x, y: opts.y };
    return this.request<Record<string, unknown>>(`/files/${fileKey}/comments`, {
      method: "POST",
      body,
    });
  }

  getVersions(fileKey: string) {
    return this.request<Record<string, unknown>>(`/files/${fileKey}/versions`);
  }

  /** Enterprise plans only (Figma restricts the Variables REST API). */
  getLocalVariables(fileKey: string) {
    return this.request<Record<string, unknown>>(`/files/${fileKey}/variables/local`);
  }

  getProjectFiles(projectId: string) {
    return this.request<Record<string, unknown>>(`/projects/${projectId}/files`);
  }

  getTeamProjects(teamId: string) {
    return this.request<Record<string, unknown>>(`/teams/${teamId}/projects`);
  }

  /**
   * Calls any Figma REST endpoint. apiPath must start with /v1/ or /v2/
   * (e.g. "/v1/files/KEY/dev_resources", "/v2/webhooks").
   */
  api<T = Record<string, unknown>>(
    method: string,
    apiPath: string,
    init: { query?: Record<string, unknown>; body?: unknown } = {}
  ): Promise<T> {
    if (!/^\/v[12]\/[A-Za-z0-9_\-/:.]+$/.test(apiPath)) {
      throw new Error(`Invalid Figma API path "${apiPath}" — it must start with /v1/ or /v2/`);
    }
    const origin = this.base.replace(/\/v1\/?$/, "");
    return this.request<T>(origin + apiPath, { method: method.toUpperCase(), ...init });
  }
}

let cached: FigmaRestClient | null | undefined;

/** Returns a REST client when a token is configured, otherwise null. */
export function getRestClient(): FigmaRestClient | null {
  if (cached !== undefined) return cached;
  const token = readFigmaToken();
  cached = token ? new FigmaRestClient(token) : null;
  return cached;
}

/** Trims a REST document tree to a maximum depth so responses stay small. */
export function pruneTree(node: unknown, maxDepth: number, depth = 0): unknown {
  if (!node || typeof node !== "object") return node;
  const n = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n)) {
    if (k === "children" && Array.isArray(v)) {
      if (depth >= maxDepth) {
        out.childCount = v.length;
      } else {
        out.children = v.map((c) => pruneTree(c, maxDepth, depth + 1));
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}
