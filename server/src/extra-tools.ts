/**
 * figma-mcp-unified extra tools: annotations, component properties, instance
 * overrides, vector/mask ops, image fills and asset download, text batch
 * tools, plugin data, canvas helpers, change tracking, component sets,
 * team-library imports, Figma Slides, FigJam board reading and diagrams
 * (incl. Mermaid), effect/grid styles, color audit/replace, batch rename, CSS
 * and code generation, visual diff, design-system rules, checkpoints, and
 * more Figma REST endpoints (team libraries, webhooks, dev resources,
 * library analytics, version diff, raw API calls).
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Node } from "./node.js";
import { loadImageSourceAsBase64, renderResponse } from "./tools.js";
import { getRestClient, resolveFileRef } from "./backends/rest.js";
import { parseMermaid } from "./mermaid.js";
import { generateCode, pascal, type CodeNode, type Framework, type Styling } from "./codegen.js";
import { decodePng, diffImages, encodePng, isPng, resize } from "./png.js";
import { colorToHex, type LocalVariablesPayload } from "./tokens.js";

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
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
const fileRefField = z.string().describe("Figma file URL (https://www.figma.com/design/<key>/...) or the file key.");
const nodeIdsField = z.array(z.string()).optional().describe("Node ids; defaults to the selection where noted");
const scopeField = z.string().optional().describe("Root node id to search inside; defaults to the selection, else the current page");

const resolvePath = (p: string) => (path.isAbsolute(p) ? p : path.resolve(process.cwd(), p));
const safeName = (s: string) =>
  s
    .replace(/[^\w\- ]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .toLowerCase()
    .slice(0, 60) || "asset";

export function registerExtraTools(server: McpServer, node: Node): void {
  const send = (type: string, nodeIds?: string[], params?: Record<string, unknown>, fileKey?: string) =>
    renderResponse(() => node.sendWithParams(type, nodeIds, params, fileKey));

  /** Calls the plugin and returns its data (throws on plugin errors). */
  const call = async <T = any>(type: string, params?: Record<string, unknown>, fileKey?: string, nodeIds?: string[]): Promise<T> => {
    const resp = await node.sendWithParams(type, nodeIds, params, fileKey);
    if (resp.error) throw new Error(resp.error);
    return resp.data as T;
  };

  /** Registers a tool that forwards its arguments (minus fileKey) to a plugin request. */
  const forward = (name: string, description: string, shape: Record<string, z.ZodTypeAny>, requestType: string) => {
    server.tool(name, description, { ...shape, fileKey: fileKeyField }, async (args: Record<string, unknown>) => {
      const { fileKey, ...params } = args;
      return send(requestType, undefined, params, fileKey as string | undefined);
    });
  };

  // ---------------------------------------------------------------- annotations (Dev Mode)
  forward(
    "get_annotations",
    "Read Dev Mode annotations (notes and pinned properties) on a node and its descendants, plus the file's annotation categories. Defaults to the selection, else the current page.",
    { nodeId: scopeField, includeChildren: z.boolean().optional(), limit: z.number().int().min(1).max(5000).optional() },
    "x_get_annotations"
  );
  forward(
    "set_annotations",
    "Add Dev Mode annotations to layers (one call can annotate many). Each item: nodeId, label (plain) or labelMarkdown, optional properties to pin (width, height, fills, cornerRadius, fontSize, padding, itemSpacing, ...), optional category (label; created if missing, categoryColor yellow|orange|red|pink|violet|blue|teal|green). mode: append (default), replace, or clear.",
    {
      items: z
        .array(
          z.object({
            nodeId: z.string(),
            label: z.string().optional(),
            labelMarkdown: z.string().optional(),
            properties: z.array(z.string()).optional(),
            category: z.string().optional(),
            categoryColor: z.enum(["yellow", "orange", "red", "pink", "violet", "blue", "teal", "green"]).optional(),
          })
        )
        .min(1),
      mode: z.enum(["append", "replace", "clear"]).optional(),
    },
    "x_set_annotations"
  );

  // ---------------------------------------------------------------- component properties
  forward(
    "add_component_property",
    "Add a component property to a component or component set: BOOLEAN (show/hide layers), TEXT (editable label), INSTANCE_SWAP (swappable icon/slot; defaultValue = component id), VARIANT or SLOT. Then use bind_component_property to connect layers to it. Returns the property key (name#id).",
    {
      nodeId: z.string().describe("Component or component set id"),
      name: z.string(),
      type: z.enum(["BOOLEAN", "TEXT", "INSTANCE_SWAP", "VARIANT", "SLOT"]),
      defaultValue: z.union([z.string(), z.boolean()]).optional(),
      preferredValues: z
        .array(z.object({ type: z.enum(["COMPONENT", "COMPONENT_SET"]), key: z.string() }))
        .optional()
        .describe("INSTANCE_SWAP/SLOT preferred components (by key)"),
    },
    "x_add_component_property"
  );
  forward(
    "edit_component_property",
    "Rename a component property or change its default/preferred values. propertyName can omit the #id suffix.",
    {
      nodeId: z.string(),
      propertyName: z.string(),
      name: z.string().optional(),
      defaultValue: z.union([z.string(), z.boolean()]).optional(),
      preferredValues: z.array(z.object({ type: z.enum(["COMPONENT", "COMPONENT_SET"]), key: z.string() })).optional(),
    },
    "x_edit_component_property"
  );
  forward(
    "delete_component_property",
    "Delete a BOOLEAN, TEXT, INSTANCE_SWAP or SLOT component property (variant properties are removed by deleting variants).",
    { nodeId: z.string(), propertyName: z.string() },
    "x_delete_component_property"
  );
  forward(
    "bind_component_property",
    "Connect layers inside a component to a component property: field 'visible' (BOOLEAN), 'characters' (TEXT layer to TEXT property) or 'mainComponent' (nested instance to INSTANCE_SWAP). Pass propertyName null to unbind.",
    {
      nodeIds: z.array(z.string()).min(1).describe("Layers inside the component"),
      field: z.enum(["visible", "characters", "mainComponent"]),
      propertyName: z.string().nullable(),
    },
    "x_bind_component_property"
  );

  // ---------------------------------------------------------------- instances
  forward(
    "get_instance_overrides",
    "Read an instance's main component (id, key, set), its component property values and every overridden sublayer field.",
    { nodeId: z.string().optional(), nodeIds: nodeIdsField },
    "x_get_instance_overrides"
  );
  forward(
    "set_instance_properties",
    "Set component properties on one or more instances: variants ({Size: 'Large'}), booleans, text and instance-swap values. Names can omit the #id suffix.",
    { nodeIds: z.array(z.string()).min(1), properties: z.record(z.union([z.string(), z.boolean()])) },
    "x_set_instance_properties"
  );
  forward(
    "copy_instance_overrides",
    "Copy one instance's overrides (text, fills, visibility, swaps, sizes, component property values) onto other instances of the same component — e.g. propagate a filled-in card to a list of cards.",
    { sourceId: z.string(), targetIds: z.array(z.string()).min(1), includeProperties: z.boolean().optional() },
    "x_copy_instance_overrides"
  );
  forward(
    "reset_instance_overrides",
    "Reset instances back to their main component: clears layer overrides and puts TEXT/BOOLEAN/INSTANCE_SWAP property values back to their defaults (variant choices are kept). keepProperties: true resets layer overrides only.",
    { nodeIds: z.array(z.string()).min(1), keepProperties: z.boolean().optional() },
    "x_reset_instance_overrides"
  );

  // ---------------------------------------------------------------- vector & mask
  forward(
    "outline_stroke",
    "Convert strokes to filled vector outlines (like right-click → Outline stroke). Removes the original unless keepOriginal is true.",
    { nodeIds: z.array(z.string()).min(1), keepOriginal: z.boolean().optional() },
    "x_outline_stroke"
  );
  forward(
    "set_mask",
    "Turn layers into masks (or back). A mask clips the sibling layers above it, so group it with the content it should clip. maskType: ALPHA (default), VECTOR or LUMINANCE.",
    { nodeIds: z.array(z.string()).min(1), isMask: z.boolean().optional(), maskType: z.enum(["ALPHA", "VECTOR", "LUMINANCE"]).optional() },
    "x_set_mask"
  );

  // ---------------------------------------------------------------- images & assets
  server.tool(
    "set_image_fill",
    "Fill existing layers with an image (https URL, data URL, or a file inside the working directory). scaleMode FILL|FIT|CROP|TILE; mode replace (default) or append to existing fills.",
    {
      nodeIds: z.array(z.string()).min(1),
      image: z.string(),
      scaleMode: z.enum(["FILL", "FIT", "CROP", "TILE"]).optional(),
      mode: z.enum(["replace", "append"]).optional(),
      opacity: z.number().min(0).max(1).optional(),
      fileKey: fileKeyField,
    },
    async ({ nodeIds, image, scaleMode, mode, opacity, fileKey }): Promise<Result> => {
      try {
        const imageBase64 = await loadImageSourceAsBase64(image, process.cwd());
        return send("x_set_image_fill", undefined, { nodeIds, imageBase64, scaleMode, mode, opacity }, fileKey);
      } catch (e) {
        return fail(e);
      }
    }
  );

  server.tool(
    "download_assets",
    "Save a design's assets to disk for implementation: the ORIGINAL images behind image fills (png/jpg/gif/webp) and icons/logos/vectors as SVG (or PNG). Scans a node (default: selection, else page); exportNodeIds exports exactly those layers instead of auto-detected icons. Returns the written paths.",
    {
      nodeId: scopeField,
      outputDir: z.string().describe("Folder to write into (created if missing)"),
      images: z.boolean().optional().describe("Include image fills (default true)"),
      vectors: z.boolean().optional().describe("Include icons/vectors (default true)"),
      vectorFormat: z.enum(["SVG", "PNG"]).optional(),
      scale: z.number().min(0.5).max(4).optional().describe("PNG scale for vectors (default 2)"),
      exportNodeIds: z.array(z.string()).optional(),
      nameBy: z.enum(["name", "hash"]).optional().describe("File names from layer names (default) or image hashes"),
      maxAssets: z.number().int().min(1).max(500).optional(),
      fileKey: fileKeyField,
    },
    async ({ nodeId, outputDir, nameBy, fileKey, ...rest }): Promise<Result> => {
      try {
        const data = await call<{ assets: any[]; skipped: string[]; totalBytes: number }>(
          "x_collect_assets",
          { nodeId, ...rest },
          fileKey
        );
        const dir = resolvePath(outputDir);
        await mkdir(dir, { recursive: true });
        const names = new Set<string>();
        const written: any[] = [];
        for (const a of data.assets) {
          let base = nameBy === "hash" && a.imageHash ? a.imageHash : safeName(a.name ?? a.kind);
          let file = `${base}.${a.ext}`;
          for (let i = 2; names.has(file); i++) file = `${base}-${i}.${a.ext}`;
          names.add(file);
          const out = path.join(dir, file);
          await writeFile(out, a.svg !== undefined ? a.svg : Buffer.from(a.base64, "base64"));
          written.push({ file: out, kind: a.kind, nodeIds: a.nodeIds, imageHash: a.imageHash });
          base = "";
        }
        return ok({ outputDir: dir, written, skipped: data.skipped, totalBytes: data.totalBytes });
      } catch (e) {
        return fail(e);
      }
    }
  );

  // ---------------------------------------------------------------- text
  forward(
    "scan_text_nodes",
    "List every text layer under a node (default: selection, else page) with its content, font, size and layer path — use before bulk copy edits, translation or content audits.",
    { nodeId: scopeField, limit: z.number().int().min(1).max(5000).optional(), includeHidden: z.boolean().optional(), maxChars: z.number().int().optional() },
    "x_scan_text_nodes"
  );
  forward(
    "set_text_contents",
    "Set the text of many layers in one call (TEXT nodes, FigJam stickies/shapes). Fonts are loaded automatically; each item reports ok/error.",
    { items: z.array(z.object({ nodeId: z.string(), text: z.string() })).min(1) },
    "x_set_text_contents"
  );
  forward(
    "find_replace_text",
    "Find and replace text across all text layers under a node (default: selection, else page), keeping each layer's styling. Supports regex ($1 groups), case sensitivity, whole words and dryRun to preview.",
    {
      nodeId: scopeField,
      find: z.string(),
      replace: z.string(),
      regex: z.boolean().optional(),
      caseSensitive: z.boolean().optional(),
      wholeWord: z.boolean().optional(),
      dryRun: z.boolean().optional(),
      limit: z.number().int().optional(),
    },
    "x_find_replace_text"
  );
  forward(
    "style_text_range",
    "Style part of a text layer (mixed styles): by character range (start/end) or every occurrence of 'match'. Style fields: fontFamily, fontStyle or fontWeight (+italic), fontSize, color, colorVariable, textStyle (name/id), textDecoration (UNDERLINE|STRIKETHROUGH|NONE), textCase, letterSpacing, lineHeight (px, '150%' or 'auto'), hyperlink (URL or null).",
    {
      nodeId: z.string(),
      start: z.number().int().min(0).optional(),
      end: z.number().int().min(1).optional(),
      match: z.string().optional(),
      matchAll: z.boolean().optional(),
      caseSensitive: z.boolean().optional(),
      style: z.object({}).passthrough(),
    },
    "x_style_text_range"
  );

  // ---------------------------------------------------------------- plugin data
  forward(
    "get_plugin_data",
    "Read metadata stored on a layer: shared plugin data (default namespace 'mcpunified', readable by other plugins) or this plugin's private data. Omit key to list all keys.",
    { nodeId: z.string(), key: z.string().optional(), scope: z.enum(["shared", "private"]).optional(), namespace: z.string().optional() },
    "x_get_plugin_data"
  );
  forward(
    "set_plugin_data",
    "Store metadata on layers (e.g. code component path, ticket id, review status). Values are strings (objects are JSON-encoded); an empty value deletes the key.",
    {
      nodeIds: z.array(z.string()).min(1),
      key: z.string(),
      value: z.unknown(),
      scope: z.enum(["shared", "private"]).optional(),
      namespace: z.string().optional(),
    },
    "x_set_plugin_data"
  );

  // ---------------------------------------------------------------- canvas helpers
  forward(
    "find_free_space",
    "Find an empty spot on the page (or inside parentId) to the right of or below everything already there, so new frames never overlap existing work. Returns x, y and the occupied bounds.",
    { parentId: z.string().optional(), margin: z.number().optional(), direction: z.enum(["right", "below"]).optional() },
    "x_find_free_space"
  );
  forward("get_viewport", "Current page, selection, viewport center, zoom and visible bounds.", {}, "x_get_viewport");
  forward(
    "notify",
    "Show a short toast message in the Figma window (e.g. to tell the designer what you changed).",
    { message: z.string(), timeout: z.number().optional(), error: z.boolean().optional() },
    "x_notify"
  );
  forward(
    "get_document_changes",
    "What changed in the file since the plugin started (or since a cursor): created, deleted and edited layers with the properties that changed and whether the change was LOCAL (this user/agent) or REMOTE (collaborators). Pass the returned cursor as since next time.",
    { since: z.number().int().optional(), origin: z.enum(["LOCAL", "REMOTE"]).optional(), collapse: z.boolean().optional(), limit: z.number().int().optional() },
    "x_get_document_changes"
  );
  forward(
    "checkpoint",
    "Safety net for risky edits. action create: snapshot a layer onto an 'MCP checkpoints' page; list: show snapshots; restore: put a snapshot back where the layer was (replaceCurrent: true swaps out the current version); delete: remove a snapshot.",
    {
      action: z.enum(["create", "list", "restore", "delete"]),
      nodeId: z.string().optional().describe("Layer to snapshot (create)"),
      checkpointId: z.string().optional().describe("Snapshot id (restore/delete)"),
      label: z.string().optional(),
      replaceCurrent: z.boolean().optional(),
    },
    "x_checkpoint"
  );

  // ---------------------------------------------------------------- components
  forward(
    "arrange_component_set",
    "Lay out a component set's variants in a tidy grid: one property's values as columns (columnProperty, default the last property) and the other combinations as rows, with gap/padding.",
    { nodeId: z.string(), columnProperty: z.string().optional(), gap: z.number().optional(), padding: z.number().optional() },
    "x_arrange_component_set"
  );
  forward(
    "find_instances",
    "Find every instance of a local component (or all variants of a component set, or the main component of an instance) across the file, with page and parent.",
    { nodeId: z.string(), limit: z.number().int().optional() },
    "x_find_instances"
  );

  // ---------------------------------------------------------------- team library
  forward(
    "list_library_variables",
    "List variable collections from enabled team libraries; pass collectionKey to list its variables (keys for import_library_variable).",
    { collectionKey: z.string().optional(), query: z.string().optional() },
    "x_list_library_variables"
  );
  forward(
    "import_library_variable",
    "Import library variables by key so they can be bound in this file (returns local ids).",
    { keys: z.array(z.string()).min(1) },
    "x_import_library_variable"
  );
  forward(
    "import_library_style",
    "Import published library styles (paint, text, effect, grid) by key so they can be applied in this file.",
    { keys: z.array(z.string()).min(1) },
    "x_import_library_style"
  );

  // ---------------------------------------------------------------- Figma Slides
  forward("list_slides", "Figma Slides: list the slide grid (rows of slides), the focused slide and the view mode.", {}, "x_list_slides");
  forward(
    "create_slide",
    "Figma Slides: add a slide (optionally at row/col, or in a new row). Then build its content with build_screen using the slide id as parentId.",
    { row: z.number().int().min(0).optional(), col: z.number().int().min(0).optional(), newRow: z.boolean().optional(), name: z.string().optional(), focus: z.boolean().optional() },
    "x_create_slide"
  );
  forward(
    "reorder_slides",
    "Figma Slides: set the slide order. grid is rows of slide ids and must contain every slide (get it from list_slides).",
    { grid: z.array(z.array(z.string())).min(1) },
    "x_reorder_slides"
  );
  forward(
    "set_slide_transition",
    "Figma Slides: set the transition on slides (style e.g. DISSOLVE, SMART_ANIMATE, SLIDE_FROM_RIGHT, PUSH_FROM_LEFT, MOVE_FROM_BOTTOM; duration seconds; curve; delay seconds = advance automatically, else on click).",
    {
      nodeIds: z.array(z.string()).min(1),
      style: z.string().optional(),
      duration: z.number().optional(),
      curve: z.enum(["EASE_IN", "EASE_OUT", "EASE_IN_AND_OUT", "LINEAR", "GENTLE", "QUICK", "BOUNCY", "SLOW"]).optional(),
      delay: z.number().optional(),
    },
    "x_set_slide_transition"
  );
  forward(
    "focus_slide",
    "Figma Slides: focus a slide and/or switch between grid and single-slide view.",
    { nodeId: z.string().optional(), view: z.enum(["grid", "single-slide"]).optional() },
    "x_focus_slide"
  );

  // ---------------------------------------------------------------- FigJam
  forward(
    "read_board",
    "Read a FigJam board (or part of it) as structured data: stickies (text, color, author), shapes, connectors as a graph of edges, sections, tables (cells), code blocks, text and frames. Defaults to the selection, else the page.",
    { nodeId: scopeField, limit: z.number().int().optional() },
    "x_read_board"
  );
  server.tool(
    "create_diagram",
    "FigJam: draw a flowchart/diagram in one call from Mermaid flowchart syntax ('flowchart TD\\n A[Start] --> B{OK?}\\n B -->|yes| C[Done]') or from nodes/edges. Shapes: rect, rounded, circle, diamond, hexagon, database, parallelogram, stadium, subroutine, ... Auto-layered layout, labeled connectors, optional section.",
    {
      mermaid: z.string().optional(),
      nodes: z.array(z.object({ id: z.string(), label: z.string().optional(), shape: z.string().optional(), color: z.string().optional() })).optional(),
      edges: z.array(z.object({ from: z.string(), to: z.string(), label: z.string().optional(), dashed: z.boolean().optional(), arrow: z.boolean().optional() })).optional(),
      direction: z.enum(["TB", "LR"]).optional(),
      lineType: z.enum(["ELBOWED", "STRAIGHT", "CURVED"]).optional(),
      sectionName: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      nodeWidth: z.number().optional(),
      nodeHeight: z.number().optional(),
      fileKey: fileKeyField,
    },
    async ({ mermaid, nodes, edges, direction, fileKey, ...rest }): Promise<Result> => {
      try {
        let spec: { nodes: unknown[]; edges: unknown[]; direction?: string };
        if (mermaid) {
          const d = parseMermaid(mermaid);
          spec = { nodes: d.nodes, edges: d.edges, direction: direction ?? d.direction };
        } else if (nodes?.length) {
          spec = { nodes, edges: edges ?? [], direction };
        } else {
          throw new Error("Pass mermaid or nodes/edges");
        }
        return send("x_create_diagram", undefined, { ...spec, ...rest }, fileKey);
      } catch (e) {
        return fail(e);
      }
    }
  );

  // ---------------------------------------------------------------- styles
  const EFFECT_PRESETS = [
    "glass", "glassmorphism", "frosted", "noise", "grain", "duotone-noise", "texture", "glow", "neon", "neumorphism",
    "pressed", "inner-glow", "elevation-1", "elevation-2", "elevation-3", "elevation-4", "elevation-5",
    "progressive-blur", "soft-shadow", "hard-shadow", "long-shadow",
  ] as const;
  const effectSpec = z
    .object({})
    .passthrough()
    .describe(
      "One effect: DROP_SHADOW/INNER_SHADOW {color '#00000040', x, y, blur, spread}; LAYER_BLUR/BACKGROUND_BLUR {radius, blurType NORMAL|PROGRESSIVE, startRadius, startOffset, endOffset}; NOISE {noiseType MONOTONE|DUOTONE|MULTITONE, color, secondaryColor, noiseSize, density, opacity}; TEXTURE {noiseSize, radius, clipToShape}; GLASS {lightIntensity, lightAngle, refraction, depth, dispersion, radius}"
    );

  forward(
    "apply_effects",
    `Apply visual effects to layers in one call — a preset (${EFFECT_PRESETS.join(", ")}; color = accent/shadow color, intensity = multiplier) or raw effects including Figma's newer GLASS, NOISE, TEXTURE and progressive blur. Presets like glassmorphism/neon also set fills/strokes unless styleLayer is false. mode replace (default) or append.`,
    {
      nodeIds: z.array(z.string()).min(1),
      preset: z.enum(EFFECT_PRESETS).optional(),
      effects: z.array(effectSpec).optional(),
      color: z.string().optional(),
      intensity: z.number().min(0.1).max(4).optional(),
      angle: z.number().optional().describe("GLASS light angle in degrees"),
      mode: z.enum(["replace", "append"]).optional(),
      styleLayer: z.boolean().optional(),
    },
    "x_apply_effects"
  );

  forward(
    "create_effect_style",
    `Create a local effect style from raw effects (shadows, blurs, GLASS, NOISE, TEXTURE, progressive blur) or a preset (${EFFECT_PRESETS.join(", ")}).`,
    {
      name: z.string(),
      effects: z.array(effectSpec).optional(),
      preset: z.enum(EFFECT_PRESETS).optional(),
      color: z.string().optional(),
      intensity: z.number().min(0.1).max(4).optional(),
      description: z.string().optional(),
    },
    "x_create_effect_style"
  );

  forward(
    "create_elevation_styles",
    "Create a shadow elevation system as effect styles (prefix/1 … prefix/5, each a key + ambient shadow) for consistent depth across a design system.",
    { prefix: z.string().optional(), levels: z.number().int().min(1).max(5).optional(), color: z.string().optional() },
    "x_create_elevation_styles"
  );
  forward(
    "create_grid_style",
    "Create a local layout-grid style. layoutGrids: [{pattern: COLUMNS|ROWS|GRID, count, gutterSize, offset, alignment: STRETCH|MIN|CENTER|MAX, sectionSize, color}].",
    { name: z.string(), layoutGrids: z.array(z.object({}).passthrough()).min(1), description: z.string().optional() },
    "x_create_grid_style"
  );

  // ---------------------------------------------------------------- colors
  forward(
    "get_colors_used",
    "Color audit: every solid color used under a node (default selection, else page) with counts, where it's used (fill/stroke/text), and whether it's tied to a variable or style — find off-palette colors fast.",
    { nodeId: scopeField, includeStrokes: z.boolean().optional(), limit: z.number().int().optional() },
    "x_get_colors_used"
  );
  forward(
    "replace_color",
    "Replace a color everywhere under a node: from hex → to hex, or bind matching paints to a color variable (toVariable name/id) to tokenize hard-coded colors. tolerance 0-255 per channel, target fills|strokes|both, dryRun to preview. Works on mixed-color text too.",
    {
      nodeId: scopeField,
      from: z.string(),
      to: z.string().optional(),
      toVariable: z.string().optional(),
      tolerance: z.number().min(0).max(255).optional(),
      target: z.enum(["fills", "strokes", "both"]).optional(),
      dryRun: z.boolean().optional(),
    },
    "x_replace_color"
  );

  // ---------------------------------------------------------------- rename
  forward(
    "rename_nodes",
    "Batch-rename layers. Either nodeIds, or a scopeId with optional filters (types, match = name regex, recursive). Use pattern with tokens {n} {n:2} {name} {type} {w} {h} {text} {parent} (e.g. 'Card/{n:2}'), or find/replace (regex optional). dryRun previews.",
    {
      nodeIds: z.array(z.string()).optional(),
      scopeId: z.string().optional(),
      types: z.array(z.string()).optional(),
      match: z.string().optional(),
      recursive: z.boolean().optional(),
      pattern: z.string().optional(),
      find: z.string().optional(),
      replace: z.string().optional(),
      regex: z.boolean().optional(),
      startAt: z.number().int().optional(),
      dryRun: z.boolean().optional(),
      limit: z.number().int().optional(),
    },
    "x_rename_nodes"
  );

  // ---------------------------------------------------------------- CSS & code
  forward(
    "get_css",
    "Figma's own CSS for layers (what Dev Mode's CSS panel shows), optionally for children too (depth). Defaults to the selection.",
    { nodeId: z.string().optional(), nodeIds: nodeIdsField, depth: z.number().int().min(0).max(10).optional(), limit: z.number().int().optional() },
    "x_get_css"
  );

  server.tool(
    "generate_code",
    "Generate starter UI code from a frame/component: framework html or react; styling css (classes), tailwind (utility + arbitrary-value classes) or inline. Uses Figma's CSS per layer, flex for auto layout, absolute positions otherwise, inline SVG for icons, <img> for image fills. With outputDir it writes the files plus assets/ (original images, SVG icons). A starting point: refine with your design tokens and components.",
    {
      nodeId: z.string(),
      framework: z.enum(["html", "react"]).optional(),
      styling: z.enum(["css", "tailwind", "inline"]).optional(),
      componentName: z.string().optional(),
      outputDir: z.string().optional(),
      maxDepth: z.number().int().min(1).max(40).optional(),
      maxNodes: z.number().int().min(10).max(5000).optional(),
      fileKey: fileKeyField,
    },
    async ({ nodeId, framework, styling, componentName, outputDir, maxDepth, maxNodes, fileKey }): Promise<Result> => {
      try {
        const fw: Framework = framework ?? "react";
        const st: Styling = styling ?? (fw === "react" ? "tailwind" : "css");
        const data = await call<{ tree: CodeNode; nodes: number; truncated: string[] }>(
          "x_code_tree",
          { nodeId, maxDepth, maxNodes, inlineSvg: true },
          fileKey
        );
        const images: Record<string, string> = {};
        const svgFiles: Record<string, string> = {};
        const written: string[] = [];
        let dir: string | undefined;
        if (outputDir) {
          dir = resolvePath(outputDir);
          await mkdir(path.join(dir, "assets"), { recursive: true });
          const assets = await call<{ assets: any[] }>("x_collect_assets", { nodeId, images: true, vectors: false }, fileKey);
          for (const a of assets.assets) {
            if (!a.imageHash) continue;
            const file = `assets/${a.imageHash.slice(0, 16)}.${a.ext}`;
            await writeFile(path.join(dir, file), Buffer.from(a.base64, "base64"));
            images[a.imageHash] = file;
            written.push(path.join(dir, file));
          }
          const names = new Set<string>();
          const walk = async (n: CodeNode) => {
            if (n.svg !== undefined) {
              let file = `assets/${safeName(n.name)}.svg`;
              for (let i = 2; names.has(file); i++) file = `assets/${safeName(n.name)}-${i}.svg`;
              names.add(file);
              await writeFile(path.join(dir as string, file), n.svg);
              svgFiles[n.id] = file;
              written.push(path.join(dir as string, file));
            }
            for (const c of n.children ?? []) await walk(c);
          };
          await walk(data.tree);
        }
        const res = generateCode(data.tree, { framework: fw, styling: st, componentName, images, svgFiles });
        if (dir) {
          for (const [name, code] of Object.entries(res.files)) {
            await writeFile(path.join(dir, name), code);
            written.push(path.join(dir, name));
          }
          return ok({ outputDir: dir, written, nodes: data.nodes, truncated: data.truncated, component: res.componentName });
        }
        const text = Object.entries(res.files)
          .map(([name, code]) => `// ===== ${name} =====\n${code}`)
          .join("\n");
        return ok(`${text}\n// nodes: ${data.nodes}${data.truncated.length ? `, truncated: ${data.truncated.length} subtrees (raise maxDepth/maxNodes)` : ""}`);
      } catch (e) {
        return fail(e);
      }
    }
  );

  // ---------------------------------------------------------------- visual diff
  server.tool(
    "compare_images",
    "Visual QA: compare a screenshot of your implementation (PNG file) with the Figma design (render of nodeId, or another PNG via referencePath). Returns mismatch %, the regions that differ, and a diff image (red = different). Use after building UI to check it matches pixel-for-pixel.",
    {
      imagePath: z.string().describe("PNG screenshot of the implementation"),
      nodeId: z.string().optional().describe("Figma node to render as the reference"),
      referencePath: z.string().optional().describe("Reference PNG instead of a Figma render"),
      scale: z.number().min(0.25).max(4).optional().describe("Render scale for nodeId (default: match the screenshot width)"),
      threshold: z.number().min(0).max(255).optional().describe("Per-channel tolerance (default 24)"),
      diffOutputPath: z.string().optional(),
      fileKey: fileKeyField,
    },
    async ({ imagePath, nodeId, referencePath, scale, threshold, diffOutputPath, fileKey }): Promise<Result> => {
      try {
        const actualBuf = await readFile(resolvePath(imagePath));
        if (!isPng(actualBuf)) throw new Error("imagePath must be a PNG");
        const actual = decodePng(actualBuf);
        let refBuf: Buffer;
        if (referencePath) {
          refBuf = await readFile(resolvePath(referencePath));
        } else if (nodeId) {
          let s = scale;
          if (!s) {
            const info = await call<any>("get_node", { }, fileKey, [nodeId]).catch(() => null);
            const w = Number(info?.width ?? info?.node?.width ?? info?.absoluteBoundingBox?.width);
            s = w ? Math.min(4, Math.max(0.25, actual.width / w)) : 1;
          }
          const shot = await call<{ exports?: Array<{ base64?: string; error?: string }> }>(
            "get_screenshot",
            { format: "PNG", scale: s },
            fileKey,
            [nodeId]
          );
          const b64 = shot.exports?.[0]?.base64;
          if (!b64) throw new Error(shot.exports?.[0]?.error ?? "Could not render the node");
          refBuf = Buffer.from(b64, "base64");
        } else {
          throw new Error("Pass nodeId or referencePath");
        }
        const reference = decodePng(refBuf);
        const sized = resize(actual, reference.width, reference.height);
        const res = diffImages(reference, sized, threshold ?? 24);
        const diffPng = encodePng(res.diff);
        let saved: string | undefined;
        if (diffOutputPath) {
          saved = resolvePath(diffOutputPath);
          await mkdir(path.dirname(saved), { recursive: true });
          await writeFile(saved, diffPng);
        }
        const content: Content[] = [
          {
            type: "text",
            text: JSON.stringify({
              reference: { width: reference.width, height: reference.height, source: referencePath ?? `node ${nodeId}` },
              implementation: { width: actual.width, height: actual.height, resized: actual.width !== reference.width || actual.height !== reference.height },
              mismatchPercent: res.mismatchPercent,
              mismatchedPixels: res.mismatchedPixels,
              verdict: res.mismatchPercent < 1 ? "match" : res.mismatchPercent < 5 ? "close" : "different",
              regions: res.regions,
              diffImage: saved,
            }),
          },
        ];
        if (diffPng.length < 4_000_000) content.push({ type: "image", data: diffPng.toString("base64"), mimeType: "image/png" });
        return { content };
      } catch (e) {
        return fail(e);
      }
    }
  );

  // ---------------------------------------------------------------- design-system rules
  server.tool(
    "create_design_system_rules",
    "Write a rules file for coding agents from this Figma file's design system: color/spacing/radius tokens (with CSS variable names and mode values), typography and effect styles, components with their variants, and the do/don't rules for using them. Save it as e.g. .cursor/rules/design-system.mdc, CLAUDE.md or AGENTS.md (outputPath).",
    { outputPath: z.string().optional(), cssPrefix: z.string().optional().describe("Prefix for CSS variable names, e.g. 'ds'"), fileKey: fileKeyField },
    async ({ outputPath, cssPrefix, fileKey }): Promise<Result> => {
      try {
        const [meta, vars, comps, styles] = await Promise.all([
          call<any>("get_metadata", {}, fileKey).catch(() => ({})),
          call<LocalVariablesPayload>("get_local_variables", {}, fileKey).catch(() => ({ collections: [] })),
          call<any>("list_components", { allPages: true, limit: 400 }, fileKey).catch(() => ({ components: [] })),
          call<any>("get_styles", {}, fileKey).catch(() => ({})),
        ]);
        const md = designRules(meta, vars, comps, styles, cssPrefix);
        if (outputPath) {
          const out = resolvePath(outputPath);
          await mkdir(path.dirname(out), { recursive: true });
          await writeFile(out, md);
          return ok({ written: out, bytes: Buffer.byteLength(md) });
        }
        return ok(md);
      } catch (e) {
        return fail(e);
      }
    }
  );

  // ---------------------------------------------------------------- REST extras
  const withRest = async (fn: (rest: NonNullable<ReturnType<typeof getRestClient>>) => Promise<unknown>): Promise<Result> => {
    const rest = getRestClient();
    if (!rest) return fail("REST API not configured. Create a personal access token in Figma (Settings → Security) and set FIGMA_PAT.");
    try {
      return ok(await fn(rest));
    } catch (e) {
      return fail(e);
    }
  };

  server.tool("rest_get_me", "REST: the user the token belongs to (id, handle, email).", {}, async () => withRest((r) => r.api("GET", "/v1/me")));

  server.tool(
    "rest_get_team_library",
    "REST: published components, component sets or styles of a whole team library (teamId from /files/team/<id>/ URLs). Paginate with after.",
    {
      teamId: z.string(),
      kind: z.enum(["components", "component_sets", "styles"]),
      pageSize: z.number().int().min(1).max(1000).optional(),
      after: z.number().int().optional(),
    },
    async ({ teamId, kind, pageSize, after }) =>
      withRest((r) => r.api("GET", `/v1/teams/${encodeURIComponent(teamId)}/${kind}`, { query: { page_size: pageSize ?? 100, after } }))
  );

  server.tool(
    "rest_get_library_item",
    "REST: metadata of one published component, component set or style by its key (file, node, thumbnail, description).",
    { kind: z.enum(["component", "component_set", "style"]), key: z.string() },
    async ({ kind, key }) =>
      withRest((r) => r.api("GET", `/v1/${kind === "component" ? "components" : kind === "component_set" ? "component_sets" : "styles"}/${encodeURIComponent(key)}`))
  );

  server.tool(
    "rest_get_image_fills",
    "REST: download URLs for every image used in a file's image fills (imageRef → URL); with outputDir, saves the original images.",
    { file: fileRefField, outputDir: z.string().optional() },
    async ({ file, outputDir }) =>
      withRest(async (r) => {
        const res = await r.api<{ meta?: { images?: Record<string, string> } }>("GET", `/v1/files/${resolveFileRef(file).fileKey}/images`);
        const images = res.meta?.images ?? {};
        if (!outputDir) return { count: Object.keys(images).length, images };
        const dir = resolvePath(outputDir);
        await mkdir(dir, { recursive: true });
        const saved: string[] = [];
        for (const [ref, url] of Object.entries(images)) {
          if (!url) continue;
          const img = await r.downloadAsBase64(url);
          const ext = /jpe?g/.test(img.mimeType) ? "jpg" : /gif/.test(img.mimeType) ? "gif" : /webp/.test(img.mimeType) ? "webp" : "png";
          const out = path.join(dir, `${ref}.${ext}`);
          await writeFile(out, Buffer.from(img.base64, "base64"));
          saved.push(out);
        }
        return { count: saved.length, saved };
      })
  );

  server.tool(
    "rest_delete_comment",
    "REST: delete one of your comments on a file. Needs confirm: true.",
    { file: fileRefField, commentId: z.string(), confirm: z.literal(true) },
    async ({ file, commentId }) =>
      withRest((r) => r.api("DELETE", `/v1/files/${resolveFileRef(file).fileKey}/comments/${encodeURIComponent(commentId)}`))
  );

  server.tool(
    "rest_comment_reactions",
    "REST: list, add or remove emoji reactions on a comment (emoji shortcode like ':+1:', ':heart:', ':eyes:').",
    { file: fileRefField, commentId: z.string(), action: z.enum(["list", "add", "remove"]), emoji: z.string().optional() },
    async ({ file, commentId, action, emoji }) =>
      withRest((r) => {
        const p = `/v1/files/${resolveFileRef(file).fileKey}/comments/${encodeURIComponent(commentId)}/reactions`;
        if (action === "list") return r.api("GET", p);
        if (!emoji) throw new Error("emoji is required");
        return action === "add" ? r.api("POST", p, { body: { emoji } }) : r.api("DELETE", p, { query: { emoji } });
      })
  );

  server.tool(
    "rest_webhooks",
    "REST (Webhooks v2): list a team's/project's/file's webhooks, get one, see its recent requests, create (FILE_UPDATE, FILE_VERSION_UPDATE, FILE_COMMENT, FILE_DELETE, LIBRARY_PUBLISH, DEV_MODE_STATUS_UPDATE), update or delete. Create/update/delete need confirm: true.",
    {
      action: z.enum(["list", "get", "requests", "create", "update", "delete"]),
      webhookId: z.string().optional(),
      context: z.enum(["team", "project", "file"]).optional(),
      contextId: z.string().optional().describe("Team id, project id or file key"),
      eventType: z.string().optional(),
      endpoint: z.string().url().optional(),
      passcode: z.string().optional(),
      status: z.enum(["ACTIVE", "PAUSED"]).optional(),
      description: z.string().optional(),
      confirm: z.boolean().optional(),
    },
    async (a) =>
      withRest((r) => {
        const id = a.webhookId ? encodeURIComponent(a.webhookId) : "";
        if (["create", "update", "delete"].includes(a.action) && a.confirm !== true) throw new Error(`${a.action} changes webhooks; pass confirm: true`);
        switch (a.action) {
          case "list":
            if (!a.context || !a.contextId) throw new Error("list needs context and contextId");
            return r.api("GET", "/v2/webhooks", { query: { context: a.context, context_id: a.contextId } });
          case "get":
            return r.api("GET", `/v2/webhooks/${id}`);
          case "requests":
            return r.api("GET", `/v2/webhooks/${id}/requests`);
          case "create":
            if (!a.eventType || !a.endpoint || !a.passcode || !a.context || !a.contextId) {
              throw new Error("create needs eventType, endpoint, passcode, context and contextId");
            }
            return r.api("POST", "/v2/webhooks", {
              body: { event_type: a.eventType, context: a.context, context_id: a.contextId, endpoint: a.endpoint, passcode: a.passcode, status: a.status, description: a.description },
            });
          case "update":
            return r.api("PUT", `/v2/webhooks/${id}`, {
              body: { event_type: a.eventType, endpoint: a.endpoint, passcode: a.passcode, status: a.status, description: a.description },
            });
          case "delete":
            return r.api("DELETE", `/v2/webhooks/${id}`);
        }
      })
  );

  server.tool(
    "rest_library_analytics",
    "REST (Enterprise): library analytics for a published library file — how often components, styles or variables are used (usages) or inserted/detached (actions), grouped by component/style/variable or by file/team.",
    {
      file: fileRefField,
      kind: z.enum(["component", "style", "variable"]),
      metric: z.enum(["usages", "actions"]),
      groupBy: z.string().describe("component|file|team (components), style|file|team (styles), variable|file|team (variables)"),
      startDate: z.string().optional().describe("YYYY-MM-DD (actions only)"),
      endDate: z.string().optional(),
      cursor: z.string().optional(),
    },
    async ({ file, kind, metric, groupBy, startDate, endDate, cursor }) =>
      withRest((r) =>
        r.api("GET", `/v1/analytics/libraries/${resolveFileRef(file).fileKey}/${kind}/${metric}`, {
          query: { group_by: groupBy, start_date: startDate, end_date: endDate, cursor },
        })
      )
  );

  server.tool(
    "rest_dev_resources",
    "REST: Dev Mode resources (links to code, Storybook, docs, tickets) on layers — list them for a file/nodes, attach new links, update or delete. Shows up in Figma's Dev Mode inspect panel.",
    {
      action: z.enum(["list", "create", "update", "delete"]),
      file: fileRefField,
      nodeIds: z.array(z.string()).optional(),
      items: z
        .array(z.object({ nodeId: z.string(), name: z.string(), url: z.string().url(), id: z.string().optional() }))
        .optional()
        .describe("create/update: links to attach (id required for update)"),
      devResourceId: z.string().optional().describe("delete"),
    },
    async ({ action, file, nodeIds, items, devResourceId }) =>
      withRest((r) => {
        const key = resolveFileRef(file).fileKey;
        if (action === "list") return r.api("GET", `/v1/files/${key}/dev_resources`, { query: { node_ids: nodeIds } });
        if (action === "delete") {
          if (!devResourceId) throw new Error("devResourceId is required");
          return r.api("DELETE", `/v1/files/${key}/dev_resources/${encodeURIComponent(devResourceId)}`);
        }
        if (!items?.length) throw new Error("items are required");
        if (action === "create") {
          return r.api("POST", "/v1/dev_resources", {
            body: { dev_resources: items.map((i) => ({ name: i.name, url: i.url, file_key: key, node_id: i.nodeId })) },
          });
        }
        return r.api("PUT", "/v1/dev_resources", { body: { dev_resources: items.map((i) => ({ id: i.id, name: i.name, url: i.url })) } });
      })
  );

  server.tool(
    "rest_diff_versions",
    "REST: what changed between two versions of a file (version ids from rest_get_versions; toVersion defaults to the current file). Reports added, removed and changed layers (name, type, size, position, text, fills) down to the given depth.",
    {
      file: fileRefField,
      fromVersion: z.string(),
      toVersion: z.string().optional(),
      depth: z.number().int().min(1).max(12).optional().describe("Tree depth to compare (default 4)"),
      nodeIds: z.array(z.string()).optional().describe("Only compare these subtrees"),
    },
    async ({ file, fromVersion, toVersion, depth, nodeIds }) =>
      withRest(async (r) => {
        const key = resolveFileRef(file).fileKey;
        const d = depth ?? 4;
        const [a, b] = await Promise.all([
          r.getFile(key, { depth: d, ids: nodeIds, version: fromVersion }),
          r.getFile(key, { depth: d, ids: nodeIds, version: toVersion }),
        ]);
        return diffTrees((a as any).document, (b as any).document);
      })
  );

  server.tool(
    "rest_api",
    "REST escape hatch: call any Figma REST endpoint (path starting /v1/ or /v2/, e.g. /v1/files/KEY/variables/local, /v1/projects/ID/files, /v1/activity_logs). GET by default; POST/PUT/DELETE need confirm: true.",
    {
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional(),
      path: z.string(),
      query: z.record(z.unknown()).optional(),
      body: z.unknown().optional(),
      confirm: z.boolean().optional(),
    },
    async ({ method, path: apiPath, query, body, confirm }) =>
      withRest((r) => {
        const m = method ?? "GET";
        if (m !== "GET" && confirm !== true) throw new Error(`${m} changes data on Figma; pass confirm: true`);
        return r.api(m, apiPath, { query, body });
      })
  );
}

// ------------------------------------------------------------------ helpers

interface RestNode {
  id: string;
  name: string;
  type: string;
  characters?: string;
  absoluteBoundingBox?: { x: number; y: number; width: number; height: number };
  fills?: unknown;
  visible?: boolean;
  children?: RestNode[];
}

function flatten(root: RestNode | undefined, out = new Map<string, RestNode & { path: string }>(), trail = ""): Map<string, RestNode & { path: string }> {
  if (!root) return out;
  const p = trail ? `${trail} / ${root.name}` : root.name;
  out.set(root.id, { ...root, path: p });
  for (const c of root.children ?? []) flatten(c, out, root.type === "DOCUMENT" ? "" : p);
  return out;
}

function diffTrees(a: RestNode | undefined, b: RestNode | undefined) {
  const before = flatten(a);
  const after = flatten(b);
  const added: any[] = [], removed: any[] = [], changed: any[] = [];
  const box = (n: RestNode) => n.absoluteBoundingBox;
  for (const [id, n] of after) {
    const o = before.get(id);
    if (!o) {
      added.push({ id, name: n.name, type: n.type, path: n.path });
      continue;
    }
    const fields: string[] = [];
    if (o.name !== n.name) fields.push(`name: "${o.name}" → "${n.name}"`);
    if (o.type !== n.type) fields.push(`type: ${o.type} → ${n.type}`);
    if ((o.characters ?? "") !== (n.characters ?? "")) fields.push("text");
    if (o.visible !== n.visible) fields.push(`visible: ${o.visible ?? true} → ${n.visible ?? true}`);
    const ob = box(o), nb = box(n);
    if (ob && nb) {
      if (Math.round(ob.width) !== Math.round(nb.width) || Math.round(ob.height) !== Math.round(nb.height)) {
        fields.push(`size: ${Math.round(ob.width)}×${Math.round(ob.height)} → ${Math.round(nb.width)}×${Math.round(nb.height)}`);
      }
      if (Math.round(ob.x) !== Math.round(nb.x) || Math.round(ob.y) !== Math.round(nb.y)) fields.push("position");
    }
    if (JSON.stringify(o.fills ?? null) !== JSON.stringify(n.fills ?? null)) fields.push("fills");
    if (fields.length) changed.push({ id, name: n.name, type: n.type, path: n.path, changes: fields });
  }
  for (const [id, n] of before) if (!after.has(id)) removed.push({ id, name: n.name, type: n.type, path: n.path });
  return {
    summary: { added: added.length, removed: removed.length, changed: changed.length },
    added: added.slice(0, 300),
    removed: removed.slice(0, 300),
    changed: changed.slice(0, 500),
  };
}

function cssVar(name: string, prefix?: string): string {
  const base = name
    .replace(/[^A-Za-z0-9/ _-]+/g, "")
    .replace(/[/ _]+/g, "-")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return `--${prefix ? `${prefix}-` : ""}${base}`;
}

function valueText(v: unknown, byId: Map<string, string>): string {
  if (v && typeof v === "object" && "aliasId" in (v as any)) return `→ ${byId.get((v as any).aliasId) ?? (v as any).alias}`;
  if (v && typeof v === "object" && "r" in (v as any)) return colorToHex(v as any);
  return String(v);
}

function designRules(meta: any, vars: LocalVariablesPayload, comps: any, styles: any, prefix?: string): string {
  const fileName = meta?.fileName ?? meta?.name ?? meta?.document?.name ?? "this Figma file";
  const lines: string[] = [];
  lines.push(`# Design system rules — ${fileName}`, "");
  lines.push(
    "Generated from Figma by figma-mcp-unified. Follow these rules whenever you build or change UI.",
    "",
    "## Golden rules",
    "",
    "1. Never hard-code colors, spacing, radii, shadows or font sizes. Use the tokens and styles below (CSS variables shown).",
    "2. Reuse the components listed below before creating new ones; keep their variant names and props.",
    "3. Typography comes only from the text styles below.",
    "4. Layout: auto layout in Figma = flexbox in code (direction, gap, padding, alignment).",
    "5. Before implementing a screen, read it with get_design_context / get_code_context; after implementing, check it with compare_images.",
    ""
  );
  const byId = new Map<string, string>();
  for (const c of vars.collections ?? []) for (const v of c.variables) byId.set(v.id, v.name);
  for (const c of vars.collections ?? []) {
    if (!c.variables.length) continue;
    const modes = c.modes.map((m) => m.name);
    lines.push(`## Tokens — ${c.name}`, "", `Modes: ${modes.join(", ")} (default: ${c.modes.find((m) => m.modeId === c.defaultModeId)?.name ?? modes[0]})`, "");
    const groups: Record<string, typeof c.variables> = {};
    for (const v of c.variables) (groups[v.type] ??= []).push(v);
    for (const [type, list] of Object.entries(groups)) {
      lines.push(`### ${type === "COLOR" ? "Colors" : type === "FLOAT" ? "Numbers (spacing, radius, sizes)" : type === "STRING" ? "Strings" : "Booleans"}`, "");
      lines.push(`| Token | CSS variable | ${modes.join(" | ")} |`, `|---|---|${modes.map(() => "---").join("|")}|`);
      for (const v of list.slice(0, 400)) {
        const vals = c.modes.map((m) => valueText(v.valuesByMode[m.modeId], byId).replace(/\|/g, "\\|"));
        lines.push(`| ${v.name} | \`${cssVar(v.name, prefix)}\` | ${vals.join(" | ")} |`);
      }
      if (list.length > 400) lines.push(`| … ${list.length - 400} more | | |`);
      lines.push("");
    }
  }
  const text = styles?.text ?? [];
  if (text.length) {
    lines.push("## Typography (text styles)", "", "| Style | Font | Size | Line height | Letter spacing |", "|---|---|---|---|---|");
    for (const s of text) {
      const lh = s.lineHeight?.unit === "AUTO" ? "auto" : s.lineHeight ? `${Math.round(s.lineHeight.value * 100) / 100}${s.lineHeight.unit === "PERCENT" ? "%" : "px"}` : "";
      const ls = s.letterSpacing ? `${Math.round(s.letterSpacing.value * 100) / 100}${s.letterSpacing.unit === "PERCENT" ? "%" : "px"}` : "";
      lines.push(`| ${s.name} | ${s.fontName?.family ?? ""} ${s.fontName?.style ?? ""} | ${s.fontSize ?? ""}px | ${lh} | ${ls} |`);
    }
    lines.push("");
  }
  const paints = styles?.paints ?? [];
  if (paints.length) {
    lines.push("## Color styles", "");
    for (const s of paints.slice(0, 200)) {
      const p = s.paints?.[0];
      lines.push(`- **${s.name}**: ${p?.type === "SOLID" ? colorToHex(p.color) : p?.type ?? ""}`);
    }
    lines.push("");
  }
  const effects = styles?.effects ?? [];
  if (effects.length) {
    lines.push("## Effects", "");
    for (const s of effects) {
      const e = s.effects?.[0];
      const d = e && "offset" in e ? `${e.type.toLowerCase()} ${e.offset.x}px ${e.offset.y}px ${e.radius}px ${e.spread ?? 0}px ${colorToHex(e.color)}` : e?.type ?? "";
      lines.push(`- **${s.name}**: ${d}`);
    }
    lines.push("");
  }
  const list: any[] = comps?.components ?? comps?.items ?? (Array.isArray(comps) ? comps : []);
  if (list.length) {
    lines.push("## Components", "", "| Component | Variants / properties | Key |", "|---|---|---|");
    for (const c of list.slice(0, 300)) {
      const props = c.variantProperties ?? c.properties ?? c.variants;
      const p = props
        ? Array.isArray(props)
          ? props.map((x: any) => (typeof x === "string" ? x : x.name)).join(", ")
          : Object.entries(props)
              .map(([k, v]: [string, any]) => `${k}: ${Array.isArray(v) ? v.join("/") : Array.isArray(v?.values) ? v.values.join("/") : v}`)
              .join("; ")
        : "";
      lines.push(`| ${c.name} | ${String(p).replace(/\|/g, "\\|")} | \`${c.key ?? ""}\` |`);
    }
    lines.push("", `Map each Figma component to one code component named ${list[0] ? `\`${pascal(list[0].name)}\`` : "after it"}; keep variant values as prop values.`, "");
  }
  return lines.join("\n");
}
