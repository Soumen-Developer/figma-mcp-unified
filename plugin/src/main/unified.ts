/**
 * figma-mcp-unified plugin handlers: screen builder, fonts/components,
 * design-system lint, accessibility audit, DS report, variables import/export,
 * component info, plus routing of "tk:<command>" requests into the toolkit
 * command handlers.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { handleCommand as tkHandleCommand, safeClone as tkSafeClone } from "./toolkit/handlers.js";
import { handleExtrasRequest } from "./extras";

type Params = Record<string, any> | undefined;
type Rgba = { r: number; g: number; b: number; a: number };

export interface UnifiedResult {
  handled: boolean;
  data?: unknown;
}

/** Request types (besides tk:*) that change the document and are blocked in Dev Mode. */
const UNIFIED_EDIT_TYPES = new Set(["build_from_spec", "create_instance", "import_tokens", "set_description"]);

export async function handleUnifiedRequest(
  type: string,
  nodeIds: string[] | undefined,
  params: Params
): Promise<UnifiedResult> {
  if (type.startsWith("x_")) return handleExtrasRequest(type, nodeIds, params);

  if (type.startsWith("tk:")) {
    const command = type.slice(3);
    const payload: Record<string, unknown> = { ...(params ?? {}) };
    if (nodeIds?.length && payload.nodeId === undefined) payload.nodeId = nodeIds[0];
    let result: any;
    try {
      result = tkSafeClone(await tkHandleCommand(command, payload));
    } catch (err: any) {
      const code = err && err.code ? `${err.code}: ` : "";
      throw new Error(code + (err?.message ?? String(err)));
    }
    // Some toolkit handlers report failure as data instead of throwing.
    if (result && typeof result === "object" && result.error && !result.success) {
      const e = result.error;
      throw new Error(typeof e === "string" ? e : `${e.code ?? "ERROR"}: ${e.message ?? JSON.stringify(e)}`);
    }
    return { handled: true, data: result };
  }

  if (UNIFIED_EDIT_TYPES.has(type) && figma.editorType === "dev") {
    throw new Error(`${type} needs the design editor (Dev Mode is read-only).`);
  }

  switch (type) {
    case "build_from_spec":
      return { handled: true, data: await buildFromSpec(params ?? {}) };
    case "list_fonts":
      return { handled: true, data: await listFonts(params ?? {}) };
    case "list_components":
      return { handled: true, data: await listComponents(params ?? {}) };
    case "create_instance":
      return { handled: true, data: await createInstanceTool(params ?? {}) };
    case "lint_design":
      return { handled: true, data: await lintDesign(await scopeRoot(nodeIds), params ?? {}) };
    case "audit_accessibility":
      return { handled: true, data: await auditAccessibility(await scopeRoot(nodeIds), params ?? {}) };
    case "design_system_report":
      return { handled: true, data: await designSystemReport(params ?? {}) };
    case "get_local_variables":
      return { handled: true, data: await getLocalVariables() };
    case "import_tokens":
      return { handled: true, data: await importTokens(params ?? {}) };
    case "set_description":
      return { handled: true, data: await setDescription(nodeIds?.[0], params ?? {}) };
    case "get_component_info":
      return { handled: true, data: await getComponentInfo(nodeIds?.[0]) };
  }
  return { handled: false };
}

// ------------------------------------------------------------------ helpers

async function nodeById(id: string): Promise<BaseNode> {
  const node = await figma.getNodeByIdAsync(id);
  if (!node) throw new Error(`Node not found: ${id}`);
  return node;
}

/** The selection (if any), else the given node, else the current page. */
async function scopeRoot(nodeIds?: string[]): Promise<BaseNode[]> {
  if (nodeIds?.length) return Promise.all(nodeIds.map(nodeById));
  if (figma.currentPage.selection.length) return [...figma.currentPage.selection];
  return [figma.currentPage];
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export function parseColor(input: any): Rgba | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "object") {
    const big = input.r > 1 || input.g > 1 || input.b > 1;
    const d = big ? 255 : 1;
    return {
      r: clamp01(input.r / d),
      g: clamp01(input.g / d),
      b: clamp01(input.b / d),
      a: input.a === undefined ? 1 : clamp01(input.a),
    };
  }
  const s = String(input).trim();
  if (s === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/i);
  if (rgb) {
    const a = rgb[4] === undefined ? 1 : rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
    return { r: +rgb[1] / 255, g: +rgb[2] / 255, b: +rgb[3] / 255, a: clamp01(a) };
  }
  let hex = s.replace(/^#/, "");
  if (!/^[0-9a-f]+$/i.test(hex)) return null;
  if (hex.length === 3 || hex.length === 4) hex = hex.split("").map((c) => c + c).join("");
  if (hex.length !== 6 && hex.length !== 8) return null;
  const n = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return { r: n(0), g: n(2), b: n(4), a: hex.length === 8 ? n(6) : 1 };
}

function solid(c: Rgba): SolidPaint {
  return { type: "SOLID", color: { r: c.r, g: c.g, b: c.b }, opacity: c.a };
}

function toHex(c: { r: number; g: number; b: number }): string {
  const h = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`.toUpperCase();
}

let fontCache: Font[] | null = null;
async function availableFonts(): Promise<Font[]> {
  if (!fontCache) fontCache = await figma.listAvailableFontsAsync();
  return fontCache;
}

const WEIGHT_STYLES: Record<number, string[]> = {
  100: ["Thin", "Hairline"],
  200: ["Extra Light", "ExtraLight", "Ultra Light", "UltraLight"],
  300: ["Light"],
  400: ["Regular", "Normal", "Book", "Roman"],
  500: ["Medium"],
  600: ["Semi Bold", "SemiBold", "Demi Bold", "DemiBold"],
  700: ["Bold"],
  800: ["Extra Bold", "ExtraBold", "Ultra Bold", "Heavy"],
  900: ["Black", "Heavy"],
};

async function resolveFont(
  family: string | undefined,
  weight: number | undefined,
  style: string | undefined,
  italic: boolean | undefined,
  warnings: string[]
): Promise<FontName> {
  const fonts = await availableFonts();
  const want = (family ?? "Inter").toLowerCase();
  let pool = fonts.filter((f) => f.fontName.family.toLowerCase() === want);
  if (!pool.length) {
    if (family) warnings.push(`Font "${family}" not available; using Inter.`);
    pool = fonts.filter((f) => f.fontName.family === "Inter");
  }
  const styles = pool.map((f) => f.fontName.style);
  const find = (s: string) => styles.find((x) => x.toLowerCase() === s.toLowerCase());
  let chosen = style ? find(style) : undefined;
  if (!chosen && weight) {
    const w = Math.min(900, Math.max(100, Math.round(weight / 100) * 100));
    for (const name of WEIGHT_STYLES[w] ?? []) {
      chosen = find(italic ? `${name} Italic` : name) ?? (italic && name === "Regular" ? find("Italic") : undefined);
      if (chosen) break;
    }
  }
  if (!chosen && italic) chosen = find("Italic");
  if (!chosen) chosen = find("Regular") ?? styles[0] ?? "Regular";
  const fontName = { family: pool[0]?.fontName.family ?? "Inter", style: chosen };
  await figma.loadFontAsync(fontName);
  return fontName;
}

const variableCache = new Map<string, Variable | null>();
async function findVariable(name: string): Promise<Variable | null> {
  if (variableCache.has(name)) return variableCache.get(name) ?? null;
  const all = await figma.variables.getLocalVariablesAsync();
  const norm = (s: string) => s.replace(/[.\s]/g, "/").toLowerCase();
  const v = all.find((x) => x.name === name) ?? all.find((x) => norm(x.name) === norm(name)) ?? null;
  variableCache.set(name, v);
  return v;
}

async function findPaintStyle(name: string): Promise<PaintStyle | undefined> {
  return (await figma.getLocalPaintStylesAsync()).find((s) => s.name === name);
}
async function findTextStyle(name: string): Promise<TextStyle | undefined> {
  return (await figma.getLocalTextStylesAsync()).find((s) => s.name === name);
}

const SHADOWS: Record<string, Array<[number, number, number, number]>> = {
  // [y, blur, spread, alpha]
  sm: [[1, 2, 0, 0.05]],
  md: [[4, 6, -1, 0.1], [2, 4, -2, 0.1]],
  lg: [[10, 15, -3, 0.1], [4, 6, -4, 0.1]],
  xl: [[20, 25, -5, 0.1], [8, 10, -6, 0.1]],
};

function buildEffects(spec: Record<string, any>): Effect[] | undefined {
  const effects: Effect[] = [];
  const shadows = spec.shadow === undefined ? [] : Array.isArray(spec.shadow) ? spec.shadow : [spec.shadow];
  for (const s of shadows) {
    if (typeof s === "string") {
      for (const [y, blur, spread, a] of SHADOWS[s] ?? SHADOWS.md) {
        effects.push({
          type: "DROP_SHADOW",
          color: { r: 0, g: 0, b: 0, a },
          offset: { x: 0, y },
          radius: blur,
          spread,
          visible: true,
          blendMode: "NORMAL",
        } as DropShadowEffect);
      }
    } else if (s && typeof s === "object") {
      const c = parseColor(s.color ?? "#0000001A") ?? { r: 0, g: 0, b: 0, a: 0.1 };
      effects.push({
        type: s.inner ? "INNER_SHADOW" : "DROP_SHADOW",
        color: c,
        offset: { x: s.x ?? 0, y: s.y ?? 4 },
        radius: s.blur ?? 8,
        spread: s.spread ?? 0,
        visible: true,
        blendMode: "NORMAL",
      } as DropShadowEffect);
    }
  }
  if (typeof spec.blur === "number") {
    effects.push({ type: "LAYER_BLUR", blurType: "NORMAL", radius: spec.blur, visible: true } as unknown as Effect);
  }
  if (typeof spec.backgroundBlur === "number") {
    effects.push({ type: "BACKGROUND_BLUR", blurType: "NORMAL", radius: spec.backgroundBlur, visible: true } as unknown as Effect);
  }
  return effects.length ? effects : undefined;
}

function parsePadding(p: any): [number, number, number, number] {
  if (typeof p === "number") return [p, p, p, p];
  if (Array.isArray(p)) {
    if (p.length === 2) return [p[0], p[1], p[0], p[1]];
    if (p.length === 4) return [p[0], p[1], p[2], p[3]];
    if (p.length === 1) return [p[0], p[0], p[0], p[0]];
  }
  if (p && typeof p === "object") return [p.top ?? 0, p.right ?? 0, p.bottom ?? 0, p.left ?? 0];
  return [0, 0, 0, 0];
}

const ALIGN: Record<string, "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN"> = {
  MIN: "MIN", START: "MIN", LEFT: "MIN", TOP: "MIN",
  CENTER: "CENTER", MIDDLE: "CENTER",
  MAX: "MAX", END: "MAX", RIGHT: "MAX", BOTTOM: "MAX",
  SPACE_BETWEEN: "SPACE_BETWEEN", BETWEEN: "SPACE_BETWEEN",
};

// ------------------------------------------------------------------ build_from_spec

interface BuildCtx {
  ids: Record<string, string>;
  warnings: string[];
  count: number;
}

async function applyPaints(node: SceneNode, spec: Record<string, any>, ctx: BuildCtx, isRoot: boolean): Promise<void> {
  if (!("fills" in node)) return;
  const n = node as GeometryMixin & SceneNode;
  const fillInput = node.type === "TEXT" ? spec.color ?? spec.fill : spec.fill;
  if (Array.isArray(spec.fills)) {
    n.fills = spec.fills.map((f: any) => (typeof f === "string" ? solid(parseColor(f) ?? { r: 0, g: 0, b: 0, a: 1 }) : f));
  } else if (fillInput === null) {
    n.fills = [];
  } else if (fillInput !== undefined) {
    const c = parseColor(fillInput);
    if (c) n.fills = [solid(c)];
    else ctx.warnings.push(`Unrecognised color "${fillInput}" on ${node.name}`);
  } else if (node.type === "FRAME" && !isRoot) {
    n.fills = []; // nested frames are transparent unless a fill is given
  } else if (node.type === "TEXT") {
    n.fills = [solid({ r: 0.07, g: 0.07, b: 0.07, a: 1 })];
  }
  const varName = node.type === "TEXT" ? spec.colorVariable ?? spec.fillVariable : spec.fillVariable;
  if (varName) {
    const v = await findVariable(varName);
    if (v && v.resolvedType === "COLOR") {
      const base = (n.fills as Paint[])[0]?.type === "SOLID" ? ((n.fills as Paint[])[0] as SolidPaint) : solid({ r: 0, g: 0, b: 0, a: 1 });
      n.fills = [figma.variables.setBoundVariableForPaint(base, "color", v)];
    } else ctx.warnings.push(`Color variable "${varName}" not found`);
  }
  if (spec.fillStyle) {
    const s = await findPaintStyle(spec.fillStyle);
    if (s) await (n as any).setFillStyleIdAsync(s.id);
    else ctx.warnings.push(`Paint style "${spec.fillStyle}" not found`);
  }
  if (spec.stroke !== undefined && spec.stroke !== null) {
    const c = parseColor(spec.stroke);
    if (c) {
      n.strokes = [solid(c)];
      n.strokeWeight = spec.strokeWeight ?? 1;
      if (spec.strokeAlign) (n as any).strokeAlign = spec.strokeAlign;
      if (spec.dash) (n as any).dashPattern = spec.dash;
    }
  }
  if (spec.strokeVariable) {
    const v = await findVariable(spec.strokeVariable);
    if (v) n.strokes = [figma.variables.setBoundVariableForPaint(solid({ r: 0, g: 0, b: 0, a: 1 }), "color", v)];
  }
}

function applyCommon(node: SceneNode, spec: Record<string, any>): void {
  if (spec.radius !== undefined && "cornerRadius" in node) {
    if (Array.isArray(spec.radius)) {
      const [tl, tr, br, bl] = spec.radius;
      Object.assign(node, { topLeftRadius: tl, topRightRadius: tr ?? tl, bottomRightRadius: br ?? tl, bottomLeftRadius: bl ?? tr ?? tl });
    } else (node as any).cornerRadius = spec.radius;
  }
  if (spec.opacity !== undefined && "opacity" in node) node.opacity = spec.opacity;
  if (spec.visible === false) node.visible = false;
  if (spec.rotation !== undefined && "rotation" in node) (node as any).rotation = spec.rotation;
  if (spec.clip !== undefined && "clipsContent" in node) (node as FrameNode).clipsContent = !!spec.clip;
  const effects = buildEffects(spec);
  if (effects && "effects" in node) (node as BlendMixin).effects = effects;
  if (spec.blendMode && "blendMode" in node) (node as any).blendMode = spec.blendMode;
  if (spec.locked) node.locked = true;
}

function applyLayout(frame: FrameNode | ComponentNode, spec: Record<string, any>): void {
  const l = spec.layout;
  if (!l || !l.mode || l.mode === "NONE") return;
  frame.layoutMode = l.mode === "ROW" ? "HORIZONTAL" : l.mode === "COLUMN" ? "VERTICAL" : l.mode;
  if (l.gap !== undefined) {
    if (l.gap === "auto") frame.primaryAxisAlignItems = "SPACE_BETWEEN";
    else frame.itemSpacing = l.gap;
  }
  const [t, r, b, lft] = parsePadding(l.padding ?? 0);
  frame.paddingTop = t;
  frame.paddingRight = r;
  frame.paddingBottom = b;
  frame.paddingLeft = lft;
  if (l.align) frame.primaryAxisAlignItems = ALIGN[String(l.align).toUpperCase()] ?? "MIN";
  if (l.crossAlign) {
    const ca = String(l.crossAlign).toUpperCase();
    frame.counterAxisAlignItems = ca === "BASELINE" ? "BASELINE" : (ALIGN[ca] as any) === "SPACE_BETWEEN" ? "MIN" : ((ALIGN[ca] ?? "MIN") as any);
  }
  if (l.wrap && frame.layoutMode === "HORIZONTAL") {
    frame.layoutWrap = "WRAP";
    if (l.rowGap !== undefined) frame.counterAxisSpacing = l.rowGap;
  }
  if (l.strokesIncluded) frame.strokesIncludedInLayout = true;
  // Sizing is applied after children exist (see applySizing).
}

function applySizing(node: SceneNode, spec: Record<string, any>, parent: BaseNode & ChildrenMixin): void {
  const parentAuto = "layoutMode" in parent && (parent as FrameNode).layoutMode !== "NONE";
  const isAutoFrame = "layoutMode" in node && (node as FrameNode).layoutMode !== "NONE";
  const sizing = spec.sizing ?? {};
  const set = (axis: "layoutSizingHorizontal" | "layoutSizingVertical", value: string | undefined, hasFixed: boolean) => {
    let v = value?.toUpperCase();
    if (!v) v = hasFixed ? "FIXED" : isAutoFrame || node.type === "TEXT" ? "HUG" : undefined;
    if (!v) return;
    if (v === "FILL" && !parentAuto) v = "FIXED";
    if (v === "HUG" && !(isAutoFrame || node.type === "TEXT")) v = "FIXED";
    try {
      (node as any)[axis] = v;
    } catch {
      /* not supported on this node type */
    }
  };
  if ("layoutSizingHorizontal" in node) {
    set("layoutSizingHorizontal", sizing.horizontal ?? (spec.width === "fill" ? "FILL" : undefined), typeof spec.width === "number");
    set("layoutSizingVertical", sizing.vertical ?? (spec.height === "fill" ? "FILL" : undefined), typeof spec.height === "number");
  }
  if (node.type === "TEXT") {
    const t = node as TextNode;
    const h = (sizing.horizontal ?? (spec.width === "fill" ? "FILL" : typeof spec.width === "number" ? "FIXED" : "HUG")).toUpperCase();
    t.textAutoResize = h === "HUG" ? "WIDTH_AND_HEIGHT" : "HEIGHT";
  }
  if (spec.grow !== undefined && parentAuto) (node as any).layoutGrow = spec.grow;
  if (spec.absolute && parentAuto) {
    (node as any).layoutPositioning = "ABSOLUTE";
  }
  if ((!parentAuto || spec.absolute) && (spec.x !== undefined || spec.y !== undefined)) {
    if (spec.x !== undefined) node.x = spec.x;
    if (spec.y !== undefined) node.y = spec.y;
  }
  if (spec.constraints && "constraints" in node) (node as any).constraints = spec.constraints;
  if (spec.minWidth !== undefined) (node as any).minWidth = spec.minWidth;
  if (spec.maxWidth !== undefined) (node as any).maxWidth = spec.maxWidth;
}

function parseLineHeight(v: any): LineHeight | undefined {
  if (v === undefined) return undefined;
  if (v === "auto" || v === "AUTO") return { unit: "AUTO" };
  if (typeof v === "string" && v.endsWith("%")) return { unit: "PERCENT", value: parseFloat(v) };
  if (typeof v === "number" && v > 0 && v < 4) return { unit: "PERCENT", value: v * 100 };
  return { unit: "PIXELS", value: Number(v) };
}

function parseLetterSpacing(v: any): LetterSpacing | undefined {
  if (v === undefined) return undefined;
  if (typeof v === "string" && v.endsWith("%")) return { unit: "PERCENT", value: parseFloat(v) };
  if (typeof v === "string" && v.endsWith("em")) return { unit: "PERCENT", value: parseFloat(v) * 100 };
  return { unit: "PIXELS", value: Number(v) };
}

async function makeText(spec: Record<string, any>, ctx: BuildCtx): Promise<TextNode> {
  const t = figma.createText();
  if (spec.textStyle) {
    const style = await findTextStyle(spec.textStyle);
    if (style) {
      await figma.loadFontAsync(style.fontName);
      t.fontName = style.fontName;
      t.characters = String(spec.text ?? "");
      await t.setTextStyleIdAsync(style.id);
      return t;
    }
    ctx.warnings.push(`Text style "${spec.textStyle}" not found; using inline font settings.`);
  }
  t.fontName = await resolveFont(spec.fontFamily, spec.fontWeight, spec.fontStyle, spec.italic, ctx.warnings);
  t.characters = String(spec.text ?? "");
  if (spec.fontSize) t.fontSize = spec.fontSize;
  const lh = parseLineHeight(spec.lineHeight);
  if (lh) t.lineHeight = lh;
  const ls = parseLetterSpacing(spec.letterSpacing);
  if (ls) t.letterSpacing = ls;
  if (spec.textAlign) t.textAlignHorizontal = String(spec.textAlign).toUpperCase() as any;
  if (spec.verticalAlign) t.textAlignVertical = String(spec.verticalAlign).toUpperCase() as any;
  if (spec.textCase) t.textCase = spec.textCase;
  if (spec.textDecoration) t.textDecoration = spec.textDecoration;
  if (spec.maxLines) {
    (t as any).maxLines = spec.maxLines;
    t.textTruncation = "ENDING";
  }
  return t;
}

async function resolveComponent(spec: Record<string, any>): Promise<ComponentNode> {
  if (spec.componentId) {
    const n = await nodeById(spec.componentId);
    if (n.type === "COMPONENT") return n;
    if (n.type === "COMPONENT_SET") return n.defaultVariant;
    if (n.type === "INSTANCE") {
      const main = await n.getMainComponentAsync();
      if (main) return main;
    }
    throw new Error(`${spec.componentId} is a ${n.type}, not a component`);
  }
  if (spec.componentKey) {
    try {
      return await figma.importComponentByKeyAsync(spec.componentKey);
    } catch {
      const set = await figma.importComponentSetByKeyAsync(spec.componentKey);
      return set.defaultVariant;
    }
  }
  if (spec.componentName) {
    await figma.loadAllPagesAsync();
    const found = figma.root.findAllWithCriteria({ types: ["COMPONENT_SET", "COMPONENT"] }).find((c) => c.name === spec.componentName);
    if (found?.type === "COMPONENT_SET") return found.defaultVariant;
    if (found?.type === "COMPONENT") return found;
    throw new Error(`No local component named "${spec.componentName}"`);
  }
  throw new Error("INSTANCE needs componentId, componentKey or componentName");
}

async function configureInstance(inst: InstanceNode, spec: Record<string, any>, warnings: string[]): Promise<void> {
  const props: Record<string, string | boolean> = {};
  const defs = inst.componentProperties;
  const keyFor = (name: string) =>
    Object.keys(defs).find((k) => k === name) ?? Object.keys(defs).find((k) => k.replace(/#[^#]*$/, "").toLowerCase() === name.toLowerCase());
  for (const [name, value] of Object.entries({ ...(spec.variant ?? {}), ...(spec.properties ?? {}) })) {
    const k = keyFor(name);
    if (k) props[k] = value as string | boolean;
    else warnings.push(`Instance ${inst.name}: no property "${name}" (has ${Object.keys(defs).join(", ")})`);
  }
  if (Object.keys(props).length) inst.setProperties(props);
  for (const [layer, text] of Object.entries(spec.textOverrides ?? {})) {
    const target = inst.findOne((n) => n.type === "TEXT" && n.name === layer) as TextNode | null;
    if (!target) {
      warnings.push(`Instance ${inst.name}: no text layer "${layer}"`);
      continue;
    }
    const fonts = target.characters.length ? target.getRangeAllFontNames(0, target.characters.length) : [target.fontName as FontName];
    await Promise.all(fonts.map((f) => figma.loadFontAsync(f)));
    target.characters = String(text);
  }
}

async function createFromSpec(spec: Record<string, any>, parent: BaseNode & ChildrenMixin, ctx: BuildCtx, isRoot: boolean): Promise<SceneNode> {
  if (++ctx.count > 2000) throw new Error("build_screen is limited to 2000 nodes per call");
  const type = String(spec.type ?? (spec.text !== undefined ? "TEXT" : "FRAME")).toUpperCase();
  let node: SceneNode;
  switch (type) {
    case "FRAME":
    case "COMPONENT":
    case "SECTION_FRAME": {
      node = type === "COMPONENT" ? figma.createComponent() : figma.createFrame();
      break;
    }
    case "TEXT":
      node = await makeText(spec, ctx);
      break;
    case "RECTANGLE":
    case "RECT":
      node = figma.createRectangle();
      break;
    case "ELLIPSE":
    case "CIRCLE":
      node = figma.createEllipse();
      break;
    case "LINE": {
      const line = figma.createLine();
      line.strokes = [solid(parseColor(spec.stroke ?? "#E5E7EB")!)];
      line.strokeWeight = spec.strokeWeight ?? 1;
      node = line;
      break;
    }
    case "SVG":
    case "ICON":
    case "VECTOR": {
      if (!spec.svg) throw new Error(`${spec.name ?? "SVG"} node needs an 'svg' string`);
      node = figma.createNodeFromSvg(spec.svg);
      break;
    }
    case "IMAGE": {
      const rect = figma.createRectangle();
      if (spec.imageBase64) {
        const image = figma.createImage(figma.base64Decode(spec.imageBase64));
        rect.fills = [{ type: "IMAGE", imageHash: image.hash, scaleMode: (spec.scaleMode ?? "FILL").toUpperCase() } as ImagePaint];
        if (spec.width === undefined || spec.height === undefined) {
          const size = await image.getSizeAsync();
          rect.resize(spec.width ?? size.width, spec.height ?? size.height);
        }
      } else {
        rect.fills = [solid(parseColor("#E5E7EB")!)];
        ctx.warnings.push(`Image ${spec.name ?? ""} has no source; left a placeholder.`);
      }
      node = rect;
      break;
    }
    case "INSTANCE": {
      const comp = await resolveComponent(spec);
      const inst = comp.createInstance();
      node = inst;
      break;
    }
    default:
      throw new Error(`Unsupported node type "${spec.type}"`);
  }

  if (spec.name) node.name = spec.name;
  else if (type === "TEXT") node.name = String(spec.text ?? "Text").slice(0, 40);
  parent.appendChild(node);
  if (spec.key) ctx.ids[spec.key] = node.id;

  // Size before layout so FIXED sizing keeps these values.
  const w = typeof spec.width === "number" ? spec.width : undefined;
  const h = typeof spec.height === "number" ? spec.height : undefined;
  if ((w !== undefined || h !== undefined) && "resize" in node && type !== "TEXT") {
    (node as FrameNode).resize(Math.max(0.01, w ?? node.width), Math.max(0.01, h ?? node.height));
  } else if (type === "TEXT" && w !== undefined) {
    (node as TextNode).resize(w, node.height);
  }

  if (node.type === "FRAME" || node.type === "COMPONENT") applyLayout(node, spec);
  if (node.type !== "INSTANCE" || spec.fill !== undefined) await applyPaints(node, spec, ctx, isRoot);
  applyCommon(node, spec);
  if (node.type === "INSTANCE") await configureInstance(node, spec, ctx.warnings);
  if (spec.description && node.type === "COMPONENT") node.description = spec.description;

  if (Array.isArray(spec.children) && "appendChild" in node && node.type !== "INSTANCE") {
    for (const child of spec.children) {
      if (child && typeof child === "object") await createFromSpec(child, node as FrameNode, ctx, false);
    }
  }
  applySizing(node, spec, parent);
  return node;
}

async function buildFromSpec(params: Record<string, any>) {
  const spec = params.spec as Record<string, any>;
  if (!spec || typeof spec !== "object") throw new Error("spec is required");
  const ctx: BuildCtx = { ids: {}, warnings: [], count: 0 };
  let parent: BaseNode & ChildrenMixin = figma.currentPage;
  if (params.parentId) {
    const p = await nodeById(params.parentId);
    if (!("appendChild" in p)) throw new Error(`${params.parentId} cannot contain children`);
    parent = p as BaseNode & ChildrenMixin;
  }
  const root = await createFromSpec(spec, parent, ctx, true);
  if (parent.type === "PAGE") {
    if (params.x !== undefined || params.y !== undefined) {
      root.x = params.x ?? 0;
      root.y = params.y ?? 0;
    } else if (spec.x === undefined && spec.y === undefined) {
      const others = figma.currentPage.children.filter((n) => n.id !== root.id);
      const right = others.reduce((m, n) => Math.max(m, n.x + n.width), 0);
      const top = others.length ? others.reduce((m, n) => Math.min(m, n.y), Infinity) : 0;
      root.x = others.length ? Math.round(right + 100) : 0;
      root.y = Math.round(top);
    }
  }
  if (params.select !== false) {
    figma.currentPage.selection = [root];
    figma.viewport.scrollAndZoomIntoView([root]);
  }
  return {
    rootId: root.id,
    rootName: root.name,
    size: { width: Math.round(root.width), height: Math.round(root.height) },
    nodesCreated: ctx.count,
    ids: ctx.ids,
    warnings: ctx.warnings,
    next: "Call view_node with this rootId to check the result visually.",
  };
}

// ------------------------------------------------------------------ fonts / components / instances

async function listFonts(params: Record<string, any>) {
  const fonts = await availableFonts();
  const families = new Map<string, string[]>();
  for (const f of fonts) {
    const list = families.get(f.fontName.family) ?? [];
    list.push(f.fontName.style);
    families.set(f.fontName.family, list);
  }
  const q = String(params.query ?? "").toLowerCase();
  const result = [...families].filter(([fam]) => !q || fam.toLowerCase().includes(q)).map(([family, styles]) => ({ family, styles }));
  return { totalFamilies: families.size, matches: result.length, fonts: result.slice(0, params.limit ?? 100) };
}

function propertySummary(defs: ComponentPropertyDefinitions) {
  const out: Record<string, unknown> = {};
  for (const [k, d] of Object.entries(defs)) {
    out[k] = d.type === "VARIANT" ? { type: d.type, options: d.variantOptions, default: d.defaultValue } : { type: d.type, default: d.defaultValue };
  }
  return out;
}

function pageOf(node: BaseNode): string | undefined {
  let n: BaseNode | null = node;
  while (n && n.type !== "PAGE") n = n.parent;
  return n?.name;
}

async function listComponents(params: Record<string, any>) {
  if (params.allPages !== false) await figma.loadAllPagesAsync();
  const scope: DocumentNode | PageNode = params.allPages !== false ? figma.root : figma.currentPage;
  const q = String(params.query ?? "").toLowerCase();
  const found = scope.findAllWithCriteria({ types: ["COMPONENT_SET", "COMPONENT"] });
  const items = [];
  for (const c of found) {
    if (c.type === "COMPONENT" && c.parent?.type === "COMPONENT_SET") continue;
    if (q && !c.name.toLowerCase().includes(q)) continue;
    let props: Record<string, unknown> = {};
    try {
      props = propertySummary(c.componentPropertyDefinitions);
    } catch {
      /* broken component set */
    }
    items.push({
      id: c.id,
      key: c.key,
      name: c.name,
      type: c.type,
      page: pageOf(c),
      description: c.description?.slice(0, 200) || undefined,
      variants: c.type === "COMPONENT_SET" ? c.children.length : undefined,
      properties: props,
      size: { width: Math.round(c.width), height: Math.round(c.height) },
    });
    if (items.length >= (params.limit ?? 200)) break;
  }
  return { count: items.length, components: items };
}

async function createInstanceTool(params: Record<string, any>) {
  const warnings: string[] = [];
  const comp = await resolveComponent(params);
  const inst = comp.createInstance();
  if (params.parentId) {
    const p = await nodeById(params.parentId);
    if (!("appendChild" in p)) throw new Error(`${params.parentId} cannot contain children`);
    (p as FrameNode).appendChild(inst);
  }
  if (params.x !== undefined) inst.x = params.x;
  if (params.y !== undefined) inst.y = params.y;
  if (params.name) inst.name = params.name;
  await configureInstance(inst, params, warnings);
  return { id: inst.id, name: inst.name, componentId: comp.id, properties: inst.componentProperties, warnings };
}

// ------------------------------------------------------------------ lint

const DEFAULT_NAME = /^(Frame|Rectangle|Ellipse|Group|Vector|Text|Line|Polygon|Star|Component|Instance|Section|Image|Union|Subtract|Intersect|Exclude|Slice|Arrow)( \d+)?$/;
const ALL_RULES = ["hardcoded-color", "missing-text-style", "default-name", "no-auto-layout", "off-grid-spacing", "hidden-layer", "empty-frame"];

function* walk(roots: BaseNode[], skipInstanceChildren = true): Generator<SceneNode> {
  const stack: BaseNode[] = [...roots].reverse();
  while (stack.length) {
    const n = stack.pop()!;
    if (n.type !== "PAGE" && n.type !== "DOCUMENT") yield n as SceneNode;
    if (skipInstanceChildren && n.type === "INSTANCE") continue;
    if ("children" in n) for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
  }
}

function hasVisibleSolid(paints: readonly Paint[] | typeof figma.mixed): SolidPaint[] {
  if (paints === figma.mixed || !Array.isArray(paints)) return [];
  return (paints as Paint[]).filter((p): p is SolidPaint => p.type === "SOLID" && p.visible !== false);
}

async function lintDesign(roots: BaseNode[], params: Record<string, any>) {
  const rules = new Set<string>(params.rules?.length ? params.rules : ALL_RULES);
  const max = params.maxIssues ?? 300;
  const issues: Array<{ rule: string; nodeId: string; name: string; message: string }> = [];
  const counts: Record<string, number> = {};
  let scanned = 0;
  const add = (rule: string, n: SceneNode, message: string) => {
    counts[rule] = (counts[rule] ?? 0) + 1;
    if (issues.length < max) issues.push({ rule, nodeId: n.id, name: n.name, message });
  };
  for (const n of walk(roots)) {
    if (++scanned > 50000) break;
    if (rules.has("hidden-layer") && n.visible === false) add("hidden-layer", n, "Hidden layer — delete it if unused");
    if (rules.has("default-name") && DEFAULT_NAME.test(n.name) && n.type !== "TEXT") add("default-name", n, `Rename "${n.name}" to describe its role`);
    if (rules.has("hardcoded-color") && "fills" in n) {
      const fillStyle = (n as any).fillStyleId;
      if (!fillStyle || fillStyle === figma.mixed) {
        for (const p of hasVisibleSolid((n as GeometryMixin).fills)) {
          if (!p.boundVariables?.color && !(typeof fillStyle === "string" && fillStyle)) {
            add("hardcoded-color", n, `Fill ${toHex(p.color)} is not bound to a variable or style`);
            break;
          }
        }
      }
      const strokeStyle = (n as any).strokeStyleId;
      if (!strokeStyle) {
        for (const p of hasVisibleSolid((n as GeometryMixin).strokes)) {
          if (!p.boundVariables?.color) {
            add("hardcoded-color", n, `Stroke ${toHex(p.color)} is not bound to a variable or style`);
            break;
          }
        }
      }
    }
    if (rules.has("missing-text-style") && n.type === "TEXT") {
      const style = n.textStyleId;
      if (style === "" && !(n.boundVariables && (n.boundVariables as any).fontSize)) add("missing-text-style", n, "Text has no text style");
      else if (style === figma.mixed) add("missing-text-style", n, "Text mixes styled and unstyled ranges");
    }
    if ((n.type === "FRAME" || n.type === "COMPONENT") && "layoutMode" in n) {
      if (rules.has("no-auto-layout") && n.layoutMode === "NONE" && n.children.length >= 2) {
        add("no-auto-layout", n, `Frame with ${n.children.length} children has no auto layout`);
      }
      if (rules.has("off-grid-spacing") && n.layoutMode !== "NONE") {
        const vals = { gap: n.itemSpacing, pt: n.paddingTop, pr: n.paddingRight, pb: n.paddingBottom, pl: n.paddingLeft };
        const off = Object.entries(vals).filter(([, v]) => v > 2 && v % 4 !== 0);
        if (off.length) add("off-grid-spacing", n, `Spacing not on the 4px grid: ${off.map(([k, v]) => `${k}=${v}`).join(", ")}`);
      }
      if (rules.has("empty-frame") && n.children.length === 0 && hasVisibleSolid(n.fills).length === 0 && hasVisibleSolid(n.strokes).length === 0) {
        add("empty-frame", n, "Empty frame with no fill or stroke");
      }
    }
  }
  return { scanned, totalIssues: Object.values(counts).reduce((a, b) => a + b, 0), counts, issues, truncated: issues.length >= max };
}

// ------------------------------------------------------------------ accessibility

function luminance(c: { r: number; g: number; b: number }): number {
  const ch = (v: number) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}

function blend(fg: Rgba, bg: { r: number; g: number; b: number }) {
  return { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) };
}

function topSolid(paints: readonly Paint[] | typeof figma.mixed): Rgba | null {
  const s = hasVisibleSolid(paints);
  if (!s.length) return null;
  const p = s[s.length - 1];
  return { ...p.color, a: p.opacity ?? 1 };
}

function contains(outer: Rect | null, inner: Rect | null): boolean {
  if (!outer || !inner) return false;
  return outer.x <= inner.x + 0.5 && outer.y <= inner.y + 0.5 && outer.x + outer.width >= inner.x + inner.width - 0.5 && outer.y + outer.height >= inner.y + inner.height - 0.5;
}

/** Finds the color painted behind a node: covering siblings below it, then ancestors' fills. */
function backgroundOf(node: SceneNode): { r: number; g: number; b: number } {
  const layers: Rgba[] = [];
  let child: BaseNode = node;
  let parent = node.parent;
  const box = node.absoluteBoundingBox;
  while (parent && parent.type !== "PAGE" && parent.type !== "DOCUMENT") {
    const siblings = (parent as ChildrenMixin).children;
    const idx = siblings.indexOf(child as SceneNode);
    for (let i = idx - 1; i >= 0; i--) {
      const s = siblings[i];
      if (!s.visible || !("fills" in s)) continue;
      if (contains(s.absoluteBoundingBox, box)) {
        const c = topSolid((s as GeometryMixin).fills);
        if (c) {
          layers.push({ ...c, a: c.a * ((s as any).opacity ?? 1) });
          if (c.a >= 1) return composite(layers);
        }
      }
    }
    if ("fills" in parent) {
      const c = topSolid((parent as GeometryMixin).fills);
      if (c) {
        layers.push(c);
        if (c.a >= 1) return composite(layers);
      }
    }
    child = parent;
    parent = parent.parent;
  }
  return composite(layers);
}

function composite(layersTopToBottom: Rgba[]): { r: number; g: number; b: number } {
  let base = { r: 1, g: 1, b: 1 }; // canvas assumed white
  for (let i = layersTopToBottom.length - 1; i >= 0; i--) base = blend(layersTopToBottom[i], base);
  return base;
}

const INTERACTIVE = /button|btn|link|tab\b|checkbox|radio|toggle|switch|chip|input|text ?field|select|dropdown|menu ?item|icon ?button|cta/i;

async function auditAccessibility(roots: BaseNode[], params: Record<string, any>) {
  const level = params.level === "AAA" ? "AAA" : "AA";
  const minTarget = params.minTouchTarget ?? 44;
  const issues: Array<Record<string, unknown>> = [];
  let texts = 0;
  let passed = 0;
  let targets = 0;
  for (const n of walk(roots, false)) {
    if (!n.visible) continue;
    if (n.type === "TEXT" && n.characters.trim()) {
      texts++;
      const fgPaint = topSolid(n.fills === figma.mixed ? (n.getRangeFills(0, 1) as Paint[]) : n.fills);
      if (!fgPaint) continue;
      const bg = backgroundOf(n);
      const fg = blend({ ...fgPaint, a: fgPaint.a * n.opacity }, bg);
      const ratio = (Math.max(luminance(fg), luminance(bg)) + 0.05) / (Math.min(luminance(fg), luminance(bg)) + 0.05);
      const size = n.fontSize === figma.mixed ? (n.getRangeFontSize(0, 1) as number) : n.fontSize;
      const font = n.fontName === figma.mixed ? (n.getRangeFontName(0, 1) as FontName) : n.fontName;
      const bold = /bold|black|heavy|semi/i.test(font.style);
      const large = size >= 24 || (size >= 18.66 && bold);
      const need = level === "AAA" ? (large ? 4.5 : 7) : large ? 3 : 4.5;
      if (ratio + 1e-6 < need) {
        issues.push({
          rule: "contrast",
          nodeId: n.id,
          text: n.characters.slice(0, 60),
          ratio: +ratio.toFixed(2),
          required: need,
          foreground: toHex(fg),
          background: toHex(bg),
          fontSize: size,
        });
      } else passed++;
      if (size < 12) issues.push({ rule: "small-text", nodeId: n.id, text: n.characters.slice(0, 60), fontSize: size, message: "Text under 12px is hard to read" });
    }
    if ((n.type === "FRAME" || n.type === "INSTANCE" || n.type === "COMPONENT") && INTERACTIVE.test(n.name)) {
      targets++;
      if (n.width < minTarget || n.height < minTarget) {
        issues.push({
          rule: "touch-target",
          nodeId: n.id,
          name: n.name,
          size: `${Math.round(n.width)}×${Math.round(n.height)}`,
          message: `Interactive element smaller than ${minTarget}×${minTarget}`,
        });
      }
    }
  }
  return {
    level,
    textLayers: texts,
    contrastPassed: passed,
    interactiveElements: targets,
    issueCount: issues.length,
    issues: issues.slice(0, 300),
    note: "Backgrounds are computed from solid fills only (images/gradients behind text are treated as the nearest solid color).",
  };
}

// ------------------------------------------------------------------ design system report

async function designSystemReport(params: Record<string, any>) {
  if (params.allPages !== false) await figma.loadAllPagesAsync();
  const scope: DocumentNode | PageNode = params.allPages !== false ? figma.root : figma.currentPage;
  const comps = scope.findAllWithCriteria({ types: ["COMPONENT_SET", "COMPONENT"] });
  const sets = comps.filter((c) => c.type === "COMPONENT_SET");
  const standalone = comps.filter((c) => c.type === "COMPONENT" && c.parent?.type !== "COMPONENT_SET");
  const variants = comps.length - sets.length - standalone.length;
  const documentable = [...sets, ...standalone];
  const described = documentable.filter((c) => c.description?.trim()).length;

  const [paint, text, effect, grid] = await Promise.all([
    figma.getLocalPaintStylesAsync(),
    figma.getLocalTextStylesAsync(),
    figma.getLocalEffectStylesAsync(),
    figma.getLocalGridStylesAsync(),
  ]);
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const variables = await figma.variables.getLocalVariablesAsync();
  const byType: Record<string, number> = {};
  for (const v of variables) byType[v.resolvedType] = (byType[v.resolvedType] ?? 0) + 1;

  // Usage on the current page.
  let paints = 0;
  let boundPaints = 0;
  let textNodes = 0;
  let styledText = 0;
  let frames = 0;
  let autoFrames = 0;
  let named = 0;
  let nodes = 0;
  let instances = 0;
  for (const n of walk([figma.currentPage])) {
    if (++nodes > 50000) break;
    if (n.type === "INSTANCE") instances++;
    if (!DEFAULT_NAME.test(n.name) || n.type === "TEXT") named++;
    if ("fills" in n) {
      const styled = typeof (n as any).fillStyleId === "string" && (n as any).fillStyleId !== "";
      for (const p of hasVisibleSolid((n as GeometryMixin).fills)) {
        paints++;
        if (styled || p.boundVariables?.color) boundPaints++;
      }
    }
    if (n.type === "TEXT") {
      textNodes++;
      if (n.textStyleId && n.textStyleId !== figma.mixed) styledText++;
    }
    if ((n.type === "FRAME" || n.type === "COMPONENT") && n.children.length >= 2) {
      frames++;
      if (n.layoutMode !== "NONE") autoFrames++;
    }
  }
  const ratio = (a: number, b: number) => (b === 0 ? 1 : a / b);
  const parts = {
    componentDescriptions: Math.round(20 * ratio(described, documentable.length)),
    colorTokenUsage: Math.round(35 * ratio(boundPaints, paints)),
    textStyleUsage: Math.round(25 * ratio(styledText, textNodes)),
    autoLayout: Math.round(10 * ratio(autoFrames, frames)),
    layerNaming: Math.round(10 * ratio(named, nodes)),
  };
  const score = Object.values(parts).reduce((a, b) => a + b, 0);
  const fixes: string[] = [];
  if (paints - boundPaints > 0) fixes.push(`${paints - boundPaints} of ${paints} colors on this page are hard-coded — bind them to variables (lint_design rule hardcoded-color).`);
  if (textNodes - styledText > 0) fixes.push(`${textNodes - styledText} of ${textNodes} text layers have no text style.`);
  if (documentable.length - described > 0) fixes.push(`${documentable.length - described} components have no description (set_description / generate_component_doc).`);
  if (frames - autoFrames > 0) fixes.push(`${frames - autoFrames} multi-child frames don't use auto layout.`);
  if (!variables.length) fixes.push("No variables yet — import_tokens can create a token collection.");
  return {
    score,
    scoreBreakdown: parts,
    components: { componentSets: sets.length, standaloneComponents: standalone.length, variants, withDescription: described, total: documentable.length },
    styles: { paint: paint.length, text: text.length, effect: effect.length, grid: grid.length },
    variables: {
      collections: collections.map((c) => ({ name: c.name, modes: c.modes.map((m) => m.name), variables: c.variableIds.length })),
      total: variables.length,
      byType,
      withDescription: variables.filter((v) => v.description?.trim()).length,
    },
    currentPageUsage: { page: figma.currentPage.name, nodes, instances, solidPaints: paints, tokenBoundPaints: boundPaints, textLayers: textNodes, styledText, multiChildFrames: frames, autoLayoutFrames: autoFrames },
    topFixes: fixes,
  };
}

// ------------------------------------------------------------------ variables export / import

async function getLocalVariables() {
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const out = [];
  for (const c of collections) {
    const vars = (await Promise.all(c.variableIds.map((id) => figma.variables.getVariableByIdAsync(id)))).filter(Boolean) as Variable[];
    const variables = [];
    for (const v of vars) {
      const valuesByMode: Record<string, unknown> = {};
      for (const [modeId, value] of Object.entries(v.valuesByMode)) {
        if (value && typeof value === "object" && (value as VariableAlias).type === "VARIABLE_ALIAS") {
          const target = await figma.variables.getVariableByIdAsync((value as VariableAlias).id);
          valuesByMode[modeId] = { alias: target?.name ?? (value as VariableAlias).id, aliasId: (value as VariableAlias).id };
        } else valuesByMode[modeId] = value;
      }
      variables.push({ id: v.id, name: v.name, type: v.resolvedType, description: v.description, scopes: v.scopes, valuesByMode });
    }
    out.push({ id: c.id, name: c.name, defaultModeId: c.defaultModeId, modes: c.modes, variables });
  }
  return { collections: out };
}

type Token = { name: string; type?: string; value: unknown; description?: string };

function tokenVariableType(t: Token): VariableResolvedDataType {
  const ty = (t.type ?? "").toLowerCase();
  if (ty === "color") return "COLOR";
  if (["dimension", "number", "fontweight", "duration", "spacing", "sizing", "borderradius", "opacity", "lineheight", "fontsize"].includes(ty)) return "FLOAT";
  if (ty === "boolean") return "BOOLEAN";
  if (ty) return "STRING";
  const v = t.value;
  if (typeof v === "boolean") return "BOOLEAN";
  if (typeof v === "number") return "FLOAT";
  if (typeof v === "string") {
    if (/^\{.+\}$/.test(v)) return "STRING"; // alias — real type resolved later
    if (parseColor(v)) return "COLOR";
    if (/^-?[\d.]+(px|rem|em)?$/.test(v.trim())) return "FLOAT";
  }
  return "STRING";
}

function tokenValue(type: VariableResolvedDataType, v: unknown): VariableValue | undefined {
  switch (type) {
    case "COLOR": {
      const c = parseColor(v);
      return c ? { r: c.r, g: c.g, b: c.b, a: c.a } : undefined;
    }
    case "FLOAT": {
      if (typeof v === "number") return v;
      const m = String(v).trim().match(/^(-?[\d.]+)(px|rem|em|ms|s|%)?$/);
      if (!m) return undefined;
      const n = parseFloat(m[1]);
      return m[2] === "rem" || m[2] === "em" ? n * 16 : m[2] === "s" ? n * 1000 : n;
    }
    case "BOOLEAN":
      return v === true || v === "true";
    default:
      return typeof v === "string" ? v : JSON.stringify(v);
  }
}

async function importTokens(params: Record<string, any>) {
  const name = String(params.collectionName);
  const modes = params.modes as Record<string, Token[]>;
  let collection = (await figma.variables.getLocalVariableCollectionsAsync()).find((c) => c.name === name);
  const createdCollection = !collection;
  if (!collection) collection = figma.variables.createVariableCollection(name);
  const existing = new Map<string, Variable>();
  for (const id of collection.variableIds) {
    const v = await figma.variables.getVariableByIdAsync(id);
    if (v) existing.set(v.name, v);
  }
  const all = await figma.variables.getLocalVariablesAsync();
  const allByName = new Map(all.map((v) => [v.name, v]));
  let created = 0;
  let updated = 0;
  let aliased = 0;
  const skipped: string[] = [];
  const pendingAliases: Array<{ v: Variable; modeId: string; target: string }> = [];
  let firstMode = true;
  const modeNames: string[] = [];
  for (const [modeName, tokens] of Object.entries(modes)) {
    let modeId: string;
    if (!modeName) modeId = collection.modes[0].modeId;
    else {
      const m = collection.modes.find((x) => x.name.toLowerCase() === modeName.toLowerCase());
      if (m) modeId = m.modeId;
      else if (firstMode && collection.modes.length === 1 && /^Mode \d+$/.test(collection.modes[0].name)) {
        collection.renameMode(collection.modes[0].modeId, modeName);
        modeId = collection.modes[0].modeId;
      } else {
        try {
          modeId = collection.addMode(modeName);
        } catch (e) {
          skipped.push(`mode "${modeName}": ${e instanceof Error ? e.message : String(e)} (your plan may limit modes)`);
          continue;
        }
      }
    }
    firstMode = false;
    modeNames.push(modeName || collection.modes[0].name);
    for (const t of tokens) {
      const isAliasValue = typeof t.value === "string" && /^\{.+\}$/.test(t.value);
      let type = tokenVariableType(t);
      if (isAliasValue && !t.type) {
        const target = allByName.get(String(t.value).slice(1, -1).replace(/\./g, "/"));
        if (target) type = target.resolvedType;
      }
      let v = existing.get(t.name);
      if (v && v.resolvedType !== type) {
        skipped.push(`${t.name}: exists as ${v.resolvedType}, token is ${type}`);
        continue;
      }
      if (!v) {
        v = figma.variables.createVariable(t.name, collection, type);
        existing.set(t.name, v);
        allByName.set(t.name, v);
        created++;
      } else updated++;
      if (t.description) v.description = t.description;
      if (isAliasValue) {
        pendingAliases.push({ v, modeId, target: String(t.value).slice(1, -1) });
        continue;
      }
      const value = tokenValue(type, t.value);
      if (value === undefined) {
        skipped.push(`${t.name}: can't read value ${JSON.stringify(t.value)} as ${type}`);
        continue;
      }
      v.setValueForMode(modeId, value);
    }
  }
  for (const a of pendingAliases) {
    const target = allByName.get(a.target.replace(/\./g, "/")) ?? allByName.get(a.target);
    if (!target) {
      skipped.push(`${a.v.name}: alias target {${a.target}} not found`);
      continue;
    }
    a.v.setValueForMode(a.modeId, figma.variables.createVariableAlias(target));
    aliased++;
  }
  return { collectionId: collection.id, collection: name, createdCollection, modes: modeNames, created, updated, aliased, skipped };
}

// ------------------------------------------------------------------ component docs

async function setDescription(id: string | undefined, params: Record<string, any>) {
  if (!id) throw new Error("nodeId is required");
  const node = await figma.getNodeByIdAsync(id);
  if (node && (node.type === "COMPONENT" || node.type === "COMPONENT_SET")) {
    node.description = String(params.description ?? "");
    if (params.documentationLink) node.documentationLinks = [{ uri: params.documentationLink }];
    return { id: node.id, name: node.name, description: node.description };
  }
  const style = await figma.getStyleByIdAsync(id);
  if (style) {
    style.description = String(params.description ?? "");
    return { id: style.id, name: style.name, description: style.description };
  }
  throw new Error(node ? `${node.type} nodes have no description (use a component, component set, or style)` : `Not found: ${id}`);
}

async function getComponentInfo(id: string | undefined) {
  if (!id) throw new Error("nodeId is required");
  let node = await nodeById(id);
  if (node.type === "INSTANCE") {
    const main = await node.getMainComponentAsync();
    if (!main) throw new Error("Instance has no main component");
    node = main.parent?.type === "COMPONENT_SET" ? main.parent : main;
  } else if (node.type === "COMPONENT" && node.parent?.type === "COMPONENT_SET") {
    node = node.parent;
  }
  if (node.type !== "COMPONENT" && node.type !== "COMPONENT_SET") throw new Error(`${id} is a ${node.type}, not a component`);
  const defs = node.componentPropertyDefinitions;
  const properties = Object.entries(defs).map(([name, d]) => ({
    name,
    type: d.type,
    defaultValue: d.defaultValue,
    options: d.type === "VARIANT" ? d.variantOptions : undefined,
  }));
  const varIds = new Set<string>();
  let scanned = 0;
  for (const n of walk([node], false)) {
    if (++scanned > 5000) break;
    const bv = (n as any).boundVariables as Record<string, any> | undefined;
    if (bv) for (const val of Object.values(bv)) for (const a of Array.isArray(val) ? val : [val]) if (a?.id) varIds.add(a.id);
    if ("fills" in n && Array.isArray((n as any).fills)) for (const p of (n as any).fills as Paint[]) if ((p as SolidPaint).boundVariables?.color) varIds.add((p as SolidPaint).boundVariables!.color!.id);
  }
  const boundVariables = (await Promise.all([...varIds].map((v) => figma.variables.getVariableByIdAsync(v)))).filter(Boolean).map((v) => v!.name);
  return {
    id: node.id,
    name: node.name,
    type: node.type,
    key: node.key,
    description: node.description,
    documentationLinks: node.documentationLinks,
    width: node.width,
    height: node.height,
    properties,
    variants: node.type === "COMPONENT_SET" ? node.children.map((c) => c.name) : undefined,
    boundVariables: [...new Set(boundVariables)].sort(),
  };
}
