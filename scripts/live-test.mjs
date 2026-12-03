#!/usr/bin/env node
/**
 * Live test harness: calls (nearly) every figma-mcp-unified tool against the
 * Figma files that have the plugin running, and checks the results.
 *
 *   npm run test:live                 test every connected file (design, FigJam, Slides)
 *   MODE=figjam npm run test:live     only one editor type (figma | figjam | slides)
 *   ONLY=apply_effects,get_css npm run test:live
 *
 * Design files: everything happens on a temporary "MCP tool test" page that is
 * deleted afterwards, plus any styles/variables it created. FigJam/Slides:
 * created stickies, diagrams and slides are deleted at the end. Your current
 * page is restored. Run it on a scratch file if you prefer.
 */
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = process.argv[2] ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SP = process.argv[3] ?? fs.mkdtempSync(path.join(os.tmpdir(), "figma-mcp-live-"));
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(",")) : null;
const require = createRequire(path.join(root, "server", "package.json"));
const sdk = path.dirname(require.resolve("@modelcontextprotocol/sdk/client/index.js"));
const { Client } = await import(path.join(sdk, "index.js"));
const { StdioClientTransport } = await import(path.join(sdk, "stdio.js"));
const client = new Client({ name: "live-test", version: "0" });
await client.connect(
  new StdioClientTransport({ command: process.execPath, args: [path.join(root, "server/dist/index.js")], env: { ...process.env, FIGMA_BRIDGE_ENABLE_RUN_SCRIPT: "1" }, stderr: "pipe", cwd: SP })
);
const { tools } = await client.listTools();
const allTools = new Set(tools.map((t) => t.name));
const tested = new Set();
const results = [];
let FILE;

const parse = (r) => {
  const t = r.content?.find((c) => c.type === "text")?.text ?? "";
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
};
async function call(name, args = {}, { expectError = false, fileKey = FILE } = {}) {
  tested.add(name);
  const a = { ...args };
  const schema = tools.find((t) => t.name === name)?.inputSchema;
  if (fileKey && schema?.properties?.fileKey && a.fileKey === undefined) a.fileKey = fileKey;
  const r = await client.callTool({ name, arguments: a }, undefined, { timeout: 200_000 }).catch((e) => ({ isError: true, content: [{ type: "text", text: e.message }] }));
  return { ok: !r.isError, data: parse(r), raw: r };
}
/** Runs a tool and checks the result; records pass/fail. */
async function step(label, name, args, check, opts) {
  if (ONLY && !ONLY.has(name)) return null;
  const r = await call(name, args, opts);
  let pass = r.ok;
  let note = "";
  if (pass && check) {
    try {
      const v = await check(r.data, r.raw);
      if (v === false) pass = false;
      else if (typeof v === "string") note = v;
    } catch (e) {
      pass = false;
      note = e.message;
    }
  }
  if (!pass && !note) note = typeof r.data === "string" ? r.data : JSON.stringify(r.data);
  // Account limits are not tool failures: report them as skipped.
  if (!pass && /seat includes Dev Mode|Dev Mode access/i.test(note)) {
    pass = true;
    note = "skipped: Figma's Dev Mode server needs a Dev or Full seat";
  }
  results.push({ label, name, pass, note: note.slice(0, 260) });
  process.stdout.write(`${pass ? "PASS" : "FAIL"} ${name.padEnd(28)} ${label}${pass ? (note ? "  · " + note.slice(0, 90) : "") : "\n     " + note.slice(0, 260)}\n`);
  return pass ? r.data : null;
}
const need = (c, msg) => {
  if (!c) throw new Error(msg);
};
const idIn = (o, keys = ["id", "nodeId", "rootId", "componentId", "pageId", "newNodeId", "frameId"]) => {
  if (!o || typeof o !== "object") return undefined;
  for (const k of keys) if (typeof o[k] === "string" && /\d+:\d+/.test(o[k])) return o[k];
  for (const v of Object.values(o)) {
    if (v && typeof v === "object") {
      const f = idIn(v, keys);
      if (f) return f;
    }
  }
  return undefined;
};
const allIds = (o, out = []) => {
  if (Array.isArray(o)) o.forEach((x) => allIds(x, out));
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) (typeof v === "string" && /^(I)?\d+:\d+/.test(v) && /id$/i.test(k) ? out.push(v) : allIds(v, out));
  return out;
};

function tinyPng(w, h, rgb) {
  const crcT = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (t, b) => {
    const l = Buffer.alloc(4);
    l.writeUInt32BE(b.length);
    const tb = Buffer.concat([Buffer.from(t), b]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(tb));
    return Buffer.concat([l, tb, c]);
  };
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(w, 0);
  ih.writeUInt32BE(h, 4);
  ih[8] = 8;
  ih[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([(rgb[0] + x * 3) & 255, (rgb[1] + y * 3) & 255, rgb[2]], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const PNG_A = "data:image/png;base64," + tinyPng(64, 48, [200, 80, 40]).toString("base64");
const PNG_B = "data:image/png;base64," + tinyPng(40, 40, [20, 140, 220]).toString("base64");

// ------------------------------------------------------------------ discover
const files = await call("list_files", {}, { fileKey: null });
results.push({ label: "list connected files", name: "list_files", pass: files.ok && Array.isArray(files.data) && files.data.length > 0, note: JSON.stringify(files.data).slice(0, 200) });
const editors = {};
for (const f of files.data ?? []) {
  const v = await call("get_viewport", {}, { fileKey: f.fileKey });
  editors[v.data?.editorType ?? "unknown"] = { ...f, page: v.data?.currentPage };
}
console.log("editors:", JSON.stringify(editors));
const MODES = (process.env.MODE ? process.env.MODE.split(",") : ["figma", "figjam", "slides"]).filter((m) => editors[m]);
if (!MODES.length) {
  console.log(`No ${process.env.MODE ?? "Figma"} file connected. Open a file in Figma Desktop and run Plugins → Development → Figma MCP Unified.`);
  process.exit(2);
}
let origPage;
const created = { pages: [], styles: [], collections: [], nodes: [] };

async function design() {
  await step("status", "figma_status", {}, (d) => need(d.plugin?.connectedFiles?.length, "no files"), { fileKey: null });
  await step("parse url", "parse_figma_url", { url: "https://www.figma.com/design/AbCdEf123456/My-File?node-id=12-34" }, (d) => need(d.nodeId === "12:34", JSON.stringify(d)), { fileKey: null });
  await step("viewport", "get_viewport", {}, (d) => need(d.currentPage?.id, "no page"));
  const page = await step("create test page", "create_page", { name: "MCP tool test", setAsCurrent: true }, (d) => need(idIn(d), "no id"));
  const PAGE = idIn(page);
  if (!PAGE) throw new Error("cannot continue without a test page");
  created.pages.push(PAGE);
  await step("switch page", "set_current_page", { pageId: PAGE }, (d) => need(JSON.stringify(d).includes(PAGE) || d, ""));
  await step("free space (empty page)", "find_free_space", {}, (d) => need(d.x === 0 && d.y === 0, JSON.stringify(d)));

  // ---- build a card with many node types
  const spec = {
    type: "FRAME", name: "Test Card", key: "card", width: 360, fill: "#FFFFFF", radius: 16,
    layout: { mode: "VERTICAL", gap: 12, padding: 24 }, sizing: { vertical: "HUG" },
    children: [
      { type: "TEXT", key: "title", name: "Title", text: "Hello world", fontSize: 24, fontWeight: 700, color: "#111827" },
      { type: "TEXT", key: "body", name: "Body", text: "Welcome to the world of Figma. Sign up today.", fontSize: 14, color: "#4B5563", sizing: { horizontal: "FILL" } },
      { type: "RECTANGLE", key: "photo", name: "Photo", width: 312, height: 120, image: PNG_A, radius: 8 },
      { type: "FRAME", key: "row", name: "Row", layout: { mode: "HORIZONTAL", gap: 8 }, fill: null, children: [
        { type: "RECTANGLE", key: "chip1", name: "Rectangle", width: 40, height: 40, fill: "#FF5733" },
        { type: "RECTANGLE", key: "chip2", name: "Rectangle", width: 40, height: 40, fill: "#FF5733" },
        { type: "ELLIPSE", key: "dot", name: "Ellipse", width: 40, height: 40, fill: "#3B82F6" },
        { type: "SVG", key: "icon", name: "Icon star", svg: '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M12 2l3 7h7l-5.5 4 2 7-6.5-4.5L5.5 20l2-7L2 9h7z" fill="#F59E0B"/></svg>' },
      ] },
    ],
  };
  const built = await step("build card", "build_screen", { spec, parentId: undefined, x: 0, y: 0, select: false }, (d) => need(d.rootId && d.ids?.title, JSON.stringify(d).slice(0, 200)));
  if (!built) throw new Error("build failed");
  const ids = built.ids;
  const CARD = built.rootId;

  await step("view card", "view_node", { nodeIds: [CARD], scale: 0.5 }, (d, raw) => need(raw.content.some((c) => c.type === "image"), "no image"));
  await step("free space right of card", "find_free_space", { margin: 50 }, (d) => need(d.x >= 360, JSON.stringify(d)));

  // ---- annotations
  await step("annotate title", "set_annotations", { items: [{ nodeId: ids.title, labelMarkdown: "**Heading** use H1", properties: ["fontSize"], category: "MCP test", categoryColor: "violet" }, { nodeId: ids.photo, label: "Hero image" }] }, (d) => need(d.results?.length === 2, JSON.stringify(d)));
  await step("read annotations", "get_annotations", { nodeId: CARD }, (d) => need(d.count >= 2 && d.nodes.some((n) => n.annotations[0].category === "MCP test"), JSON.stringify(d).slice(0, 200)));
  await step("clear annotations", "set_annotations", { items: [{ nodeId: ids.title }, { nodeId: ids.photo }], mode: "clear" }, (d) => need(d.results.every((r) => r.annotations === 0), JSON.stringify(d)));

  // ---- text tools
  await step("scan text", "scan_text_nodes", { nodeId: CARD }, (d) => need(d.total === 2, JSON.stringify(d).slice(0, 200)));
  await step("find/replace dry", "find_replace_text", { nodeId: CARD, find: "world", replace: "Figma", dryRun: true }, (d) => need(d.nodesMatched === 2 && d.changed === 0, JSON.stringify(d).slice(0, 200)));
  await step("find/replace", "find_replace_text", { nodeId: CARD, find: "world", replace: "Figma", wholeWord: true }, (d) => need(d.changed === 2, JSON.stringify(d).slice(0, 200)));
  await step("regex replace", "find_replace_text", { nodeId: ids.body, find: "Sign (up)", replace: "Log $1", regex: true, caseSensitive: true }, (d) => need(d.changes?.[0]?.after.includes("Log up"), JSON.stringify(d).slice(0, 200)));
  await step("style range", "style_text_range", { nodeId: ids.body, match: "Figma", style: { fontWeight: 700, color: "#7C3AED", textDecoration: "UNDERLINE", hyperlink: "https://figma.com" } }, (d) => need(d.ranges?.length === 2, JSON.stringify(d)));
  await step("batch text", "set_text_contents", { items: [{ nodeId: ids.title, text: "Hello there" }, { nodeId: "0:999999", text: "x" }] }, (d) => need(d.updated === 1 && d.results[1].ok === false, JSON.stringify(d)));
  await step("text props", "set_text_properties", { nodeId: ids.title, fontSize: 26, textAlignHorizontal: "LEFT" }, null);
  await step("text style (toolkit)", "set_text_style", { nodeId: ids.title, letterSpacing: 0.5, textCase: "ORIGINAL" }, null);
  await step("text content (core)", "set_text_content", { nodeId: ids.title, text: "Hello Figma" }, null);

  // ---- images & assets
  await step("image fill", "set_image_fill", { nodeIds: [ids.chip1], image: PNG_B, scaleMode: "FIT" }, (d) => need(d.imageHash && d.imageSize?.width === 40, JSON.stringify(d)));
  const assetDir = path.join(SP, "live-assets");
  fs.rmSync(assetDir, { recursive: true, force: true });
  await step("download assets", "download_assets", { nodeId: CARD, outputDir: assetDir }, (d) => {
    const kinds = d.written.map((w) => w.kind + ":" + path.extname(w.file));
    need(kinds.includes("image:.png") && kinds.some((k) => k === "vector:.svg"), kinds.join(","));
    need(d.written.every((w) => fs.statSync(w.file).size > 0), "empty file");
    return kinds.join(",");
  });
  await step("create image (core)", "create_image", { source: PNG_B, name: "Img", parentId: PAGE, x: 0, y: 700 }, (d) => need(idIn(d), "no id"));
  await step("create svg (core)", "create_svg", { source: '<svg width="20" height="20"><circle cx="10" cy="10" r="9" fill="red"/></svg>', parentId: PAGE, x: 100, y: 700 }, null);

  // ---- plugin data
  await step("set plugin data", "set_plugin_data", { nodeIds: [CARD], key: "codePath", value: { file: "src/Card.tsx" } }, null);
  await step("get plugin data", "get_plugin_data", { nodeId: CARD }, (d) => need(d.data?.codePath?.includes("Card.tsx"), JSON.stringify(d)));
  await step("private plugin data", "set_plugin_data", { nodeIds: [CARD], key: "note", value: "hi", scope: "private" }, null);
  await step("get private data", "get_plugin_data", { nodeId: CARD, key: "note", scope: "private" }, (d) => need(d.value === "hi", JSON.stringify(d)));

  // ---- colors
  await step("colors used", "get_colors_used", { nodeId: CARD }, (d) => need(d.colors.some((c) => c.hex === "#FF5733"), JSON.stringify(d).slice(0, 200)));
  await step("replace color dry", "replace_color", { nodeId: CARD, from: "#FF5733", to: "#10B981", dryRun: true }, (d) => need(d.changed === 1, JSON.stringify(d)));
  await step("replace color", "replace_color", { nodeId: CARD, from: "#FF5733", to: "#10B981" }, (d) => need(d.changed === 1, JSON.stringify(d)));
  await step("replace text color range", "replace_color", { nodeId: ids.body, from: "#7C3AED", to: "#DB2777" }, (d) => need(d.changed === 1, JSON.stringify(d)));

  // ---- variables (toolkit) + replace_color toVariable
  const col = await step("create collection", "create_variable_collection", { name: "MCP Test Tokens", modes: ["Light"] }, (d) => need(idIn(d, ["id", "collectionId"]), JSON.stringify(d)));
  const COL = idIn(col, ["id", "collectionId"]);
  if (COL) created.collections.push(COL);
  const modes = col?.modes ?? col?.collection?.modes ?? [];
  const v1 = COL && (await step("create color var", "create_variable", { collectionId: COL, name: "brand/primary", type: "COLOR", value: "#10B981" }, (d) => need(idIn(d, ["id", "variableId"]), JSON.stringify(d))));
  const VAR = idIn(v1, ["id", "variableId"]);
  const v2 = COL && (await step("create float var", "create_variable", { collectionId: COL, name: "space/md", type: "FLOAT", value: 16 }, null));
  const VAR2 = idIn(v2, ["id", "variableId"]);
  if (VAR) {
    await step("bind color via replace", "replace_color", { nodeId: CARD, from: "#10B981", toVariable: "brand/primary" }, (d) => need(d.changed >= 1 && d.toVariable === "brand/primary", JSON.stringify(d)));
    await step("set var value", "set_variable", { variableId: VAR, modeId: modes[0]?.modeId, value: "#065F46" }, null);
    await step("rename var", "rename_variable", { variableId: VAR, name: "brand/accent" }, null);
    await step("search vars", "search_variables", { nameContains: "brand", collectionName: "MCP Test Tokens" }, (d) => need(JSON.stringify(d).includes("brand/accent"), JSON.stringify(d).slice(0, 200)));
    await step("bind var to node", "set_variable", { variableId: VAR2, nodeId: ids.row, field: "itemSpacing" }, null);
    await step("unbind var", "unbind_variable", { nodeId: ids.row, field: "itemSpacing" }, null);
    await step("pin mode", "set_variable_mode", { nodeIds: [CARD], collectionId: COL, modeId: modes[0]?.modeId }, null);
    await step("local vars", "get_local_variables", { type: "COLOR" }, (d) => need(JSON.stringify(d).includes("brand/accent"), "missing var"));
    await step("var defs (core)", "get_variable_defs", {}, (d) => need(JSON.stringify(d).includes("MCP Test Tokens"), "missing"));
    const am = await call("add_mode", { collectionId: COL, name: "HC" });
    const planLimited = !am.ok && /mode/i.test(JSON.stringify(am.data));
    results.push({ label: "add mode", name: "add_mode", pass: am.ok || planLimited, note: am.ok ? "" : "plan limit reported: " + JSON.stringify(am.data).slice(0, 120) });
    console.log((am.ok || planLimited ? "PASS" : "FAIL") + " add_mode  " + JSON.stringify(am.data).slice(0, 140));
    if (am.ok) {
      const colInfo = await call("get_local_variables", { type: "ALL" });
      const hc = JSON.stringify(colInfo.data).match(/"modeId":"([^"]+)","name":"HC"/)?.[1];
      await step("delete mode", "delete_mode", { collectionId: COL, modeId: hc }, null);
    } else {
      const dm = await call("delete_mode", { collectionId: COL, modeId: modes[0]?.modeId });
      results.push({ label: "delete last mode refused", name: "delete_mode", pass: !dm.ok, note: JSON.stringify(dm.data).slice(0, 120) });
    }
    await step("rename mode", "rename_mode", { collectionId: COL, modeId: modes[0]?.modeId, name: "Default" }, null);
    await step("rename collection", "rename_variable_collection", { collectionId: COL, name: "MCP Test Tokens 2" }, null);
    await step("export css", "export_tokens", { format: "css", collection: "MCP Test Tokens 2" }, (d) => need(String(d).includes("--brand-accent"), String(d).slice(0, 200)));
    for (const f of ["scss", "tailwind", "tailwind4", "dtcg", "json", "ts", "swift", "dart"]) {
      await step(`export ${f}`, "export_tokens", { format: f, collection: "MCP Test Tokens 2" }, (d) => need(String(JSON.stringify(d)).length > 20, "empty"));
    }
    await step("import tokens", "import_tokens", { collectionName: "MCP Test Tokens 2", tokens: { radius: { sm: { $type: "number", $value: 4 } } } }, null);
    await step("ds rules", "create_design_system_rules", {}, (d) => need(String(d).includes("Design system rules") && String(d).includes("brand/accent"), String(d).slice(0, 200)));
    await step("delete vars", "delete_variables", { variableIds: [VAR2] }, null);
  }

  // ---- styles
  const es = await step("effect style", "create_effect_style", { name: "MCP/Shadow md", effects: [{ type: "DROP_SHADOW", color: "#0000002E", x: 0, y: 4, blur: 12 }] }, (d) => need(d.id, JSON.stringify(d)));
  if (es?.id) created.styles.push(es.id);
  const gs = await step("grid style", "create_grid_style", { name: "MCP/12 col", layoutGrids: [{ pattern: "COLUMNS", count: 12, gutterSize: 16, offset: 24 }] }, (d) => need(d.id, JSON.stringify(d)));
  if (gs?.id) created.styles.push(gs.id);
  const ps = await step("paint style", "create_paint_style", { name: "MCP/Brand", fills: "#7C3AED" }, (d) => need(d.styleId ?? idIn(d, ["id", "styleId"]), JSON.stringify(d)));
  const PS = ps?.styleId ?? idIn(ps, ["id", "styleId"]);
  if (PS) created.styles.push(PS);
  const ts = await step("text style", "create_text_style", { name: "MCP/Heading", fontFamily: "Inter", fontStyle: "Bold", fontSize: 24, lineHeight: "130%", letterSpacing: -0.2 }, (d) => need(d.styleId, JSON.stringify(d)));
  const TS = ts?.styleId ?? idIn(ts, ["id", "styleId"]);
  if (TS) created.styles.push(TS);
  if (es?.id) await step("apply effect style", "apply_style", { nodeId: CARD, styleId: es.id, property: "effects" }, null);
  if (PS) await step("apply paint style (core)", "apply_paint_style", { nodeId: ids.dot, styleId: PS, target: "fill" }, null);
  if (TS) await step("apply text style", "apply_style", { nodeId: ids.title, styleId: TS, property: "text" }, null);
  await step("style range by textStyle", "style_text_range", { nodeId: ids.body, start: 0, end: 7, style: { textStyle: "MCP/Heading" } }, null);
  await step("local styles", "get_local_styles", { type: "ALL" }, (d) => need(JSON.stringify(d).includes("MCP/Brand"), "missing"));
  await step("search styles", "search_styles", { nameContains: "MCP/" }, (d) => need(JSON.stringify(d).includes("MCP/Heading"), "missing"));
  await step("styles (core)", "get_styles", {}, (d) => need(JSON.stringify(d).includes("MCP/Shadow md"), "missing"));
  if (gs?.id) await step("apply grid style", "apply_style", { nodeId: CARD, styleId: gs.id, property: "grid" }, null);
  await step("layout grids", "set_layout_grids", { nodeId: CARD, layoutGrids: [{ pattern: "GRID", sectionSize: 8 }] }, null);
  await step("description", "set_description", { nodeId: PS ?? es?.id, description: "Brand color" }, null);

  // ---- components, properties, instances
  const compSpec = {
    type: "FRAME", name: "Components", layout: { mode: "HORIZONTAL", gap: 24, padding: 24 }, fill: "#F3F4F6",
    children: [
      { type: "COMPONENT", key: "btn", name: "Button", layout: { mode: "HORIZONTAL", gap: 8, padding: [10, 16] }, fill: "#7C3AED", radius: 8, children: [
        { type: "RECTANGLE", key: "btnIcon", name: "Icon", width: 16, height: 16, fill: "#FFFFFF" },
        { type: "TEXT", key: "btnLabel", name: "Label", text: "Click", color: "#FFFFFF", fontSize: 14, fontWeight: 600 },
      ] },
      { type: "COMPONENT", key: "alt", name: "Alt icon", width: 16, height: 16, fill: "#F59E0B" },
    ],
  };
  const comps = await step("build components", "build_screen", { spec: compSpec, x: 0, y: 900, select: false }, (d) => need(d.ids?.btn, JSON.stringify(d).slice(0, 200)));
  const BTN = comps?.ids?.btn;
  if (BTN) {
    await step("add TEXT prop", "add_component_property", { nodeId: BTN, name: "Label", type: "TEXT", defaultValue: "Click" }, (d) => need(d.propertyKey?.startsWith("Label#"), JSON.stringify(d)));
    await step("bind TEXT prop", "bind_component_property", { nodeIds: [comps.ids.btnLabel], field: "characters", propertyName: "Label" }, (d) => need(d.results[0].componentPropertyReferences?.characters, JSON.stringify(d)));
    await step("add BOOLEAN prop", "add_component_property", { nodeId: BTN, name: "Show icon", type: "BOOLEAN", defaultValue: true }, null);
    await step("bind BOOLEAN prop", "bind_component_property", { nodeIds: [comps.ids.btnIcon], field: "visible", propertyName: "Show icon" }, null);
    await step("add INSTANCE_SWAP prop", "add_component_property", { nodeId: BTN, name: "Swap", type: "INSTANCE_SWAP", defaultValue: comps.ids.alt }, null);
    await step("edit prop", "edit_component_property", { nodeId: BTN, propertyName: "Show icon", name: "Has icon" }, (d) => need(d.propertyKey.startsWith("Has icon#"), JSON.stringify(d)));
    await step("delete prop", "delete_component_property", { nodeId: BTN, propertyName: "Swap" }, (d) => need(!JSON.stringify(d.definitions).includes("Swap#"), "still there"));
    await step("component doc", "generate_component_doc", { nodeId: BTN }, (d) => need(String(d).includes("Has icon"), String(d).slice(0, 200)));
    fs.writeFileSync(path.join(SP, "Button.tsx"), "export interface ButtonProps { label: string; hasIcon?: boolean; size?: 'sm' | 'lg' }\n");
    await step("design parity", "check_design_parity", { nodeId: BTN, codePath: path.join(SP, "Button.tsx") }, (d) => need(typeof d.parityScore === "number", JSON.stringify(d)));
    const i1 = await step("instance 1", "create_instance", { componentId: BTN, parentId: PAGE, x: 400, y: 900 }, (d) => need(idIn(d), JSON.stringify(d)));
    const i2 = await step("instance 2", "create_instance", { componentId: BTN, parentId: PAGE, x: 400, y: 980 }, null);
    const I1 = idIn(i1), I2 = idIn(i2);
    if (I1 && I2) {
      await step("set instance props", "set_instance_properties", { nodeIds: [I1], properties: { Label: "Buy now", "Has icon": false } }, (d) => need(Object.values(d.results[0].componentProperties).includes("Buy now"), JSON.stringify(d)));
      const sub = await call("get_children", { parentId: I1 });
      const subRect = allIds(sub.data).find((x) => x.startsWith("I"));
      if (subRect) await call("set_fills", { nodeId: subRect, fills: "#000000" });
      await step("get overrides", "get_instance_overrides", { nodeId: I1 }, (d) => need(d.mainComponent?.name === "Button" && d.overrides.length >= 1, JSON.stringify(d).slice(0, 220)));
      await step("copy overrides", "copy_instance_overrides", { sourceId: I1, targetIds: [I2] }, (d) => need(d.results[0].copied >= 1, JSON.stringify(d)));
      await step("verify copy", "get_instance_overrides", { nodeId: I2 }, (d) => need(Object.values(d.componentProperties).includes("Buy now"), JSON.stringify(d.componentProperties)));
      await step("reset overrides", "reset_instance_overrides", { nodeIds: [I2] }, null);
      await step("verify reset", "get_instance_overrides", { nodeId: I2 }, (d) => need(Object.values(d.componentProperties).includes("Click"), JSON.stringify(d.componentProperties)));
      await step("find instances", "find_instances", { nodeId: BTN }, (d) => need(d.total === 2, JSON.stringify(d).slice(0, 200)));
      await step("swap instance", "swap_instance", { instanceId: I2, newComponentId: comps.ids.alt }, null);
      await step("detach instance", "detach_instance", { nodeId: I2 }, null);
    }
    await step("list components", "list_components", { query: "Button", allPages: false }, (d) => need(JSON.stringify(d).includes("Button"), "missing"));
    await step("search components", "search_components", { nameContains: "Button" }, (d) => need(JSON.stringify(d).includes("Button"), "missing"));
  }
  // variants + arrange
  const varSpec = {
    type: "FRAME", name: "Variant holder", layout: { mode: "HORIZONTAL", gap: 10 }, fill: null,
    children: ["Small,Default", "Small,Hover", "Large,Default", "Large,Hover"].map((v, i) => {
      const [s, st] = v.split(",");
      return { type: "COMPONENT", key: `v${i}`, name: `Size=${s}, State=${st}`, width: s === "Small" ? 80 : 120, height: s === "Small" ? 32 : 44, fill: st === "Hover" ? "#6D28D9" : "#7C3AED", radius: 6 };
    }),
  };
  const vs = await step("build variants", "build_screen", { spec: varSpec, x: 0, y: 1100, select: false }, null);
  if (vs) {
    const set = await step("combine variants", "combine_as_variants", { nodeIds: [vs.ids.v0, vs.ids.v1, vs.ids.v2, vs.ids.v3], parentId: PAGE, name: "Chip" }, (d) => need(idIn(d), JSON.stringify(d)));
    const SET = idIn(set);
    if (SET) {
      await step("arrange variants", "arrange_component_set", { nodeId: SET, columnProperty: "State", gap: 16, padding: 20 }, (d) => need(d.rows.length === 2 && d.columns.values.length === 2, JSON.stringify(d)));
      await step("find variant instances", "find_instances", { nodeId: SET }, (d) => need(d.total === 0, JSON.stringify(d)));
    }
  }
  const cfn = await step("component from node", "create_component_from_node", { nodeId: ids.dot, name: "Dot" }, null);
  await step("create component (toolkit)", "create_component", { name: "Empty comp", width: 40, height: 40, parentId: PAGE, x: 600, y: 900 }, null);

  // ---- vector / shapes / mask
  const star = await step("star", "create_polygon", { x: 0, y: 1400, width: 80, height: 80, pointCount: 5, innerRadius: 0.4, fills: "#F59E0B", parentId: PAGE }, (d) => need(idIn(d), JSON.stringify(d)));
  const poly = await step("hexagon", "create_polygon", { x: 50, y: 1400, width: 80, height: 80, pointCount: 6, fills: "#3B82F6", parentId: PAGE }, null);
  await step("vector path", "create_vector", { x: 200, y: 1400, data: "M 0 100 L 100 100 L 50 0 Z", fills: "#10B981", parentId: PAGE }, (d) => need(idIn(d), JSON.stringify(d)));
  if (star && poly) {
    const u = await step("union", "boolean_operation", { operation: "UNION", nodeIds: [idIn(star), idIn(poly)], name: "Union shape" }, (d) => need(idIn(d), JSON.stringify(d)));
    if (u) await step("blend mode", "set_blend_mode", { nodeId: idIn(u), blendMode: "MULTIPLY" }, null);
  }
  const line = await step("line", "create_line", { x: 300, y: 1400, length: 120, strokeWeight: 6, strokes: "#111827", parentId: PAGE }, null);
  if (line) await step("outline stroke", "outline_stroke", { nodeIds: [idIn(line)], keepOriginal: true }, (d) => need(d.results[0].outlinedId, JSON.stringify(d)));
  const e1 = await step("ellipse (toolkit)", "create_ellipse", { x: 500, y: 1400, width: 60, height: 60, fills: "#EF4444", parentId: PAGE }, null);
  const r1 = await step("rect (core)", "create_shape", { shapeType: "RECTANGLE", x: 480, y: 1380, width: 100, height: 100, fillHex: "#22C55E", parentId: PAGE }, null);
  if (e1 && r1) {
    const g = await step("group", "group_nodes", { nodeIds: [idIn(e1), idIn(r1)], name: "Masked" }, (d) => need(idIn(d), JSON.stringify(d)));
    await step("mask", "set_mask", { nodeIds: [idIn(r1)] === undefined ? [] : [idIn(e1)], isMask: true }, (d) => need(d.results[0].isMask === true, JSON.stringify(d)));
    if (g) await step("reorder", "reorder_node", { nodeId: idIn(e1), position: "back" }, null);
  }

  // ---- layout & geometry (core + toolkit)
  await step("node props", "set_node_properties", { nodeId: ids.chip2, name: "Chip 2", opacity: 0.9 }, null);
  await step("solid fill", "set_solid_fill", { nodeId: ids.chip2, hex: "#0EA5E9" }, null);
  await step("gradient", "set_gradient_fill", { nodeId: ids.photo, gradientType: "LINEAR", gradientStops: [{ position: 0, hex: "#7C3AED" }, { position: 1, hex: "#0EA5E9" }] }, null);
  await step("effects", "set_effects", { nodeId: ids.row, effects: [{ type: "DROP_SHADOW", color: "#000000", opacity: 0.2, offset: { x: 0, y: 2 }, radius: 6 }] }, null);
  await step("stroke props", "set_stroke_properties", { nodeId: ids.chip2, strokeWeight: 2, strokeAlign: "INSIDE" }, null);
  await step("strokes (toolkit)", "set_strokes", { nodeId: ids.chip2, strokes: "#111827", strokeWeight: 2 }, null);
  await step("fills (toolkit)", "set_fills", { nodeId: ids.chip2, fills: "#F472B6" }, null);
  await step("corner radius", "set_corner_radius", { nodeId: ids.chip2, radius: 10 }, null);
  await step("auto layout", "set_auto_layout", { nodeId: ids.row, layoutMode: "HORIZONTAL", itemSpacing: 12 }, null);
  await step("layout align", "set_layout_align", { nodeId: ids.body, layoutAlign: "STRETCH" }, null);
  await step("size limits", "set_size_limits", { nodeIds: [CARD], minWidth: 320, maxWidth: 480 }, null);
  await step("clips content", "set_clips_content", { nodeIds: [CARD], clipsContent: true }, null);
  await step("rotation", "set_rotation", { nodeIds: [ids.icon], rotation: 15 }, null);
  await step("visibility", "set_node_visibility", { items: [{ nodeId: ids.dot, visible: false }] }, null);
  await step("visibility back", "set_node_visibility", { items: [{ nodeId: ids.dot, visible: true }] }, null);
  const f1 = await step("frame (core)", "create_frame", { name: "F1", parentId: PAGE, x: 800, y: 0, width: 100, height: 100, fillHex: "#E5E7EB" }, null);
  const f2 = await step("frame 2", "create_frame", { name: "F2", parentId: PAGE, x: 950, y: 0, width: 100, height: 100 }, null);
  const f3 = await step("frame 3", "create_frame", { name: "F3", parentId: PAGE, x: 1300, y: 0, width: 100, height: 100 }, null);
  const t1 = await step("text (core)", "create_text", { name: "T1", parentId: PAGE, characters: "Standalone", x: 800, y: 150 }, null);
  if (f1 && f2 && f3) {
    const F = [idIn(f1), idIn(f2), idIn(f3)];
    await step("distribute h", "distribute_horizontally", { nodeIds: F }, null);
    await step("distribute v", "distribute_vertically", { nodeIds: F }, null);
    await step("align grid", "align_to_grid", { nodeIds: F, gridSize: 8 }, null);
    await step("place below", "place_below", { nodeId: F[1], relativeToId: F[0], gap: 20 }, null);
    await step("place right", "place_right_of", { nodeId: F[2], relativeToId: F[0], gap: 20 }, null);
    await step("move (toolkit)", "move_nodes", { nodeIds: [F[2]], x: 10, y: 0, relative: true }, null);
    await step("resize (toolkit)", "resize_nodes", { nodeIds: [F[2]], width: 120, height: 90 }, null);
    await step("clone (toolkit)", "clone_nodes", { nodeIds: [F[2]], offset: { x: 0, y: 200 } }, null);
    await step("duplicate", "duplicate_nodes", { nodeIds: [F[0]] }, null);
    await step("duplicate offset", "duplicate_with_offset", { nodeIds: [F[0]], offsetX: 0, offsetY: 400 }, null);
    if (t1) await step("reparent", "reparent_nodes", { nodeIds: [idIn(t1)], parentId: F[0] }, null);
    if (t1) await step("constraints", "set_node_constraints", { nodeId: idIn(t1), horizontal: "STRETCH", vertical: "CENTER" }, null);
    const grp = await step("group 2", "group_nodes", { nodeIds: [F[1], F[2]], name: "G" }, null);
    if (grp) await step("ungroup (core)", "ungroup_node", { nodeId: idIn(grp) }, null);
    const grp2 = await step("group 3", "group_nodes", { nodeIds: [F[1], F[2]], name: "G2" }, null);
    if (grp2) await step("ungroup (toolkit)", "ungroup_nodes", { nodeIds: [idIn(grp2)] }, null);
    await step("rename batch", "rename_nodes", { nodeIds: F, pattern: "Frame {n:2} ({w}x{h})" }, (d) => need(d.renamed === 3 && d.changes[0].to.startsWith("Frame 01"), JSON.stringify(d).slice(0, 200)));
    await step("rename find/replace", "rename_nodes", { scopeId: CARD, types: ["RECTANGLE"], find: "Rectangle", replace: "Swatch", dryRun: true }, (d) => need(d.renamed >= 1, JSON.stringify(d)));
    // prototype
    await step("reactions", "set_reactions", { nodeId: F[0], reactions: [{ trigger: { type: "ON_CLICK" }, actions: [{ type: "NODE", destinationId: F[1], navigation: "NAVIGATE", transition: null }] }] }, null);
    await step("add reaction", "add_reaction", { nodeId: F[1], trigger: { type: "ON_CLICK" }, action: { type: "NODE", destinationId: F[0], navigation: "NAVIGATE" } }, null);
    await step("proto connections", "get_prototype_connections", { nodeId: F[0] }, (d) => need(JSON.stringify(d).includes(F[1]), JSON.stringify(d).slice(0, 200)));
    await step("flow start", "set_flow_starting_point", { nodeId: F[0], flowName: "MCP flow" }, null);
    await step("trace flow", "trace_prototype_flow", { nodeId: F[0] }, (d) => need(JSON.stringify(d).includes(F[1]), JSON.stringify(d).slice(0, 200)));
    await step("remove reaction", "remove_reaction", { nodeId: F[1], index: 0 }, null);
    await step("selection", "set_selection", { nodeIds: [F[0]] }, null);
    await step("get selection", "get_selection", {}, (d) => need(JSON.stringify(d).includes(F[0]), "not selected"));
    await step("zoom", "scroll_and_zoom_into_view", { nodeIds: [CARD] }, null);
  }
  const sec = await step("section (core)", "create_section", { name: "S1", parentId: PAGE, x: 1600, y: 0, width: 300, height: 300 }, null);
  if (sec) {
    await step("section update", "set_section", { nodeId: idIn(sec), name: "S1 updated", devStatus: "READY_FOR_DEV" }, null);
    await step("fit section", "fit_to_content", { nodeId: idIn(sec), padding: 40 }, null);
  }
  fs.writeFileSync(path.join(SP, "layers.json"), JSON.stringify({ type: "FRAME", x: 0, y: 0, width: 200, height: 80, name: "html", fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }], children: [{ type: "TEXT", x: 10, y: 10, width: 120, height: 20, characters: "From HTML", fontSize: 14, fontFamily: "Inter" }] }));
  await step("import html", "import_html_layers", { source: "layers.json", parentId: PAGE, x: 1600, y: 600 }, null);

  // ---- effects
  for (const preset of ["glass", "glassmorphism", "noise", "duotone-noise", "texture", "neon", "neumorphism", "elevation-3", "progressive-blur", "long-shadow"]) {
    await step(`effect ${preset}`, "apply_effects", { nodeIds: [ids.chip2], preset, color: "#7C3AED" }, (d) => need(d.results[0].effects.length >= 1, JSON.stringify(d)));
  }
  await step("raw effects append", "apply_effects", { nodeIds: [ids.chip2], mode: "append", effects: [{ type: "GLASS", depth: 30 }, { type: "NOISE", noiseType: "MULTITONE", opacity: 0.3 }] }, (d) => need(d.results[0].effects.includes("GLASS") && d.results[0].effects.includes("NOISE"), JSON.stringify(d)));
  const eps = await step("preset effect style", "create_effect_style", { name: "MCP/Glow", preset: "glow", color: "#22D3EE" }, (d) => need(d.id, JSON.stringify(d)));
  if (eps?.id) created.styles.push(eps.id);
  const elev = await step("elevation styles", "create_elevation_styles", { prefix: "MCP Elevation", levels: 3 }, (d) => need(d.styles.length === 3, JSON.stringify(d)));
  for (const s of elev?.styles ?? []) created.styles.push(s.id);

  // ---- read tools
  await step("get node", "get_node", { nodeId: CARD }, (d) => need(JSON.stringify(d).includes("Test Card"), "missing"));
  await step("get nodes", "get_nodes", { nodeIds: [CARD, ids.title], depth: "compact" }, null);
  await step("children", "get_children", { parentId: CARD }, (d) => need(JSON.stringify(d).includes("Title"), "missing"));
  await step("search nodes", "search_nodes", { parentId: CARD, nameContains: "Title" }, (d) => need(JSON.stringify(d).includes(ids.title), "missing"));
  await step("layout tree", "get_layout_tree", { rootId: CARD }, null);
  await step("document", "get_document", {}, (d) => need(JSON.stringify(d).includes("Test Card"), "missing"));
  await step("metadata", "get_metadata", {}, (d) => need(JSON.stringify(d).includes("MCP tool test"), JSON.stringify(d).slice(0, 200)));
  await step("design context", "get_design_context", { depth: 2 }, null);
  await step("screenshot", "get_screenshot", { nodeIds: [CARD], scale: 0.5 }, null);
  const shotDir = path.join(SP, "live-shots");
  fs.rmSync(shotDir, { recursive: true, force: true });
  const shots = await step("save screenshots", "save_screenshots", { items: [{ nodeId: CARD, outputPath: path.join(shotDir, "card.png") }, { nodeId: ids.photo, outputPath: path.join(shotDir, "photo.png") }], format: "PNG", scale: 1 }, (d) => need(fs.existsSync(path.join(shotDir, "card.png")), JSON.stringify(d).slice(0, 200)));
  await step("fonts", "list_fonts", { query: "Inter", limit: 5 }, (d) => need(JSON.stringify(d).includes("Inter"), "no Inter"));
  await step("css", "get_css", { nodeId: CARD, depth: 1 }, (d) => need(d.nodes.length > 1 && d.nodes[0].css, JSON.stringify(d).slice(0, 200)));
  await step("lint", "lint_design", { nodeId: CARD }, null);
  await step("a11y", "audit_accessibility", { nodeId: CARD }, null);
  await step("ds report", "design_system_report", { allPages: false }, null);
  await step("viewport after", "get_viewport", {}, (d) => need(d.currentPage.id === PAGE, "page changed"));
  await step("notify", "notify", { message: "figma-mcp-unified test run" }, null);

  // ---- codegen + visual diff
  await step("codegen react/tailwind", "generate_code", { nodeId: CARD }, (d) => need(String(d).includes("export default function TestCard") && String(d).includes("<svg"), String(d).slice(0, 200)));
  const genDir = path.join(SP, "live-gen");
  fs.rmSync(genDir, { recursive: true, force: true });
  await step("codegen html → files", "generate_code", { nodeId: CARD, framework: "html", styling: "css", outputDir: genDir }, (d) => {
    need(fs.existsSync(path.join(genDir, "index.html")), "no index.html");
    const html = fs.readFileSync(path.join(genDir, "index.html"), "utf8");
    need(/assets\/[0-9a-f]+\.png/.test(html) && /assets\/.*\.svg/.test(html), "asset refs missing");
    return `${d.written.length} files`;
  });
  if (shots) {
    await step("compare same", "compare_images", { imagePath: path.join(shotDir, "card.png"), nodeId: CARD, scale: 1, diffOutputPath: path.join(shotDir, "diff-same.png") }, (d) => need(d.mismatchPercent < 1, JSON.stringify(d).slice(0, 200)));
    await step("compare different", "compare_images", { imagePath: path.join(shotDir, "photo.png"), nodeId: CARD }, (d) => need(d.mismatchPercent > 5 && d.regions.length > 0, JSON.stringify(d).slice(0, 200)));
  }

  // ---- checkpoints & change log
  const cp = await step("checkpoint create", "checkpoint", { action: "create", nodeId: CARD, label: "before edit" }, (d) => need(d.checkpointId, JSON.stringify(d)));
  await step("checkpoint list", "checkpoint", { action: "list" }, (d) => need(d.checkpoints.some((c) => c.checkpointId === cp?.checkpointId), JSON.stringify(d).slice(0, 200)));
  await call("set_node_properties", { nodeId: CARD, name: "Card (edited)" });
  await step("restore needs flag", "checkpoint", { action: "restore", checkpointId: cp?.checkpointId }, null, { expectError: true }).then(() => {
    const last = results[results.length - 1];
    last.pass = !last.pass;
    last.note = last.pass ? "refused without replaceCurrent (expected)" : "restored without replaceCurrent";
  });
  const rs = await step("checkpoint restore", "checkpoint", { action: "restore", checkpointId: cp?.checkpointId, replaceCurrent: true }, (d) => need(d.restoredId && d.replaced === CARD, JSON.stringify(d)));
  if (rs) await step("restored name", "get_node", { nodeId: rs.restoredId }, (d) => need(JSON.stringify(d).includes('"Test Card"'), "name not restored"));
  await step("checkpoint delete", "checkpoint", { action: "delete", checkpointId: cp?.checkpointId }, null);
  const cpl = await call("checkpoint", { action: "list" });
  if (cpl.data?.pageId) created.pages.push(cpl.data.pageId);
  await step("document changes", "get_document_changes", { limit: 50 }, (d) => need(d.total > 5 && d.changes.some((c) => c.origin === "LOCAL"), JSON.stringify(d).slice(0, 200)));
  const cur = (await call("get_document_changes", { limit: 1 })).data?.cursor;
  const live = await call("search_nodes", { parentId: rs?.restoredId ?? PAGE, nameContains: "Title" });
  const liveTitle = allIds(live.data)[0];
  const ch = await call("set_node_properties", { nodeId: liveTitle, opacity: 0.95 });
  console.log("edit for cursor test:", liveTitle, ch.ok);
  await step("changes since cursor", "get_document_changes", { since: cur }, (d) => need(d.total >= 1 && d.total < 10, JSON.stringify(d).slice(0, 200)));

  // ---- pages
  const dup = await step("duplicate page", "duplicate_page", { pageId: PAGE, name: "MCP tool test copy" }, (d) => need(idIn(d), JSON.stringify(d)));
  if (dup) {
    created.pages.push(idIn(dup));
    await step("rename page", "rename_page", { pageId: idIn(dup), name: "MCP tool test copy 2" }, null);
    await step("reorder page", "reorder_page", { pageId: idIn(dup), index: 0 }, null);
    if (f1) await step("move to page", "move_to_page", { nodeIds: [idIn(f1)], targetPageId: idIn(dup), x: 0, y: 0 }, null);
  }

  // ---- library (best effort)
  const libs = await step("library collections", "list_library_variables", {}, (d) => `${d.collections.length} collections`);
  if (libs?.collections?.length) {
    const vars = await step("library variables", "list_library_variables", { collectionKey: libs.collections[0].key }, (d) => need(d.variables.length >= 0, ""));
    if (vars?.variables?.length) await step("import library var", "import_library_variable", { keys: [vars.variables[0].key] }, (d) => need(d.imported[0].id, JSON.stringify(d)));
  }
  await step("import style bad key (expect error)", "import_library_style", { keys: ["0000000000000000000000000000000000000000"] }, null, { expectError: true }).then(() => {
    const last = results[results.length - 1];
    last.pass = !last.pass || last.note.includes("imported");
    last.note = "error path ok";
  });

  // ---- Dev Mode desktop MCP passthrough
  await step("desktop tools", "desktop_mcp_tools", {}, (d) => need(Array.isArray(d) || JSON.stringify(d).includes("get_design_context"), JSON.stringify(d).slice(0, 200)), { fileKey: null });

  // ---- motion (beta API; may be unavailable)
  await step("motion styles", "get_motion_styles", {}, null);
  const LIVE = rs?.restoredId ?? CARD;
  await step("keyframe track", "apply_manual_keyframe_track", { nodeId: LIVE, field: { type: "PROPERTY", name: "TRANSLATION_X" }, track: { baseValue: { type: "FLOAT", value: 0 }, keyframes: [{ timelinePosition: 0, value: { type: "FLOAT", value: 0 } }, { timelinePosition: 0.3, value: { type: "FLOAT", value: 120 } }] } }, null);
  const mot = await step("node motion", "get_node_motion", { nodeId: LIVE }, null);
  const tl = mot?.timelines?.[0]?.id ?? JSON.stringify(mot ?? {}).match(/"timelines":\[\{"id":"([^"]+)"/)?.[1];
  if (tl) await step("timeline duration", "set_timeline_duration", { nodeId: LIVE, timelineId: tl, duration: 1.2 }, null);
  else console.log("no timeline in", JSON.stringify(mot).slice(0, 300));
  await step("remove keyframe track", "remove_manual_keyframe_track", { nodeId: LIVE, field: { type: "PROPERTY", name: "TRANSLATION_X" } }, null);
  const ms = (await call("get_motion_styles", {})).data;
  const ms0 = (Array.isArray(ms) ? ms : ms?.styles ?? ms?.animationStyles ?? [])[0];
  const styleId = ms0?.styleId ?? ms0?.id;
  if (styleId) {
    await step("apply animation style", "apply_animation_style", { nodeId: LIVE, styleId }, null);
    await step("remove animation style", "remove_animation_style", { nodeId: LIVE }, null);
  } else console.log("motion styles:", JSON.stringify(ms).slice(0, 300));
  await step("dev mode context", "get_code_context", { nodeId: LIVE }, null, { fileKey: null });
  await step("dev mode call", "desktop_mcp_call", { tool: "get_metadata", arguments: { nodeId: LIVE } }, null, { fileKey: null });
  const tmp = await call("create_frame", { name: "to delete", parentId: PAGE, x: 3000, y: 0, width: 10, height: 10 });
  await step("delete needs confirm", "delete_nodes", { nodeIds: [idIn(tmp.data)], confirm: false }, null).then(() => { const l = results[results.length - 1]; l.pass = !l.pass; l.note = "refused without confirm"; });
  await step("delete nodes", "delete_nodes", { nodeIds: [idIn(tmp.data)], confirm: true }, null);

  // run_script gated
  const rsr = await call("run_script", { code: "return figma.currentPage.name" });
  const gated = !rsr.ok && /disabled/.test(JSON.stringify(rsr.data));
  results.push({ label: "run_script (gated unless enabled)", name: "run_script", pass: (rsr.ok && JSON.stringify(rsr.data).includes("MCP tool test")) || gated, note: gated ? "disabled by design (FIGMA_BRIDGE_ENABLE_RUN_SCRIPT not set on the running bridge)" : JSON.stringify(rsr.data).slice(0, 120) });
}

async function figjam() {
  await step("figjam viewport", "get_viewport", {}, (d) => need(d.editorType === "figjam", d.editorType));
  const spot = await step("figjam free space", "find_free_space", { margin: 300 }, null);
  const sec = await step("section", "create_section", { name: "MCP test", x: spot?.x ?? 0, y: spot?.y ?? 0, width: 1400, height: 900 }, (d) => need(idIn(d), JSON.stringify(d)));
  const SEC = idIn(sec);
  if (!SEC) throw new Error("no section");
  created.nodes.push(SEC);
  const st = await step("sticky", "create_sticky", { parentId: SEC, characters: "Idea one", x: 40, y: 60 }, (d) => need(idIn(d), JSON.stringify(d)));
  const STICKY = idIn(st);
  if (STICKY) {
    await step("sticky wide", "set_sticky", { nodeId: STICKY, isWideWidth: true }, null);
    await step("sticky text", "set_text_content", { nodeId: STICKY, text: "Idea one (edited)" }, null);
  }
  const sh = await step("shape with text", "create_shape_with_text", { parentId: SEC, shapeType: "ROUNDED_RECTANGLE", characters: "Decision", x: 420, y: 60 }, (d) => need(idIn(d), JSON.stringify(d)));
  const SHAPE = idIn(sh);
  if (SHAPE) await step("shape type", "set_shape_type", { nodeId: SHAPE, shapeType: "DIAMOND" }, null);
  if (STICKY && SHAPE) {
    const cn = await step("connector", "create_connector", { parentId: SEC, startNodeId: STICKY, endNodeId: SHAPE }, (d) => need(idIn(d), JSON.stringify(d)));
    if (cn) await step("connector edit", "set_connector", { nodeId: idIn(cn), lineType: "STRAIGHT", endCap: "ARROW_LINES", text: "yes" }, null);
  }
  const tb = await step("table", "create_table", { parentId: SEC, x: 40, y: 320, numRows: 2, numColumns: 2, cells: [{ row: 0, column: 0, text: "Task" }, { row: 0, column: 1, text: "Owner" }, { row: 1, column: 0, text: "Test" }] }, (d) => need(idIn(d), JSON.stringify(d)));
  const TB = idIn(tb);
  if (TB) {
    await step("table cell", "set_table_cell", { nodeId: TB, row: 1, column: 1, text: "Agent" }, null);
    await step("insert row", "insert_table_row", { nodeId: TB, rowIndex: 1 }, null);
    await step("insert col", "insert_table_column", { nodeId: TB, columnIndex: 1 }, null);
    await step("resize row", "resize_table_row", { nodeId: TB, rowIndex: 0, height: 60 }, null);
    await step("resize col", "resize_table_column", { nodeId: TB, columnIndex: 0, width: 220 }, null);
    await step("move row", "move_table_row", { nodeId: TB, fromIndex: 1, toIndex: 2 }, null);
    await step("move col", "move_table_column", { nodeId: TB, fromIndex: 1, toIndex: 2 }, null);
    await step("remove row", "remove_table_row", { nodeId: TB, rowIndex: 2 }, null);
    await step("remove col", "remove_table_column", { nodeId: TB, columnIndex: 2 }, null);
  }
  const cb = await step("code block", "create_code_block", { parentId: SEC, x: 700, y: 320, code: "const a = 1;", codeLanguage: "TYPESCRIPT" }, (d) => need(idIn(d), JSON.stringify(d)));
  if (cb) await step("code block edit", "set_code_block", { nodeId: idIn(cb), code: "print('hi')", codeLanguage: "PYTHON" }, null);
  await step("link preview", "create_link_preview", { parentId: SEC, x: 700, y: 600, url: "https://www.figma.com" }, null);
  await step("read board (section)", "read_board", { nodeId: SEC }, (d) => need(d.counts.stickies === 1 && d.counts.connectors === 1 && d.counts.tables === 1 && d.edges.length === 1, JSON.stringify(d.counts)));
  const dg = await step("mermaid diagram", "create_diagram", { mermaid: "flowchart LR\n  A[Start] --> B{Logged in?}\n  B -->|yes| C([Dashboard])\n  B -- no --> D[(Login)]\n  D -.-> B", sectionName: "MCP diagram", x: (spot?.x ?? 0) + 1600, y: spot?.y ?? 0 }, (d) => need(Object.keys(d.nodes).length === 4 && d.connectors.length === 4 && d.sectionId, JSON.stringify(d)));
  if (dg?.sectionId) {
    created.nodes.push(dg.sectionId);
    await step("read diagram", "read_board", { nodeId: dg.sectionId }, (d) => need(d.counts.shapes === 4 && d.edges.length === 4 && d.edges.some((e) => e.label === "yes"), JSON.stringify(d.counts)));
  }
  await step("nodes/edges diagram", "create_diagram", { nodes: [{ id: "a", label: "One" }, { id: "b", label: "Two", shape: "circle", color: "#FDE68A" }], edges: [{ from: "a", to: "b", label: "next" }], direction: "TB", sectionName: "MCP diagram 2", x: (spot?.x ?? 0) + 1600, y: (spot?.y ?? 0) + 900 }, (d) => {
    if (d.sectionId) created.nodes.push(d.sectionId);
    need(d.connectors.length === 1, JSON.stringify(d));
  });
  await step("figjam colors", "get_colors_used", { nodeId: SEC }, null);
  await step("figjam text scan", "scan_text_nodes", { nodeId: SEC }, null);
}

async function slides() {
  const before = await step("list slides", "list_slides", {}, (d) => need(Array.isArray(d.rows), JSON.stringify(d)));
  const sl = await step("create slide", "create_slide", { name: "MCP test slide" }, (d) => need(d.id, JSON.stringify(d)));
  if (!sl?.id) return;
  created.nodes.push(sl.id);
  await step("build into slide", "build_screen", { parentId: sl.id, select: false, spec: { type: "FRAME", name: "Slide content", layout: { mode: "VERTICAL", gap: 24, padding: 80 }, fill: null, children: [{ type: "TEXT", text: "Figma MCP Unified", fontSize: 72, fontWeight: 700 }, { type: "TEXT", text: "Built by an agent", fontSize: 32 }] } }, (d) => need(d.rootId, JSON.stringify(d)));
  await step("slide transition", "set_slide_transition", { nodeIds: [sl.id], style: "SMART_ANIMATE", duration: 0.6, curve: "EASE_IN_AND_OUT" }, null);
  const now = (await call("list_slides", {})).data;
  if (now?.rows) {
    const grid = now.rows.map((r) => r.slides.map((s) => s.id).filter((id) => id !== sl.id));
    grid[0].unshift(sl.id);
    await step("reorder slides", "reorder_slides", { grid: grid.filter((r) => r.length) }, (d) => need(d.rows[0].slides[0].id === sl.id, JSON.stringify(d.rows[0])));
  }
  await step("focus slide", "focus_slide", { nodeId: sl.id, view: "single-slide" }, (d) => need(d.focusedSlide === sl.id, JSON.stringify(d)));
  await step("back to grid", "focus_slide", { view: "grid" }, null);
  await step("slide effects", "apply_effects", { nodeIds: [sl.id], preset: "noise" }, null);
  await step("slide css", "get_css", { nodeId: sl.id }, null);
  if (before?.focusedSlide?.id) await call("focus_slide", { nodeId: before.focusedSlide.id });
}

for (const MODE of MODES) {
  FILE = editors[MODE].fileKey;
  origPage = editors[MODE].page;
  console.log(`\n===== ${MODE}: ${editors[MODE].fileName} =====`);
  try {
    if (MODE === "figma") await design();
    if (MODE === "figjam") await figjam();
    if (MODE === "slides") await slides();
  } catch (e) {
    console.log("ABORT:", e.message);
  }
  // ---- cleanup for this file
  if (created.nodes.length) {
    const r = await call("delete_nodes", { nodeIds: created.nodes.splice(0), confirm: true });
    results.push({ label: `cleanup nodes (${MODE})`, name: "delete_nodes", pass: r.ok, note: r.ok ? "" : JSON.stringify(r.data).slice(0, 200) });
  }
  for (const s of created.styles.splice(0)) await call("delete_style", { styleId: s });
  for (const c of created.collections.splice(0)) await call("delete_variable_collection", { collectionId: c });
  if (MODE === "figma" && origPage?.id) await call("set_current_page", { pageId: origPage.id });
  for (const p of created.pages.splice(0).reverse()) {
    const r = await call("delete_page", { pageId: p });
    results.push({ label: `cleanup page ${p}`, name: "delete_page", pass: r.ok, note: r.ok ? "" : JSON.stringify(r.data).slice(0, 200) });
  }
}
{
  tested.add("delete_style");
  tested.add("delete_variable_collection");
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed; ${tested.size} tools exercised`);
  for (const f of failed) console.log(`  FAIL ${f.name} — ${f.label}: ${f.note}`);
  const untested = [...allTools].filter((t) => !tested.has(t));
  console.log(`untested (${untested.length}): ${untested.join(" ")}`);
  fs.writeFileSync(path.join(SP, "live-results.json"), JSON.stringify({ results, untested }, null, 1));
  console.log(`details: ${path.join(SP, "live-results.json")}`);
  await client.close();
  process.exitCode = failed.length ? 1 : 0;
}
