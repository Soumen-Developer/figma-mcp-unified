/**
 * figma-mcp-unified tools layered on top of the core bridge tools:
 *  - routing/status across backends (plugin bridge, REST API, Figma Desktop MCP)
 *  - REST tools that work for browser-only files
 *  - Figma Desktop Dev Mode MCP passthrough
 *  - visual check (view_node returns real images to the agent)
 *  - screen builder from one JSON spec with web/mobile device presets
 *  - design-system tools: lint, accessibility, report, tokens, docs, code parity
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Node } from "./node.js";
import { Follower } from "./follower.js";
import { loadImageSourceAsBase64, renderResponse } from "./tools.js";
import { getRestClient, parseFigmaUrl, readFigmaToken, resolveFileRef } from "./backends/rest.js";
import { REST_FALLBACK_TYPES, isNoPluginError, restFallback } from "./backends/rest-fallback.js";
import { desktopMcp } from "./backends/desktop-mcp.js";
import { TOKEN_FORMATS, flattenTokenTree, formatTokens, type LocalVariablesPayload } from "./tokens.js";
import { VERSION } from "./version.js";

type Content =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };
type Result = { content: Content[]; isError?: boolean };

const ok = (data: unknown): Result => ({
  content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data) }],
});
const fail = (err: unknown): Result => ({
  content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
  isError: true,
});

const fileKeyField = z
  .string()
  .optional()
  .describe("Connected file key (see list_files) or a Figma URL. Required when several files are connected.");
const fileRefField = z
  .string()
  .describe("Figma file URL (https://www.figma.com/design/<key>/...) or the file key.");

export const DEVICE_PRESETS: Record<string, { width: number; height: number; kind: string }> = {
  "desktop": { width: 1440, height: 1024, kind: "web" },
  "desktop-hd": { width: 1920, height: 1080, kind: "web" },
  "laptop": { width: 1280, height: 832, kind: "web" },
  "tablet": { width: 834, height: 1194, kind: "web/app" },
  "tablet-landscape": { width: 1194, height: 834, kind: "web/app" },
  "ipad-mini": { width: 744, height: 1133, kind: "app" },
  "iphone": { width: 393, height: 852, kind: "app" },
  "iphone-pro-max": { width: 440, height: 956, kind: "app" },
  "iphone-se": { width: 375, height: 667, kind: "app" },
  "android": { width: 412, height: 917, kind: "app" },
  "android-compact": { width: 360, height: 800, kind: "app" },
  "watch": { width: 205, height: 251, kind: "app" },
  "mobile-web": { width: 390, height: 844, kind: "web" },
};

/** Lists connected plugin files regardless of leader/follower role. */
async function connectedFiles(node: Node, port: number) {
  try {
    const files = node.listConnectedFiles();
    if (files !== undefined) return files;
    return await new Follower(`http://localhost:${port}`).listConnectedFiles();
  } catch {
    return [];
  }
}

/** Walks a build spec and turns image sources (URL, data URL, local path) into base64. */
async function resolveSpecImages(spec: Record<string, unknown>, count = { n: 0 }): Promise<void> {
  const src = (spec.image ?? spec.imageUrl ?? spec.imagePath) as string | undefined;
  if (typeof src === "string" && !spec.imageBase64) {
    if (++count.n > 40) throw new Error("build_screen supports at most 40 images per call");
    spec.imageBase64 = await loadImageSourceAsBase64(src, process.cwd());
    delete spec.image;
    delete spec.imageUrl;
    delete spec.imagePath;
  }
  if (Array.isArray(spec.children)) {
    for (const child of spec.children) {
      if (child && typeof child === "object") await resolveSpecImages(child as Record<string, unknown>, count);
    }
  }
}

function resolveOutputPath(p: string): string {
  return path.isAbsolute(p) ? p : path.resolve(process.cwd(), p);
}

/** Extracts prop names and string-literal options from a React/TS component file. */
function parseCodeProps(source: string): Map<string, string[] | null> {
  const props = new Map<string, string[] | null>();
  const blocks: string[] = [];
  const head = /(?:interface\s+\w*Props\b[^{]*|type\s+\w*Props\s*=\s*(?:[^{;]*&\s*)?)\{/g;
  for (let m = head.exec(source); m; m = head.exec(source)) {
    // Walk to the matching closing brace so one-line and nested types both work.
    let depth = 1;
    let i = head.lastIndex;
    for (; i < source.length && depth; i++) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}") depth--;
    }
    blocks.push(source.slice(head.lastIndex, i - 1));
  }
  for (const block of blocks) {
    // Only top-level members: drop nested object bodies first.
    let flat = "";
    let depth = 0;
    for (const ch of block) {
      if (ch === "{") depth++;
      if (depth === 0) flat += ch;
      if (ch === "}") depth--;
    }
    const memberRe = /(?:^|[;,\n])\s*(?:readonly\s+)?['"]?([A-Za-z_$][\w$-]*)['"]?\??\s*:\s*([^;,\n]+)/g;
    for (let m = memberRe.exec(flat); m; m = memberRe.exec(flat)) {
      const literals = [...m[2].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
      props.set(m[1], literals.length ? literals : null);
    }
  }
  return props;
}

const norm = (s: string) => s.replace(/#[\d:]+$/, "").replace(/[^a-z0-9]/gi, "").toLowerCase();

interface ComponentInfo {
  id: string;
  name: string;
  type: string;
  description?: string;
  documentationLinks?: Array<{ uri: string }>;
  key?: string;
  width?: number;
  height?: number;
  properties: Array<{ name: string; type: string; defaultValue?: unknown; options?: string[] }>;
  variants?: string[];
  boundVariables?: string[];
}

function componentDoc(info: ComponentInfo): string {
  const lines = [`# ${info.name}`, ""];
  if (info.description) lines.push(info.description, "");
  lines.push(`- Type: ${info.type}`, `- Node ID: \`${info.id}\``);
  if (info.key) lines.push(`- Component key: \`${info.key}\``);
  if (info.width && info.height) lines.push(`- Size: ${Math.round(info.width)}×${Math.round(info.height)}`);
  for (const link of info.documentationLinks ?? []) lines.push(`- Docs: ${link.uri}`);
  lines.push("");
  if (info.properties.length) {
    lines.push("## Properties", "", "| Property | Type | Default | Options |", "|---|---|---|---|");
    for (const p of info.properties) {
      lines.push(
        `| ${p.name.replace(/#[\d:]+$/, "")} | ${p.type} | ${p.defaultValue === undefined ? "" : String(p.defaultValue)} | ${(p.options ?? []).join(", ")} |`
      );
    }
    lines.push("");
  }
  if (info.variants?.length) {
    lines.push(`## Variants (${info.variants.length})`, "", ...info.variants.map((v) => `- ${v}`), "");
  }
  if (info.boundVariables?.length) {
    lines.push("## Tokens used", "", ...info.boundVariables.map((v) => `- \`${v}\``), "");
  }
  return lines.join("\n");
}

export function registerUnifiedTools(server: McpServer, node: Node, port: number): void {
  // Answer read requests from the REST API when no plugin is connected.
  node.setFallback(async (err, type, nodeIds, params, fileKey) => {
    if (!isNoPluginError(err)) return undefined;
    const viaRest = await restFallback(type, nodeIds, params, fileKey);
    if (viaRest) return viaRest;
    const base = err instanceof Error ? err.message : String(err);
    const tips = [
      "Open the file in Figma Desktop and run Plugins → Development → Figma MCP Unified.",
    ];
    if (REST_FALLBACK_TYPES.has(type)) {
      tips.push(
        getRestClient()
          ? "Or pass the file's Figma URL as fileKey to read it through the REST API."
          : "To read a browser-only file instead, set FIGMA_PAT and pass the file's URL as fileKey."
      );
    } else {
      tips.push("To edit a file that is only open in the browser, use the official Figma MCP server (use_figma).");
    }
    throw new Error(`${base} ${tips.join(" ")}`);
  });

  const send = (type: string, nodeIds?: string[], params?: Record<string, unknown>, fileKey?: string) =>
    renderResponse(() => node.sendWithParams(type, nodeIds, params, fileKey));

  // ---------------------------------------------------------------- status
  server.tool(
    "figma_status",
    "Start here. Reports which Figma backends are available right now and which to use: the plugin bridge (full read/write, Figma Desktop), the REST API (read any file incl. browser-only, needs FIGMA_PAT), Figma Desktop's built-in Dev Mode MCP (code-ready design context), and the official remote Figma MCP (read/write from the browser, registered separately as 'figma').",
    {},
    async (): Promise<Result> => {
      const files = await connectedFiles(node, port);
      const rest = getRestClient();
      let restInfo: Record<string, unknown> = { configured: false, hint: "Set FIGMA_PAT to read browser-only files." };
      if (rest) {
        try {
          const me = await rest.me();
          restInfo = { configured: true, user: me.handle };
        } catch (e) {
          restInfo = { configured: true, error: e instanceof Error ? e.message : String(e) };
        }
      }
      let desktop: Record<string, unknown> = { endpoint: desktopMcp.endpoint, reachable: false };
      try {
        const tools = await desktopMcp.listTools();
        desktop = { endpoint: desktopMcp.endpoint, reachable: true, tools: tools.map((t) => t.name) };
      } catch (e) {
        desktop.hint = e instanceof Error ? e.message : String(e);
      }
      return ok({
        server: "figma-mcp-unified",
        version: VERSION,
        role: node.roleName,
        bridgePort: port,
        plugin: {
          connectedFiles: files,
          writeAccess: files.length > 0,
          hint: files.length
            ? "Use the bridge tools (create_*, set_*, build_screen, ...) for these files."
            : "No plugin connected. In Figma Desktop: Plugins → Development → Figma MCP Unified.",
        },
        rest: restInfo,
        desktopDevModeMcp: desktop,
        officialRemoteMcp: {
          url: "https://mcp.figma.com/mcp",
          use: "For files open only in the browser (or on Linux) that need edits: use the official server's use_figma / generate_figma_design tools if your client has it registered.",
        },
        runScriptEnabled: process.env.FIGMA_BRIDGE_ENABLE_RUN_SCRIPT === "1",
        routing: [
          "Edit/create → plugin bridge if the file is connected, else official remote MCP.",
          "Read → plugin bridge; if not connected, pass a Figma URL as fileKey and the REST API answers.",
          "Design-to-code → get_code_context (Figma Desktop) or get_design_context (bridge).",
        ],
      });
    }
  );

  server.tool(
    "parse_figma_url",
    "Split a Figma URL into fileKey and nodeId (converts 12-34 to 12:34). Handles design, file, board, proto, slides and branch URLs.",
    { url: z.string() },
    async ({ url }): Promise<Result> => {
      const parsed = parseFigmaUrl(url);
      return parsed ? ok(parsed) : fail(`Not a Figma file URL: ${url}`);
    }
  );

  // ---------------------------------------------------------------- REST
  const withRest = async (fn: (rest: NonNullable<ReturnType<typeof getRestClient>>) => Promise<unknown>) => {
    const rest = getRestClient();
    if (!rest) {
      return fail(
        "REST API not configured. Create a personal access token in Figma (Settings → Security → Personal access tokens) and set FIGMA_PAT in this MCP server's environment."
      );
    }
    try {
      return ok(await fn(rest));
    } catch (e) {
      return fail(e);
    }
  };

  server.tool(
    "rest_get_file",
    "REST: read a file's document tree (any file the token can access, including browser-only files). Use depth to keep it small (1 = pages, 2 = top-level frames).",
    {
      file: fileRefField,
      depth: z.number().int().min(1).max(20).optional(),
      nodeIds: z.array(z.string()).optional().describe("Limit to these node ids"),
      version: z.string().optional().describe("Read an older version (id from rest_get_versions)"),
    },
    async ({ file, depth, nodeIds, version }) =>
      withRest(async (rest) => {
        const { fileKey } = resolveFileRef(file);
        return rest.getFile(fileKey, { depth: depth ?? 2, ids: nodeIds, version });
      })
  );

  server.tool(
    "rest_get_nodes",
    "REST: read specific nodes (with full styling) by id. A URL with ?node-id= is enough on its own.",
    {
      file: fileRefField,
      nodeIds: z.array(z.string()).optional(),
      depth: z.number().int().min(1).max(20).optional(),
    },
    async ({ file, nodeIds, depth }) =>
      withRest(async (rest) => {
        const ref = resolveFileRef(file);
        const ids = nodeIds?.length ? nodeIds : ref.nodeId ? [ref.nodeId] : [];
        if (!ids.length) throw new Error("Pass nodeIds or a URL with ?node-id=");
        return rest.getNodes(ref.fileKey, ids, { depth });
      })
  );

  server.tool(
    "rest_export_images",
    "REST: render nodes to PNG/JPG/SVG/PDF. Returns image URLs, saves files when outputDir is set, and returns PNG/JPG inline (so you can see them) when inline is true.",
    {
      file: fileRefField,
      nodeIds: z.array(z.string()).optional(),
      format: z.enum(["png", "jpg", "svg", "pdf"]).optional(),
      scale: z.number().min(0.01).max(4).optional(),
      outputDir: z.string().optional(),
      inline: z.boolean().optional(),
    },
    async ({ file, nodeIds, format, scale, outputDir, inline }): Promise<Result> => {
      const rest = getRestClient();
      if (!rest) return fail("REST API not configured (set FIGMA_PAT).");
      try {
        const ref = resolveFileRef(file);
        const ids = nodeIds?.length ? nodeIds : ref.nodeId ? [ref.nodeId] : [];
        if (!ids.length) throw new Error("Pass nodeIds or a URL with ?node-id=");
        const fmt = format ?? "png";
        const res = await rest.getImages(ref.fileKey, ids, { format: fmt, scale });
        const content: Content[] = [];
        const saved: string[] = [];
        for (const [id, url] of Object.entries(res.images ?? {})) {
          if (!url) continue;
          if (outputDir || (inline && (fmt === "png" || fmt === "jpg"))) {
            const img = await rest.downloadAsBase64(url);
            if (outputDir) {
              const dir = resolveOutputPath(outputDir);
              await mkdir(dir, { recursive: true });
              const out = path.join(dir, `${id.replace(/[:;]/g, "-")}.${fmt}`);
              await writeFile(out, Buffer.from(img.base64, "base64"));
              saved.push(out);
            }
            if (inline && content.length < 4 && (fmt === "png" || fmt === "jpg")) {
              content.push({ type: "image", data: img.base64, mimeType: fmt === "png" ? "image/png" : "image/jpeg" });
            }
          }
        }
        content.unshift({ type: "text", text: JSON.stringify({ images: res.images, saved }) });
        return { content };
      } catch (e) {
        return fail(e);
      }
    }
  );

  server.tool(
    "rest_get_components",
    "REST: list published/local components and component sets in a file (names, keys, descriptions).",
    { file: fileRefField },
    async ({ file }) =>
      withRest(async (rest) => {
        const { fileKey } = resolveFileRef(file);
        const [components, componentSets] = await Promise.all([rest.getComponents(fileKey), rest.getComponentSets(fileKey)]);
        return { components: components.meta, componentSets: componentSets.meta };
      })
  );

  server.tool(
    "rest_get_styles",
    "REST: list the file's published styles (colors, text, effects, grids).",
    { file: fileRefField },
    async ({ file }) => withRest((rest) => rest.getStyles(resolveFileRef(file).fileKey))
  );

  server.tool(
    "rest_get_variables",
    "REST: read local variables (design tokens). Figma only allows this on Enterprise plans; otherwise use get_variable_defs or export_tokens through the plugin.",
    { file: fileRefField },
    async ({ file }) => withRest((rest) => rest.getLocalVariables(resolveFileRef(file).fileKey))
  );

  server.tool(
    "rest_get_comments",
    "REST: read all comments on a file (works for browser-only files).",
    { file: fileRefField },
    async ({ file }) => withRest((rest) => rest.getComments(resolveFileRef(file).fileKey))
  );

  server.tool(
    "rest_post_comment",
    "REST: post a comment on a file, pinned to a node (nodeId) or canvas point, or reply to a comment (replyTo). Visible to everyone with access to the file.",
    {
      file: fileRefField,
      message: z.string().min(1),
      nodeId: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      replyTo: z.string().optional().describe("Comment id to reply to"),
    },
    async ({ file, message, nodeId, x, y, replyTo }) =>
      withRest(async (rest) => {
        const ref = resolveFileRef(file);
        return rest.postComment(ref.fileKey, message, { nodeId: nodeId ?? ref.nodeId, x, y, replyTo });
      })
  );

  server.tool(
    "rest_get_versions",
    "REST: list a file's version history.",
    { file: fileRefField },
    async ({ file }) => withRest((rest) => rest.getVersions(resolveFileRef(file).fileKey))
  );

  server.tool(
    "rest_list_files",
    "REST: list files in a project (projectId) or projects in a team (teamId). Ids come from Figma URLs: /files/team/<teamId>/... and /files/project/<projectId>/...",
    { projectId: z.string().optional(), teamId: z.string().optional() },
    async ({ projectId, teamId }) =>
      withRest(async (rest) => {
        if (projectId) return rest.getProjectFiles(projectId);
        if (teamId) return rest.getTeamProjects(teamId);
        throw new Error("Pass projectId or teamId");
      })
  );

  // ---------------------------------------------------------------- Figma Desktop Dev Mode MCP
  server.tool(
    "get_code_context",
    "Figma Desktop's Dev Mode MCP: code-ready context (layout, styles, tokens, assets) for a node or the current selection — the best input for writing UI code. Needs Figma Desktop with the Dev Mode MCP server enabled. Optional clientLanguages/clientFrameworks e.g. 'typescript', 'react'.",
    {
      nodeId: z.string().optional().describe("Node id like 12:34; defaults to the selection"),
      clientLanguages: z.string().optional(),
      clientFrameworks: z.string().optional(),
    },
    async (args): Promise<Result> => {
      try {
        const res = await desktopMcp.callTool("get_design_context", args as Record<string, unknown>);
        return res as Result;
      } catch (e) {
        return fail(e);
      }
    }
  );

  server.tool(
    "desktop_mcp_tools",
    "List the tools offered by Figma Desktop's built-in Dev Mode MCP server (call them with desktop_mcp_call).",
    {},
    async (): Promise<Result> => {
      try {
        return ok(await desktopMcp.listTools());
      } catch (e) {
        return fail(e);
      }
    }
  );

  server.tool(
    "desktop_mcp_call",
    "Call any tool on Figma Desktop's built-in Dev Mode MCP server (e.g. get_design_context, get_variable_defs, get_screenshot, get_metadata, get_figjam).",
    { tool: z.string(), arguments: z.record(z.unknown()).optional() },
    async ({ tool, arguments: args }): Promise<Result> => {
      try {
        return (await desktopMcp.callTool(tool, args ?? {})) as Result;
      } catch (e) {
        return fail(e);
      }
    }
  );

  // ---------------------------------------------------------------- visual check
  server.tool(
    "view_node",
    "Render nodes (or the selection) and return them as images you can look at — use after creating or editing a design to check the result. Falls back to the REST API for browser-only files (pass a URL as fileKey).",
    {
      nodeIds: z.array(z.string()).max(4).optional(),
      scale: z.number().min(0.1).max(2).optional().describe("Default 1; use 0.5 for large frames"),
      fileKey: fileKeyField,
    },
    async ({ nodeIds, scale, fileKey }): Promise<Result> => {
      try {
        const resp = await node.sendWithParams("get_screenshot", nodeIds, { format: "PNG", scale: scale ?? 1 }, fileKey);
        if (resp.error) return fail(resp.error);
        const data = resp.data as { exports?: Array<{ nodeId: string; nodeName?: string; base64?: string; width?: number; height?: number; error?: string }> };
        const exportsList = data.exports ?? [];
        const content: Content[] = [
          {
            type: "text",
            text: JSON.stringify(exportsList.map(({ base64: _b, ...rest }) => rest)),
          },
        ];
        for (const e of exportsList.slice(0, 4)) {
          if (e.base64) content.push({ type: "image", data: e.base64, mimeType: "image/png" });
        }
        return { content };
      } catch (e) {
        return fail(e);
      }
    }
  );

  // ---------------------------------------------------------------- creation
  server.tool(
    "build_screen",
    [
      "Build a whole screen or component in ONE call from a JSON spec tree (much faster and more reliable than dozens of create_* calls). Then call view_node on the returned rootId to check it.",
      `Root 'preset' sets the size: ${Object.entries(DEVICE_PRESETS)
        .map(([k, v]) => `${k} ${v.width}×${v.height}`)
        .join(", ")}.`,
      "Node spec fields: type (FRAME|TEXT|RECTANGLE|ELLIPSE|LINE|SVG|IMAGE|INSTANCE|COMPONENT), name, key (your own id, returned in the id map), x, y, width, height, children[].",
      "Style: fill ('#RRGGBB[AA]', {r,g,b,a} 0-1, or null), fillVariable (local variable name to bind), fillStyle (paint style name), stroke, strokeWeight, strokeAlign, radius (number or [tl,tr,br,bl]), opacity, visible, clip, shadow ('sm'|'md'|'lg'|'xl' or {color,x,y,blur,spread}), blur, rotation.",
      "Auto layout: layout {mode: HORIZONTAL|VERTICAL|NONE, gap, padding (n | [v,h] | [t,r,b,l]), align: MIN|CENTER|MAX|SPACE_BETWEEN, crossAlign: MIN|CENTER|MAX|BASELINE, wrap}. Child sizing: sizing {horizontal, vertical: FIXED|HUG|FILL}, absolute: true.",
      "Text: text, fontFamily (default Inter), fontWeight (100-900) or fontStyle, fontSize, lineHeight (px or 'auto' or '150%'), letterSpacing, textAlign, color, textStyle (style name), textCase, textDecoration.",
      "SVG: svg (markup). IMAGE: image (https URL, data URL, or path inside the working dir), scaleMode FILL|FIT|CROP|TILE.",
      "INSTANCE: componentId (local) or componentKey (library), variant {Prop: Value}, textOverrides {layerName: text}.",
    ].join(" "),
    {
      spec: z.object({}).passthrough().describe("Root node spec (usually a FRAME with preset and children)"),
      preset: z.enum(Object.keys(DEVICE_PRESETS) as [string, ...string[]]).optional(),
      parentId: z.string().optional().describe("Put the result inside this frame/section instead of on the page"),
      x: z.number().optional(),
      y: z.number().optional(),
      select: z.boolean().optional().describe("Select and zoom to the result (default true)"),
      fileKey: fileKeyField,
    },
    async ({ spec, preset, parentId, x, y, select, fileKey }): Promise<Result> => {
      try {
        const root = JSON.parse(JSON.stringify(spec)) as Record<string, unknown>;
        const presetName = preset ?? (typeof root.preset === "string" ? root.preset : undefined);
        if (presetName) {
          const p = DEVICE_PRESETS[presetName];
          if (!p) throw new Error(`Unknown preset "${presetName}"`);
          root.width ??= p.width;
          root.height ??= p.height;
          root.type ??= "FRAME";
          root.name ??= `${presetName} screen`;
        }
        delete root.preset;
        await resolveSpecImages(root);
        return send("build_from_spec", undefined, { spec: root, parentId, x, y, select: select ?? true }, fileKey);
      } catch (e) {
        return fail(e);
      }
    }
  );

  server.tool(
    "list_fonts",
    "List fonts available in Figma (filter by family name). Use before build_screen/set_text_properties when picking a font other than Inter.",
    { query: z.string().optional(), limit: z.number().int().min(1).max(500).optional(), fileKey: fileKeyField },
    async ({ query, limit, fileKey }) => send("list_fonts", undefined, { query, limit: limit ?? 100 }, fileKey)
  );

  server.tool(
    "list_components",
    "List local components and component sets (id, key, name, variant properties) so designs can reuse the design system via build_screen INSTANCE nodes or create_instance. Scans all pages when allPages is true.",
    { query: z.string().optional(), allPages: z.boolean().optional(), limit: z.number().int().min(1).max(1000).optional(), fileKey: fileKeyField },
    async ({ query, allPages, limit, fileKey }) =>
      send("list_components", undefined, { query, allPages: allPages ?? true, limit: limit ?? 200 }, fileKey)
  );

  server.tool(
    "create_instance",
    "Place an instance of a component (local componentId, or library componentKey), optionally choosing variant values and overriding text layers by name.",
    {
      componentId: z.string().optional(),
      componentKey: z.string().optional(),
      parentId: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      variant: z.record(z.string()).optional(),
      textOverrides: z.record(z.string()).optional(),
      name: z.string().optional(),
      fileKey: fileKeyField,
    },
    async ({ fileKey, ...params }) => send("create_instance", undefined, params, fileKey)
  );

  // ---------------------------------------------------------------- design system
  server.tool(
    "lint_design",
    "Check a frame/page for design-system hygiene: hard-coded colors not bound to variables/styles, text without text styles, default layer names, frames that should use auto layout, off-grid spacing (4px), hidden or empty layers. Defaults to the selection, else the current page.",
    {
      nodeId: z.string().optional(),
      rules: z
        .array(z.enum(["hardcoded-color", "missing-text-style", "default-name", "no-auto-layout", "off-grid-spacing", "hidden-layer", "empty-frame"]))
        .optional(),
      maxIssues: z.number().int().min(1).max(2000).optional(),
      fileKey: fileKeyField,
    },
    async ({ nodeId, rules, maxIssues, fileKey }) =>
      send("lint_design", nodeId ? [nodeId] : undefined, { rules, maxIssues: maxIssues ?? 300 }, fileKey)
  );

  server.tool(
    "audit_accessibility",
    "WCAG check of a frame/page: text contrast against its background (AA/AAA, large-text aware), tiny text, and touch targets smaller than minTouchTarget (default 44, use 48 for Android). Defaults to the selection, else the current page.",
    {
      nodeId: z.string().optional(),
      level: z.enum(["AA", "AAA"]).optional(),
      minTouchTarget: z.number().optional(),
      fileKey: fileKeyField,
    },
    async ({ nodeId, level, minTouchTarget, fileKey }) =>
      send("audit_accessibility", nodeId ? [nodeId] : undefined, { level: level ?? "AA", minTouchTarget: minTouchTarget ?? 44 }, fileKey)
  );

  server.tool(
    "design_system_report",
    "Health report of the file's design system: components and variants, styles, variables and modes, description coverage, how much of the current page uses tokens vs hard-coded values, and a 0-100 score with the top fixes.",
    { allPages: z.boolean().optional(), fileKey: fileKeyField },
    async ({ allPages, fileKey }) => send("design_system_report", undefined, { allPages: allPages ?? true }, fileKey)
  );

  server.tool(
    "export_tokens",
    `Export the file's variables (design tokens) as code. Formats: ${TOKEN_FORMATS.join(", ")}. CSS emits every mode (default on :root, others on [data-theme=...]); other formats use the default mode unless 'mode' is set. Writes to outputPath when given.`,
    {
      format: z.enum(TOKEN_FORMATS),
      collection: z.string().optional(),
      mode: z.string().optional(),
      outputPath: z.string().optional(),
      fileKey: fileKeyField,
    },
    async ({ format, collection, mode, outputPath, fileKey }): Promise<Result> => {
      try {
        const resp = await node.sendWithParams("get_local_variables", undefined, {}, fileKey);
        if (resp.error) return fail(resp.error);
        const code = formatTokens(resp.data as LocalVariablesPayload, format, { collection, mode });
        if (outputPath) {
          const out = resolveOutputPath(outputPath);
          await mkdir(path.dirname(out), { recursive: true });
          await writeFile(out, code);
          return ok({ written: out, bytes: Buffer.byteLength(code) });
        }
        return ok(code);
      } catch (e) {
        return fail(e);
      }
    }
  );

  server.tool(
    "import_tokens",
    "Create or update Figma variables from design tokens: DTCG JSON ({color:{primary:{$type:'color',$value:'#0055FF'}}}), plain nested JSON, or flat {\"color/primary\": \"#0055FF\"}. Aliases like '{color.primary}' become variable aliases. Use 'modes' to set several modes at once ({Light: {...}, Dark: {...}}).",
    {
      collectionName: z.string(),
      tokens: z.record(z.unknown()).optional(),
      tokensPath: z.string().optional().describe("Path to a JSON tokens file (instead of tokens)"),
      modeName: z.string().optional().describe("Mode to write into (default: the collection's first mode)"),
      modes: z.record(z.record(z.unknown())).optional(),
      fileKey: fileKeyField,
    },
    async ({ collectionName, tokens, tokensPath, modeName, modes, fileKey }): Promise<Result> => {
      try {
        let tree = tokens;
        if (!tree && tokensPath) tree = JSON.parse(await readFile(resolveOutputPath(tokensPath), "utf8"));
        const perMode: Record<string, ReturnType<typeof flattenTokenTree>> = {};
        if (modes) {
          for (const [m, t] of Object.entries(modes)) perMode[m] = flattenTokenTree(t as Record<string, unknown>);
        } else if (tree) {
          perMode[modeName ?? ""] = flattenTokenTree(tree as Record<string, unknown>);
        } else {
          throw new Error("Pass tokens, tokensPath or modes");
        }
        return send("import_tokens", undefined, { collectionName, modes: perMode }, fileKey);
      } catch (e) {
        return fail(e);
      }
    }
  );

  server.tool(
    "set_description",
    "Set the description (and optional documentation link) of a component, component set, or style.",
    {
      nodeId: z.string().describe("Component/component set node id, or a style id"),
      description: z.string(),
      documentationLink: z.string().url().optional(),
      fileKey: fileKeyField,
    },
    async ({ nodeId, description, documentationLink, fileKey }) =>
      send("set_description", [nodeId], { description, documentationLink }, fileKey)
  );

  server.tool(
    "generate_component_doc",
    "Write Markdown documentation for a component or component set: description, properties with defaults/options, variants, tokens used. Writes to outputPath when given.",
    { nodeId: z.string(), outputPath: z.string().optional(), fileKey: fileKeyField },
    async ({ nodeId, outputPath, fileKey }): Promise<Result> => {
      try {
        const resp = await node.sendWithParams("get_component_info", [nodeId], {}, fileKey);
        if (resp.error) return fail(resp.error);
        const md = componentDoc(resp.data as ComponentInfo);
        if (outputPath) {
          const out = resolveOutputPath(outputPath);
          await mkdir(path.dirname(out), { recursive: true });
          await writeFile(out, md);
          return ok({ written: out });
        }
        return ok(md);
      } catch (e) {
        return fail(e);
      }
    }
  );

  server.tool(
    "check_design_parity",
    "Compare a Figma component's properties/variants with a code component's props (TypeScript/React interface or type ...Props). Reports props missing on either side and variant options that differ.",
    { nodeId: z.string(), codePath: z.string(), fileKey: fileKeyField },
    async ({ nodeId, codePath, fileKey }): Promise<Result> => {
      try {
        const resp = await node.sendWithParams("get_component_info", [nodeId], {}, fileKey);
        if (resp.error) return fail(resp.error);
        const info = resp.data as ComponentInfo;
        const code = parseCodeProps(await readFile(resolveOutputPath(codePath), "utf8"));
        if (!code.size) return fail(`No "...Props" interface or type found in ${codePath}`);
        const codeByNorm = new Map([...code].map(([k, v]) => [norm(k), { name: k, options: v }]));
        const figmaByNorm = new Map(info.properties.map((p) => [norm(p.name), p]));
        const missingInCode = info.properties.filter((p) => !codeByNorm.has(norm(p.name))).map((p) => p.name.replace(/#[\d:]+$/, ""));
        const missingInFigma = [...code.keys()].filter(
          (k) => !figmaByNorm.has(norm(k)) && !["children", "className", "style", "onClick", "ref", "id"].includes(k)
        );
        const optionMismatches = [];
        for (const p of info.properties) {
          const c = codeByNorm.get(norm(p.name));
          if (!c || !p.options || !c.options) continue;
          const fig = new Set(p.options.map(norm));
          const cod = new Set(c.options.map(norm));
          const onlyFigma = p.options.filter((o) => !cod.has(norm(o)));
          const onlyCode = c.options.filter((o) => !fig.has(norm(o)));
          if (onlyFigma.length || onlyCode.length) optionMismatches.push({ prop: c.name, onlyInFigma: onlyFigma, onlyInCode: onlyCode });
        }
        const total = info.properties.length || 1;
        const matched = info.properties.length - missingInCode.length;
        return ok({
          component: info.name,
          codePath,
          parityScore: Math.round((matched / total) * 100 - optionMismatches.length * 5),
          missingInCode,
          missingInFigma,
          optionMismatches,
        });
      } catch (e) {
        return fail(e);
      }
    }
  );
}

/** Used by figma_status when the plugin is absent but a token exists. */
export function hasRestToken(): boolean {
  return Boolean(readFigmaToken());
}
