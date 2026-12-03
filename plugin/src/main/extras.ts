/**
 * figma-mcp-unified extra handlers: annotations, component properties,
 * instance overrides, vector/mask ops, image fills, asset collection, text
 * batch/find-replace/range styling, plugin data, canvas helpers, change
 * tracking, component-set layout, instance search, team-library imports,
 * Slides, FigJam board reading and diagrams, effect/grid styles, color
 * palette/replace, batch rename, CSS and code trees, and checkpoints.
 *
 * Every request type here starts with "x_".
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

type Params = Record<string, any>;
type Rgba = { r: number; g: number; b: number; a: number };

export interface ExtrasResult {
  handled: boolean;
  data?: unknown;
}

/** Request types that change the document and are blocked in Dev Mode. */
const EDIT_TYPES = new Set([
  "x_add_component_property",
  "x_edit_component_property",
  "x_delete_component_property",
  "x_bind_component_property",
  "x_set_instance_properties",
  "x_copy_instance_overrides",
  "x_reset_instance_overrides",
  "x_outline_stroke",
  "x_set_mask",
  "x_set_image_fill",
  "x_set_text_contents",
  "x_find_replace_text",
  "x_style_text_range",
  "x_arrange_component_set",
  "x_import_library_variable",
  "x_import_library_style",
  "x_create_slide",
  "x_reorder_slides",
  "x_set_slide_transition",
  "x_create_diagram",
  "x_create_effect_style",
  "x_apply_effects",
  "x_create_elevation_styles",
  "x_create_grid_style",
  "x_replace_color",
  "x_rename_nodes",
  "x_checkpoint",
]);

export async function handleExtrasRequest(
  type: string,
  nodeIds: string[] | undefined,
  params: Params | undefined
): Promise<ExtrasResult> {
  if (!type.startsWith("x_")) return { handled: false };
  const p = params ?? {};
  if (EDIT_TYPES.has(type) && figma.editorType === "dev") {
    throw new Error(`${type.slice(2)} needs the design editor (Dev Mode is read-only).`);
  }
  const handler = HANDLERS[type];
  if (!handler) return { handled: false };
  return { handled: true, data: await handler(p, nodeIds) };
}

// ------------------------------------------------------------------ helpers

const NS = "mcpunified";

async function nodeById(id: string): Promise<BaseNode> {
  const node = await figma.getNodeByIdAsync(id);
  if (!node) throw new Error(`Node not found: ${id}`);
  return node;
}

async function sceneById(id: string): Promise<SceneNode> {
  const node = await nodeById(id);
  if (node.type === "DOCUMENT" || node.type === "PAGE") throw new Error(`${id} is a ${node.type}, not a layer`);
  return node as SceneNode;
}

function ids(p: Params, nodeIds?: string[]): string[] {
  const out = [...(nodeIds ?? []), ...(Array.isArray(p.nodeIds) ? p.nodeIds : []), ...(p.nodeId ? [p.nodeId] : [])];
  return [...new Set(out.map(String))];
}

/** The given node(s), else the selection, else the current page. */
async function scope(p: Params, nodeIds?: string[]): Promise<BaseNode[]> {
  const list = ids(p, nodeIds);
  if (list.length) return Promise.all(list.map(nodeById));
  if (figma.currentPage.selection.length) return [...figma.currentPage.selection];
  return [figma.currentPage];
}

/** Depth-first walk over roots and their descendants. Stops after `limit` visits. */
function walk(roots: BaseNode[], visit: (n: BaseNode) => boolean | void, limit = 20000): number {
  const stack: BaseNode[] = [...roots].reverse();
  let count = 0;
  while (stack.length && count < limit) {
    const n = stack.pop() as BaseNode;
    count++;
    const skipChildren = visit(n) === false;
    if (!skipChildren && "children" in n) {
      const kids = (n as ChildrenMixin).children;
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    }
  }
  return count;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function parseColor(input: any): Rgba | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "object") {
    const big = input.r > 1 || input.g > 1 || input.b > 1;
    const d = big ? 255 : 1;
    return { r: clamp01(input.r / d), g: clamp01(input.g / d), b: clamp01(input.b / d), a: input.a === undefined ? 1 : clamp01(input.a) };
  }
  let hex = String(input).trim().replace(/^#/, "");
  if (!/^[0-9a-f]+$/i.test(hex)) return null;
  if (hex.length === 3 || hex.length === 4) hex = hex.split("").map((c) => c + c).join("");
  if (hex.length !== 6 && hex.length !== 8) return null;
  const n = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return { r: n(0), g: n(2), b: n(4), a: hex.length === 8 ? n(6) : 1 };
}

function mustColor(input: any, what: string): Rgba {
  const c = parseColor(input);
  if (!c) throw new Error(`Invalid color for ${what}: ${JSON.stringify(input)}`);
  return c;
}

function toHex(c: { r: number; g: number; b: number }): string {
  const h = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`.toUpperCase();
}

function solid(c: Rgba): SolidPaint {
  return { type: "SOLID", color: { r: c.r, g: c.g, b: c.b }, opacity: c.a };
}

async function loadTextFonts(node: TextNode): Promise<void> {
  const len = node.characters.length;
  const fonts =
    len > 0 ? node.getRangeAllFontNames(0, len) : node.fontName !== figma.mixed ? [node.fontName as FontName] : [];
  await Promise.all(fonts.map((f) => figma.loadFontAsync(f)));
}

let fontList: Font[] | null = null;
const WEIGHT_NAMES: Record<number, string[]> = {
  100: ["Thin", "Hairline"],
  200: ["Extra Light", "ExtraLight", "Ultra Light", "UltraLight"],
  300: ["Light"],
  400: ["Regular", "Normal", "Book", "Roman"],
  500: ["Medium"],
  600: ["Semi Bold", "SemiBold", "Demi Bold", "DemiBold"],
  700: ["Bold"],
  800: ["Extra Bold", "ExtraBold", "Ultra Bold", "UltraBold"],
  900: ["Black", "Heavy"],
};

async function resolveFont(family: string, style?: string, weight?: number, italic?: boolean): Promise<FontName> {
  if (style) return { family, style };
  if (!fontList) fontList = await figma.listAvailableFontsAsync();
  const styles = fontList.filter((f) => f.fontName.family === family).map((f) => f.fontName.style);
  if (!styles.length) throw new Error(`Font family not available: ${family}`);
  const w = weight ? Math.round(weight / 100) * 100 : 400;
  const names = WEIGHT_NAMES[w] ?? WEIGHT_NAMES[400];
  for (const name of names) {
    const want = italic ? `${name} Italic` : name;
    const hit = styles.find((s) => s.toLowerCase() === want.toLowerCase());
    if (hit) return { family, style: hit };
  }
  if (italic) {
    const hit = styles.find((s) => /italic/i.test(s));
    if (hit) return { family, style: hit };
  }
  return { family, style: styles.includes("Regular") ? "Regular" : styles[0] };
}

function pageOf(node: BaseNode): PageNode | null {
  let n: BaseNode | null = node;
  while (n && n.type !== "PAGE") n = n.parent;
  return n as PageNode | null;
}

function pathOf(node: BaseNode, max = 4): string {
  const parts: string[] = [];
  let n: BaseNode | null = node.parent;
  while (n && n.type !== "PAGE" && n.type !== "DOCUMENT" && parts.length < max) {
    parts.unshift(n.name);
    n = n.parent;
  }
  return parts.join(" / ");
}

function owningComponent(node: BaseNode): ComponentNode | ComponentSetNode | null {
  let n: BaseNode | null = node;
  while (n) {
    if (n.type === "COMPONENT") {
      return n.parent && n.parent.type === "COMPONENT_SET" ? (n.parent as ComponentSetNode) : (n as ComponentNode);
    }
    if (n.type === "COMPONENT_SET") return n as ComponentSetNode;
    n = n.parent;
  }
  return null;
}

/** Accepts "Label" or "Label#12:3" and returns the real definition key. */
function resolvePropKey(defs: Record<string, any>, name: string): string {
  if (name in defs) return name;
  const base = (k: string) => k.replace(/#[^#]*$/, "");
  const hits = Object.keys(defs).filter((k) => base(k) === name || base(k).toLowerCase() === name.toLowerCase());
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) throw new Error(`Property name "${name}" is ambiguous: ${hits.join(", ")}`);
  throw new Error(`No component property "${name}". Available: ${Object.keys(defs).join(", ") || "(none)"}`);
}

function propDefsOf(node: ComponentNode | ComponentSetNode | InstanceNode): Record<string, any> {
  if (node.type === "INSTANCE") return node.componentProperties as any;
  if (node.type === "COMPONENT" && node.parent && node.parent.type === "COMPONENT_SET") {
    return (node.parent as ComponentSetNode).componentPropertyDefinitions as any;
  }
  return node.componentPropertyDefinitions as any;
}

function asComponentHost(node: BaseNode): ComponentNode | ComponentSetNode {
  if (node.type === "COMPONENT_SET") return node;
  if (node.type === "COMPONENT") {
    return node.parent && node.parent.type === "COMPONENT_SET" ? (node.parent as ComponentSetNode) : node;
  }
  throw new Error(`${node.id} is a ${node.type}; pass a component or component set`);
}

function asInstance(node: BaseNode): InstanceNode {
  if (node.type !== "INSTANCE") throw new Error(`${node.id} is a ${node.type}, not an INSTANCE`);
  return node;
}

function plainBox(n: SceneNode) {
  return { x: Math.round(n.x), y: Math.round(n.y), width: Math.round(n.width), height: Math.round(n.height) };
}

// ------------------------------------------------------------------ annotations

async function getAnnotations(p: Params, nodeIds?: string[]) {
  const roots = await scope(p, nodeIds);
  let cats: AnnotationCategory[] = [];
  try {
    cats = await figma.annotations.getAnnotationCategoriesAsync();
  } catch {
    cats = [];
  }
  const catMap = new Map(cats.map((c) => [c.id, c]));
  const limit = p.limit ?? 500;
  const out: any[] = [];
  walk(roots, (n) => {
    if (out.length >= limit) return false;
    const anns = (n as any).annotations as ReadonlyArray<Annotation> | undefined;
    if (anns && anns.length) {
      out.push({
        nodeId: n.id,
        name: n.name,
        type: n.type,
        annotations: anns.map((a) => ({
          label: a.label,
          labelMarkdown: a.labelMarkdown,
          properties: a.properties?.map((x) => x.type),
          category: a.categoryId ? catMap.get(a.categoryId)?.label : undefined,
          categoryId: a.categoryId,
        })),
      });
    }
    if (p.includeChildren === false) return false;
  });
  return { count: out.length, nodes: out, categories: cats.map((c) => ({ id: c.id, label: c.label, color: c.color })) };
}

async function setAnnotations(p: Params) {
  const mode: "append" | "replace" | "clear" = p.mode ?? "append";
  const items: any[] = Array.isArray(p.items) ? p.items : [];
  if (!items.length) throw new Error("Pass items: [{nodeId, label | labelMarkdown, properties?, category?}]");
  let cats = await figma.annotations.getAnnotationCategoriesAsync();
  const byNode = new Map<string, any[]>();
  for (const it of items) {
    if (!it.nodeId) throw new Error("Every item needs nodeId");
    if (!byNode.has(it.nodeId)) byNode.set(it.nodeId, []);
    byNode.get(it.nodeId)!.push(it);
  }
  const results: any[] = [];
  for (const [id, list] of byNode) {
    const node = (await sceneById(id)) as any;
    if (!("annotations" in node)) throw new Error(`${id} (${node.type}) does not support annotations`);
    const next: Annotation[] = [];
    if (mode === "append") {
      for (const a of node.annotations as ReadonlyArray<Annotation>) {
        const copy: any = {};
        if (a.labelMarkdown) copy.labelMarkdown = a.labelMarkdown;
        else if (a.label) copy.label = a.label;
        if (a.properties?.length) copy.properties = a.properties.map((x) => ({ type: x.type }));
        if (a.categoryId) copy.categoryId = a.categoryId;
        next.push(copy);
      }
    }
    if (mode !== "clear") {
      for (const it of list) {
        const a: any = {};
        if (it.labelMarkdown) a.labelMarkdown = String(it.labelMarkdown);
        else if (it.label) a.label = String(it.label);
        if (Array.isArray(it.properties) && it.properties.length) a.properties = it.properties.map((t: string) => ({ type: t }));
        if (!a.label && !a.labelMarkdown && !a.properties) throw new Error(`Annotation for ${id} needs label, labelMarkdown or properties`);
        if (it.category) {
          let cat = cats.find((c) => c.id === it.category || c.label.toLowerCase() === String(it.category).toLowerCase());
          if (!cat) {
            cat = await figma.annotations.addAnnotationCategoryAsync({
              label: String(it.category),
              color: (it.categoryColor ?? "blue") as AnnotationCategoryColor,
            });
            cats = [...cats, cat];
          }
          a.categoryId = cat.id;
        }
        next.push(a);
      }
    }
    node.annotations = next;
    results.push({ nodeId: id, annotations: next.length });
  }
  return { mode, results };
}

// ------------------------------------------------------------------ component properties

async function addComponentProperty(p: Params) {
  const host = asComponentHost(await nodeById(p.nodeId));
  const type = String(p.type ?? "").toUpperCase() as ComponentPropertyType;
  if (!["BOOLEAN", "TEXT", "INSTANCE_SWAP", "VARIANT", "SLOT"].includes(type)) {
    throw new Error("type must be BOOLEAN, TEXT, INSTANCE_SWAP, VARIANT or SLOT");
  }
  let def = p.defaultValue;
  if (def === undefined) def = type === "BOOLEAN" ? true : type === "TEXT" ? "Text" : "";
  const opts: any = {};
  if (Array.isArray(p.preferredValues)) opts.preferredValues = p.preferredValues;
  const key = (host as any).addComponentProperty(String(p.name), type, def, Object.keys(opts).length ? opts : undefined);
  return { nodeId: host.id, propertyKey: key, definitions: host.componentPropertyDefinitions };
}

async function editComponentProperty(p: Params) {
  const host = asComponentHost(await nodeById(p.nodeId));
  const key = resolvePropKey(host.componentPropertyDefinitions, String(p.propertyName));
  const patch: any = {};
  if (p.name !== undefined) patch.name = String(p.name);
  if (p.defaultValue !== undefined) patch.defaultValue = p.defaultValue;
  if (p.preferredValues !== undefined) patch.preferredValues = p.preferredValues;
  if (!Object.keys(patch).length) throw new Error("Pass name, defaultValue or preferredValues");
  const newKey = (host as any).editComponentProperty(key, patch);
  return { nodeId: host.id, propertyKey: newKey, definitions: host.componentPropertyDefinitions };
}

async function deleteComponentProperty(p: Params) {
  const host = asComponentHost(await nodeById(p.nodeId));
  const key = resolvePropKey(host.componentPropertyDefinitions, String(p.propertyName));
  (host as any).deleteComponentProperty(key);
  return { nodeId: host.id, deleted: key, definitions: host.componentPropertyDefinitions };
}

async function bindComponentProperty(p: Params, nodeIds?: string[]) {
  const field = String(p.field ?? "");
  if (!["visible", "characters", "mainComponent"].includes(field)) throw new Error("field must be visible, characters or mainComponent");
  const out: any[] = [];
  for (const id of ids(p, nodeIds)) {
    const node = (await sceneById(id)) as any;
    const host = owningComponent(node.parent ?? node);
    if (!host) throw new Error(`${id} is not inside a component`);
    const refs = { ...(node.componentPropertyReferences ?? {}) };
    if (p.propertyName === null || p.propertyName === "") {
      delete refs[field];
    } else {
      refs[field] = resolvePropKey(host.componentPropertyDefinitions, String(p.propertyName));
    }
    node.componentPropertyReferences = refs;
    out.push({ nodeId: id, componentPropertyReferences: node.componentPropertyReferences });
  }
  return { results: out };
}

// ------------------------------------------------------------------ instances

async function getInstanceOverrides(p: Params, nodeIds?: string[]) {
  const out: any[] = [];
  for (const id of ids(p, nodeIds)) {
    const inst = asInstance(await nodeById(id));
    const main = await inst.getMainComponentAsync();
    const overrides = [];
    for (const o of inst.overrides) {
      const sub = await figma.getNodeByIdAsync(o.id);
      overrides.push({ id: o.id, name: sub?.name, type: sub?.type, fields: o.overriddenFields });
    }
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(inst.componentProperties)) props[k] = (v as any).value;
    out.push({
      nodeId: inst.id,
      name: inst.name,
      mainComponent: main
        ? {
            id: main.id,
            name: main.name,
            key: main.key,
            componentSet: main.parent && main.parent.type === "COMPONENT_SET" ? main.parent.name : undefined,
            remote: main.remote,
          }
        : null,
      componentProperties: props,
      overrides,
    });
  }
  return out.length === 1 ? out[0] : { instances: out };
}

async function setInstanceProperties(p: Params, nodeIds?: string[]) {
  const props = p.properties as Record<string, any> | undefined;
  if (!props || !Object.keys(props).length) throw new Error("Pass properties: {name: value}");
  const out: any[] = [];
  for (const id of ids(p, nodeIds)) {
    const inst = asInstance(await nodeById(id));
    const defs = inst.componentProperties as any;
    const resolved: Record<string, any> = {};
    for (const [k, v] of Object.entries(props)) resolved[resolvePropKey(defs, k)] = v;
    inst.setProperties(resolved);
    const now: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(inst.componentProperties)) now[k] = (v as any).value;
    out.push({ nodeId: id, componentProperties: now });
  }
  return { results: out };
}

const COPYABLE = new Set([
  "fills", "strokes", "strokeWeight", "strokeAlign", "opacity", "visible", "effects", "cornerRadius",
  "topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius", "blendMode", "isMask",
  "fontSize", "fontName", "letterSpacing", "lineHeight", "textCase", "textDecoration", "textAlignHorizontal",
  "textAlignVertical", "paragraphSpacing", "itemSpacing", "paddingLeft", "paddingRight", "paddingTop",
  "paddingBottom", "primaryAxisAlignItems", "counterAxisAlignItems", "layoutMode", "clipsContent", "dashPattern",
]);

function subId(srcInstanceId: string, tgtInstanceId: string, id: string): string {
  if (id === srcInstanceId) return tgtInstanceId;
  const s = srcInstanceId.replace(/^I/, "");
  const t = tgtInstanceId.replace(/^I/, "");
  if (id.startsWith(`I${s};`)) return `I${t};${id.slice(s.length + 2)}`;
  return id;
}

async function copyInstanceOverrides(p: Params) {
  const src = asInstance(await nodeById(p.sourceId));
  const targets: string[] = Array.isArray(p.targetIds) ? p.targetIds : [];
  if (!targets.length) throw new Error("Pass targetIds");
  const srcProps: Record<string, any> = {};
  for (const [k, v] of Object.entries(src.componentProperties)) srcProps[k] = (v as any).value;
  const results: any[] = [];
  for (const tid of targets) {
    const tgt = asInstance(await nodeById(tid));
    const copied: string[] = [];
    const skipped: string[] = [];
    if (p.includeProperties !== false) {
      const tdefs = tgt.componentProperties as any;
      const apply: Record<string, any> = {};
      for (const [k, v] of Object.entries(srcProps)) if (k in tdefs) apply[k] = v;
      if (Object.keys(apply).length) {
        try {
          tgt.setProperties(apply);
          copied.push(`componentProperties(${Object.keys(apply).length})`);
        } catch (e) {
          skipped.push(`componentProperties: ${e instanceof Error ? e.message : e}`);
        }
      }
    }
    for (const o of src.overrides) {
      const s = (await figma.getNodeByIdAsync(o.id)) as any;
      const t = (await figma.getNodeByIdAsync(subId(src.id, tgt.id, o.id))) as any;
      if (!s || !t) {
        skipped.push(`${o.id}: no matching layer`);
        continue;
      }
      const fields = ([...o.overriddenFields] as string[]).sort((a, b) => (a === "characters" ? -1 : b === "characters" ? 1 : 0));
      for (const f of fields) {
        try {
          if (f === "characters" && t.type === "TEXT") {
            await loadTextFonts(t);
            await loadTextFonts(s);
            t.characters = s.characters;
          } else if (f === "mainComponent" && t.type === "INSTANCE" && s.type === "INSTANCE") {
            const m = await s.getMainComponentAsync();
            if (m) t.swapComponent(m);
          } else if (f === "width" || f === "height") {
            t.resize(s.width, s.height);
          } else if (COPYABLE.has(f) && s[f] !== figma.mixed) {
            if (f === "fontName" || f === "fontSize" || f === "letterSpacing" || f === "lineHeight") await loadTextFonts(t);
            if (f === "fontName") await figma.loadFontAsync(s.fontName);
            t[f] = s[f];
          } else {
            skipped.push(`${o.id}.${f}`);
            continue;
          }
          copied.push(`${t.name}.${f}`);
        } catch (e) {
          skipped.push(`${o.id}.${f}: ${e instanceof Error ? e.message : e}`);
        }
      }
    }
    results.push({ targetId: tid, copied: copied.length, skipped });
  }
  return { sourceId: src.id, results };
}

async function resetInstanceOverrides(p: Params, nodeIds?: string[]) {
  const out = [];
  for (const id of ids(p, nodeIds)) {
    const inst = asInstance(await nodeById(id));
    inst.resetOverrides();
    // resetOverrides() leaves TEXT/BOOLEAN/INSTANCE_SWAP property values alone;
    // put those back to the main component's defaults too (variants stay as chosen).
    const main = await inst.getMainComponentAsync();
    const reset: string[] = [];
    if (main && p.keepProperties !== true) {
      const defs = (main.parent && main.parent.type === "COMPONENT_SET" ? main.parent : main).componentPropertyDefinitions as Record<string, any>;
      const back: Record<string, string | boolean> = {};
      for (const [key, def] of Object.entries(defs)) {
        if (def.type === "VARIANT" || !(key in inst.componentProperties)) continue;
        if ((inst.componentProperties as any)[key].value !== def.defaultValue) back[key] = def.defaultValue;
      }
      if (Object.keys(back).length) {
        inst.setProperties(back);
        reset.push(...Object.keys(back));
      }
    }
    out.push({ nodeId: id, propertiesReset: reset });
  }
  return { reset: out };
}

// ------------------------------------------------------------------ vector / mask

async function outlineStroke(p: Params, nodeIds?: string[]) {
  const out: any[] = [];
  for (const id of ids(p, nodeIds)) {
    const node = (await sceneById(id)) as any;
    if (typeof node.outlineStroke !== "function") throw new Error(`${id} (${node.type}) cannot outline strokes`);
    const v: VectorNode | null = node.outlineStroke();
    if (!v) {
      out.push({ nodeId: id, result: null, note: "no strokes" });
      continue;
    }
    const parent = node.parent as ChildrenMixin & BaseNode;
    const idx = parent.children.indexOf(node);
    parent.insertChild(idx + 1, v);
    v.name = `${node.name} (outlined)`;
    if (!p.keepOriginal) node.remove();
    out.push({ nodeId: id, outlinedId: v.id, keptOriginal: !!p.keepOriginal });
  }
  return { results: out };
}

async function setMask(p: Params, nodeIds?: string[]) {
  const out = [];
  for (const id of ids(p, nodeIds)) {
    const node = (await sceneById(id)) as any;
    if (!("isMask" in node)) throw new Error(`${id} (${node.type}) cannot be a mask`);
    node.isMask = p.isMask !== false;
    if (p.maskType) node.maskType = p.maskType;
    out.push({ nodeId: id, isMask: node.isMask, maskType: node.maskType });
  }
  return { results: out, note: "A mask clips the siblings above it in the same parent; group the mask with what it should clip." };
}

// ------------------------------------------------------------------ images & assets

async function setImageFill(p: Params, nodeIds?: string[]) {
  if (!p.imageBase64) throw new Error("imageBase64 missing");
  const image = figma.createImage(figma.base64Decode(String(p.imageBase64)));
  const size = await image.getSizeAsync();
  const paint: ImagePaint = {
    type: "IMAGE",
    imageHash: image.hash,
    scaleMode: (p.scaleMode ?? "FILL") as ImagePaint["scaleMode"],
    opacity: p.opacity ?? 1,
  };
  const out = [];
  for (const id of ids(p, nodeIds)) {
    const node = (await sceneById(id)) as any;
    if (!("fills" in node)) throw new Error(`${id} (${node.type}) has no fills`);
    const current = node.fills === figma.mixed ? [] : [...node.fills];
    node.fills = p.mode === "append" ? [...current, paint] : [paint];
    out.push(id);
  }
  return { imageHash: image.hash, imageSize: size, nodes: out };
}

function sniffExt(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "gif";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return "webp";
  return "bin";
}

const VECTOR_TYPES = new Set(["VECTOR", "BOOLEAN_OPERATION", "STAR", "POLYGON", "LINE"]);

/** True when a container holds only vector shapes (an icon or logo). */
function isVectorOnly(node: BaseNode): boolean {
  if (VECTOR_TYPES.has(node.type)) return true;
  if (!("children" in node)) return node.type === "ELLIPSE" || node.type === "RECTANGLE";
  const kids = (node as ChildrenMixin).children;
  if (!kids.length) return false;
  return kids.every((k) => isVectorOnly(k) && !hasImageFill(k));
}

function hasImageFill(node: BaseNode): boolean {
  const fills = (node as any).fills;
  return Array.isArray(fills) && fills.some((f: Paint) => f.type === "IMAGE" && f.visible !== false);
}

function iconLike(node: BaseNode): boolean {
  if (VECTOR_TYPES.has(node.type)) return true;
  if (["FRAME", "GROUP", "INSTANCE", "COMPONENT"].includes(node.type)) {
    const box = node as SceneNode;
    const small = box.width <= 128 && box.height <= 128;
    return (small || /icon|logo|glyph|symbol|\bic[_-]/i.test(node.name)) && isVectorOnly(node);
  }
  return false;
}

async function collectAssets(p: Params, nodeIds?: string[]) {
  const roots = await scope(p, nodeIds);
  const maxAssets = p.maxAssets ?? 60;
  const maxBytes = (p.maxMegabytes ?? 40) * 1024 * 1024;
  const images = new Map<string, { names: string[]; nodeIds: string[] }>();
  const vectors: SceneNode[] = [];
  const explicit: string[] = Array.isArray(p.exportNodeIds) ? p.exportNodeIds : [];
  walk(roots, (n) => {
    if (n.type === "PAGE" || n.type === "DOCUMENT") return;
    if ((n as SceneNode).visible === false && !p.includeHidden) return false;
    if (p.images !== false) {
      const fills = (n as any).fills;
      if (Array.isArray(fills)) {
        for (const f of fills as Paint[]) {
          if (f.type === "IMAGE" && f.imageHash) {
            const e = images.get(f.imageHash) ?? { names: [], nodeIds: [] };
            if (e.names.length < 5) e.names.push(n.name);
            if (e.nodeIds.length < 5) e.nodeIds.push(n.id);
            images.set(f.imageHash, e);
          }
        }
      }
    }
    if (p.vectors !== false && !explicit.length && iconLike(n)) {
      vectors.push(n as SceneNode);
      return false;
    }
  });
  for (const id of explicit) vectors.push(await sceneById(id));
  const assets: any[] = [];
  let bytes = 0;
  const skipped: string[] = [];
  for (const [hash, info] of images) {
    if (assets.length >= maxAssets || bytes > maxBytes) {
      skipped.push(`image ${hash}`);
      continue;
    }
    const img = figma.getImageByHash(hash);
    if (!img) continue;
    const data = await img.getBytesAsync();
    bytes += data.length;
    assets.push({ kind: "image", name: info.names[0], nodeIds: info.nodeIds, imageHash: hash, ext: sniffExt(data), base64: figma.base64Encode(data) });
  }
  const fmt = String(p.vectorFormat ?? "SVG").toUpperCase();
  for (const v of vectors) {
    if (assets.length >= maxAssets || bytes > maxBytes) {
      skipped.push(`vector ${v.id}`);
      continue;
    }
    if (fmt === "SVG") {
      const svg = await v.exportAsync({ format: "SVG_STRING", svgIdAttribute: false } as any);
      bytes += (svg as unknown as string).length;
      assets.push({ kind: "vector", name: v.name, nodeIds: [v.id], ext: "svg", svg });
    } else {
      const data = await v.exportAsync({ format: fmt === "JPG" ? "JPG" : "PNG", constraint: { type: "SCALE", value: p.scale ?? 2 } });
      bytes += data.length;
      assets.push({ kind: "vector", name: v.name, nodeIds: [v.id], ext: fmt === "JPG" ? "jpg" : "png", base64: figma.base64Encode(data) });
    }
  }
  return { assets, skipped, totalBytes: bytes };
}

// ------------------------------------------------------------------ text

async function scanTextNodes(p: Params, nodeIds?: string[]) {
  const roots = await scope(p, nodeIds);
  const limit = p.limit ?? 500;
  const maxChars = p.maxChars ?? 400;
  const out: any[] = [];
  let total = 0;
  walk(roots, (n) => {
    if ((n as SceneNode).visible === false && !p.includeHidden) return false;
    if (n.type === "TEXT") {
      total++;
      if (out.length < limit) {
        const t = n as TextNode;
        const font = t.fontName === figma.mixed ? "MIXED" : `${(t.fontName as FontName).family} ${(t.fontName as FontName).style}`;
        out.push({
          id: t.id,
          name: t.name,
          characters: t.characters.length > maxChars ? t.characters.slice(0, maxChars) + "…" : t.characters,
          font,
          fontSize: t.fontSize === figma.mixed ? "MIXED" : t.fontSize,
          path: pathOf(t),
        });
      }
    }
  });
  return { total, returned: out.length, textNodes: out };
}

async function setTextContents(p: Params) {
  const items: any[] = Array.isArray(p.items) ? p.items : [];
  if (!items.length) throw new Error("Pass items: [{nodeId, text}]");
  const results = [];
  for (const it of items) {
    try {
      const node = await nodeById(it.nodeId);
      const text = (node.type === "TEXT" ? node : (node as any).text) as TextNode | TextSublayerNode | undefined;
      if (!text || typeof (text as any).characters !== "string") throw new Error(`${node.type} has no text`);
      if (node.type === "TEXT") await loadTextFonts(node);
      else await figma.loadFontAsync((text as TextSublayerNode).fontName as FontName);
      (text as any).characters = String(it.text);
      results.push({ nodeId: it.nodeId, ok: true });
    } catch (e) {
      results.push({ nodeId: it.nodeId, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { updated: results.filter((r) => r.ok).length, results };
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function findReplaceText(p: Params, nodeIds?: string[]) {
  if (p.find === undefined || p.find === "") throw new Error("find is required");
  const flags = "g" + (p.caseSensitive ? "" : "i");
  let source = p.regex ? String(p.find) : escapeRe(String(p.find));
  if (p.wholeWord) source = `\\b${source}\\b`;
  const re = new RegExp(source, flags);
  const one = new RegExp(source, flags.replace("g", ""));
  const replacement = String(p.replace ?? "");
  const roots = await scope(p, nodeIds);
  const hits: TextNode[] = [];
  walk(roots, (n) => {
    if (n.type === "TEXT") {
      re.lastIndex = 0;
      if (re.test((n as TextNode).characters)) hits.push(n as TextNode);
    }
  });
  const limit = p.limit ?? 500;
  const changes: any[] = [];
  for (const t of hits.slice(0, limit)) {
    const before = t.characters;
    const matches = [...before.matchAll(re)];
    const after = before.replace(re, replacement);
    changes.push({ nodeId: t.id, name: t.name, matches: matches.length, before: before.slice(0, 200), after: after.slice(0, 200) });
    if (p.dryRun) continue;
    await loadTextFonts(t);
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i];
      const start = m.index ?? 0;
      const end = start + m[0].length;
      const rep = p.regex ? m[0].replace(one, replacement) : replacement;
      if (rep.length) t.insertCharacters(end, rep, "BEFORE");
      if (end > start) t.deleteCharacters(start, end);
    }
  }
  return { dryRun: !!p.dryRun, nodesMatched: hits.length, changed: p.dryRun ? 0 : changes.length, changes };
}

async function styleTextRange(p: Params) {
  const node = await nodeById(p.nodeId);
  if (node.type !== "TEXT") throw new Error(`${p.nodeId} is a ${node.type}, not TEXT`);
  const t = node as TextNode;
  const text = t.characters;
  const ranges: Array<[number, number]> = [];
  if (p.match !== undefined) {
    const re = new RegExp(escapeRe(String(p.match)), p.caseSensitive ? "g" : "gi");
    for (const m of text.matchAll(re)) {
      ranges.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
      if (p.matchAll === false) break;
    }
    if (!ranges.length) throw new Error(`"${p.match}" not found in the text`);
  } else {
    const start = p.start ?? 0;
    const end = p.end ?? text.length;
    if (start < 0 || end > text.length || start >= end) throw new Error(`Invalid range ${start}-${end} (length ${text.length})`);
    ranges.push([start, end]);
  }
  await loadTextFonts(t);
  const s = p.style ?? {};
  let font: FontName | null = null;
  if (s.fontFamily || s.fontStyle || s.fontWeight || s.italic) {
    const fam = s.fontFamily ?? (t.getRangeFontName(ranges[0][0], ranges[0][1]) as FontName).family;
    font = await resolveFont(fam, s.fontStyle, s.fontWeight, s.italic);
    await figma.loadFontAsync(font);
  }
  let styleId: string | null = null;
  if (s.textStyle) {
    const styles = await figma.getLocalTextStylesAsync();
    const hit = styles.find((x) => x.id === s.textStyle || x.name === s.textStyle);
    if (!hit) throw new Error(`Text style not found: ${s.textStyle}`);
    await figma.loadFontAsync(hit.fontName);
    styleId = hit.id;
  }
  let colorVar: Variable | null = null;
  if (s.colorVariable) {
    const vars = await figma.variables.getLocalVariablesAsync("COLOR");
    colorVar = vars.find((v) => v.id === s.colorVariable || v.name === s.colorVariable) ?? null;
    if (!colorVar) throw new Error(`Color variable not found: ${s.colorVariable}`);
  }
  for (const [a, b] of ranges) {
    if (styleId) await t.setRangeTextStyleIdAsync(a, b, styleId);
    if (font) t.setRangeFontName(a, b, font);
    if (s.fontSize) t.setRangeFontSize(a, b, s.fontSize);
    if (s.color) t.setRangeFills(a, b, [solid(mustColor(s.color, "color"))]);
    if (colorVar) {
      const base = solid(s.color ? mustColor(s.color, "color") : { r: 0, g: 0, b: 0, a: 1 });
      t.setRangeFills(a, b, [figma.variables.setBoundVariableForPaint(base, "color", colorVar)]);
    }
    if (s.textDecoration) t.setRangeTextDecoration(a, b, s.textDecoration);
    if (s.textCase) t.setRangeTextCase(a, b, s.textCase);
    if (s.letterSpacing !== undefined) {
      t.setRangeLetterSpacing(a, b, typeof s.letterSpacing === "object" ? s.letterSpacing : { value: s.letterSpacing, unit: "PIXELS" });
    }
    if (s.lineHeight !== undefined) {
      const lh = s.lineHeight;
      t.setRangeLineHeight(
        a,
        b,
        lh === "auto"
          ? { unit: "AUTO" }
          : typeof lh === "string" && lh.endsWith("%")
            ? { value: parseFloat(lh), unit: "PERCENT" }
            : { value: Number(lh), unit: "PIXELS" }
      );
    }
    if (s.hyperlink !== undefined) {
      t.setRangeHyperlink(a, b, s.hyperlink ? { type: "URL", value: String(s.hyperlink) } : null);
    }
  }
  return { nodeId: t.id, ranges, applied: Object.keys(s) };
}

// ------------------------------------------------------------------ plugin data

async function getPluginDataTool(p: Params) {
  const node = await nodeById(p.nodeId);
  const shared = p.scope !== "private";
  const ns = String(p.namespace ?? NS);
  if (p.key) {
    return { nodeId: node.id, key: p.key, value: shared ? node.getSharedPluginData(ns, p.key) : node.getPluginData(p.key) };
  }
  const keys = shared ? node.getSharedPluginDataKeys(ns) : node.getPluginDataKeys();
  const data: Record<string, string> = {};
  for (const k of keys) data[k] = shared ? node.getSharedPluginData(ns, k) : node.getPluginData(k);
  return { nodeId: node.id, scope: shared ? "shared" : "private", namespace: shared ? ns : undefined, data };
}

async function setPluginDataTool(p: Params, nodeIds?: string[]) {
  if (!p.key) throw new Error("key is required");
  const value = typeof p.value === "string" ? p.value : p.value === undefined || p.value === null ? "" : JSON.stringify(p.value);
  const shared = p.scope !== "private";
  const ns = String(p.namespace ?? NS);
  const out = [];
  for (const id of ids(p, nodeIds)) {
    const node = await nodeById(id);
    if (shared) node.setSharedPluginData(ns, String(p.key), value);
    else node.setPluginData(String(p.key), value);
    out.push(id);
  }
  return { nodes: out, key: p.key, deleted: value === "", scope: shared ? "shared" : "private" };
}

// ------------------------------------------------------------------ canvas helpers

async function findFreeSpace(p: Params) {
  const container = (p.parentId ? await nodeById(p.parentId) : figma.currentPage) as BaseNode & ChildrenMixin;
  if (!("children" in container)) throw new Error("parentId must be a page, frame or section");
  const margin = p.margin ?? 100;
  const kids = container.children.filter((c) => c.visible !== false);
  if (!kids.length) return { x: 0, y: 0, bounds: null };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const k of kids) {
    minX = Math.min(minX, k.x);
    minY = Math.min(minY, k.y);
    maxX = Math.max(maxX, k.x + k.width);
    maxY = Math.max(maxY, k.y + k.height);
  }
  const below = p.direction === "below";
  return {
    x: Math.round(below ? minX : maxX + margin),
    y: Math.round(below ? maxY + margin : minY),
    bounds: { x: Math.round(minX), y: Math.round(minY), width: Math.round(maxX - minX), height: Math.round(maxY - minY) },
    direction: below ? "below" : "right",
  };
}

async function getViewport() {
  const v = figma.viewport;
  return {
    editorType: figma.editorType,
    currentPage: { id: figma.currentPage.id, name: figma.currentPage.name },
    selection: figma.currentPage.selection.map((n) => ({ id: n.id, name: n.name, type: n.type })),
    center: { x: Math.round(v.center.x), y: Math.round(v.center.y) },
    zoom: v.zoom,
    bounds: { x: Math.round(v.bounds.x), y: Math.round(v.bounds.y), width: Math.round(v.bounds.width), height: Math.round(v.bounds.height) },
  };
}

async function notify(p: Params) {
  figma.notify(String(p.message ?? ""), { timeout: p.timeout ?? 4000, error: !!p.error });
  return { shown: true };
}

// ------------------------------------------------------------------ change tracking

interface ChangeEntry {
  seq: number;
  time: number;
  pageId: string;
  pageName: string;
  type: string;
  origin: string;
  nodeId: string;
  nodeType?: string;
  nodeName?: string;
  properties?: string[];
}
const changeLog: ChangeEntry[] = [];
let changeSeq = 0;
let trackedPage: PageNode | null = null;
const trackingSince = Date.now();

function onNodeChange(e: NodeChangeEvent) {
  const page = trackedPage;
  for (const c of e.nodeChanges) {
    const entry: ChangeEntry = {
      seq: ++changeSeq,
      time: Date.now(),
      pageId: page?.id ?? "",
      pageName: page?.name ?? "",
      type: c.type,
      origin: c.origin,
      nodeId: c.id,
    };
    try {
      const n = c.node as any;
      entry.nodeType = n.type;
      if (!n.removed) entry.nodeName = n.name;
    } catch {
      // removed nodes may not expose fields
    }
    if (c.type === "PROPERTY_CHANGE") entry.properties = [...c.properties];
    changeLog.push(entry);
  }
  if (changeLog.length > 3000) changeLog.splice(0, changeLog.length - 3000);
}

function trackCurrentPage() {
  try {
    if (trackedPage) trackedPage.off("nodechange", onNodeChange);
  } catch {
    // page may be gone
  }
  try {
    trackedPage = figma.currentPage;
    trackedPage.on("nodechange", onNodeChange);
  } catch {
    trackedPage = null;
  }
}

try {
  trackCurrentPage();
  figma.on("currentpagechange", trackCurrentPage);
} catch {
  // change tracking is best-effort
}

async function getDocumentChanges(p: Params) {
  // Figma delivers nodechange events asynchronously; let pending ones arrive first.
  await new Promise((r) => setTimeout(r, 250));
  const since = p.since ?? 0;
  let list = changeLog.filter((c) => c.seq > since);
  if (p.origin) list = list.filter((c) => c.origin === p.origin);
  if (p.collapse !== false) {
    const byNode = new Map<string, ChangeEntry & { count: number }>();
    for (const c of list) {
      const prev = byNode.get(c.nodeId);
      if (!prev) {
        byNode.set(c.nodeId, { ...c, count: 1 });
        continue;
      }
      prev.count++;
      prev.seq = c.seq;
      prev.time = c.time;
      if (c.type === "DELETE") prev.type = prev.type === "CREATE" ? "CREATE+DELETE" : "DELETE";
      else if (c.type === "PROPERTY_CHANGE" && prev.type === "PROPERTY_CHANGE") {
        prev.properties = [...new Set([...(prev.properties ?? []), ...(c.properties ?? [])])];
      }
      if (c.nodeName) prev.nodeName = c.nodeName;
    }
    list = [...byNode.values()];
  }
  const limit = p.limit ?? 500;
  return {
    cursor: changeSeq,
    trackingSince: new Date(trackingSince).toISOString(),
    trackedPage: trackedPage ? { id: trackedPage.id, name: trackedPage.name } : null,
    total: list.length,
    changes: list.slice(-limit),
    note: "Tracks the page open in Figma since the plugin started (switching pages moves tracking). Pass cursor back as since to get only newer changes.",
  };
}

// ------------------------------------------------------------------ components

async function arrangeComponentSet(p: Params) {
  let set = await nodeById(p.nodeId);
  if (set.type === "COMPONENT" && set.parent?.type === "COMPONENT_SET") set = set.parent;
  if (set.type !== "COMPONENT_SET") throw new Error(`${p.nodeId} is not a component set`);
  const cs = set as ComponentSetNode;
  const gap = p.gap ?? 24;
  const pad = p.padding ?? 32;
  const groups = cs.variantGroupProperties ?? {};
  const propNames = Object.keys(groups);
  const variants = cs.children.filter((c) => c.type === "COMPONENT") as ComponentNode[];
  if (!variants.length) throw new Error("Component set has no variants");
  const colProp = p.columnProperty ? resolvePropKey(groups, p.columnProperty) : propNames[propNames.length - 1];
  const rowProps = propNames.filter((n) => n !== colProp);
  const colValues = colProp ? groups[colProp].values : [""];
  const rowKey = (v: ComponentNode) => rowProps.map((r) => v.variantProperties?.[r] ?? "").join(" / ");
  const order = (r: string, val: string) => groups[r]?.values.indexOf(val) ?? 0;
  const rowKeys = [...new Set(variants.map(rowKey))].sort((a, b) => {
    const pa = a.split(" / ");
    const pb = b.split(" / ");
    for (let i = 0; i < rowProps.length; i++) {
      const d = order(rowProps[i], pa[i]) - order(rowProps[i], pb[i]);
      if (d) return d;
    }
    return 0;
  });
  if (cs.layoutMode !== "NONE") cs.layoutMode = "NONE";
  const colW = colValues.map((cv) => Math.max(0, ...variants.filter((v) => (colProp ? v.variantProperties?.[colProp] : "") === cv).map((v) => v.width)));
  const rowH = rowKeys.map((rk) => Math.max(0, ...variants.filter((v) => rowKey(v) === rk).map((v) => v.height)));
  const colX: number[] = [];
  let x = pad;
  for (const w of colW) {
    colX.push(x);
    x += w + gap;
  }
  const rowY: number[] = [];
  let y = pad;
  for (const h of rowH) {
    rowY.push(y);
    y += h + gap;
  }
  for (const v of variants) {
    const ci = Math.max(0, colProp ? colValues.indexOf(v.variantProperties?.[colProp] ?? "") : 0);
    const ri = Math.max(0, rowKeys.indexOf(rowKey(v)));
    v.x = colX[ci];
    v.y = rowY[ri];
  }
  cs.resizeWithoutConstraints(Math.max(1, x - gap + pad), Math.max(1, y - gap + pad));
  return { nodeId: cs.id, columns: { property: colProp, values: colValues }, rows: rowKeys, size: { width: cs.width, height: cs.height } };
}

async function findInstances(p: Params) {
  const node = await nodeById(p.nodeId);
  let comps: ComponentNode[];
  if (node.type === "COMPONENT_SET") comps = node.children.filter((c) => c.type === "COMPONENT") as ComponentNode[];
  else if (node.type === "COMPONENT") comps = [node];
  else if (node.type === "INSTANCE") {
    const m = await node.getMainComponentAsync();
    if (!m) throw new Error("Instance has no main component");
    comps = [m];
  } else throw new Error(`${p.nodeId} is a ${node.type}; pass a component, component set or instance`);
  const limit = p.limit ?? 500;
  const out: any[] = [];
  let total = 0;
  for (const c of comps) {
    const list = await c.getInstancesAsync();
    total += list.length;
    for (const i of list) {
      if (out.length >= limit) break;
      out.push({ id: i.id, name: i.name, variant: comps.length > 1 ? c.name : undefined, page: pageOf(i)?.name, parent: i.parent?.name });
    }
  }
  return { component: node.name, total, returned: out.length, instances: out };
}

// ------------------------------------------------------------------ team library

async function listLibraryVariables(p: Params) {
  if (!p.collectionKey) {
    const cols = await figma.teamLibrary.getAvailableLibraryVariableCollectionsAsync();
    return { collections: cols.map((c) => ({ key: c.key, name: c.name, libraryName: c.libraryName })) };
  }
  const vars = await figma.teamLibrary.getVariablesInLibraryCollectionAsync(String(p.collectionKey));
  const q = p.query ? String(p.query).toLowerCase() : "";
  return { variables: vars.filter((v) => !q || v.name.toLowerCase().includes(q)).map((v) => ({ key: v.key, name: v.name, resolvedType: v.resolvedType })) };
}

async function importLibraryVariable(p: Params) {
  const keys: string[] = Array.isArray(p.keys) ? p.keys : p.key ? [p.key] : [];
  if (!keys.length) throw new Error("Pass keys");
  const out = [];
  for (const k of keys) {
    const v = await figma.variables.importVariableByKeyAsync(k);
    out.push({ key: k, id: v.id, name: v.name, resolvedType: v.resolvedType, collectionId: v.variableCollectionId });
  }
  return { imported: out };
}

async function importLibraryStyle(p: Params) {
  const keys: string[] = Array.isArray(p.keys) ? p.keys : p.key ? [p.key] : [];
  if (!keys.length) throw new Error("Pass keys");
  const out = [];
  for (const k of keys) {
    const s = await figma.importStyleByKeyAsync(k);
    out.push({ key: k, id: s.id, name: s.name, type: s.type });
  }
  return { imported: out };
}

// ------------------------------------------------------------------ slides

function requireSlides() {
  if (figma.editorType !== "slides") throw new Error("This tool needs a Figma Slides file (run the plugin inside Slides).");
}

function slideGridInfo() {
  const grid = figma.getSlideGrid();
  return grid.map((row, r) => ({ row: r, slides: row.map((s, c) => ({ id: s.id, name: s.name, col: c, skipped: (s as any).isSkippedSlide })) }));
}

async function listSlides() {
  requireSlides();
  return {
    rows: slideGridInfo(),
    focusedSlide: figma.currentPage.focusedSlide ? { id: figma.currentPage.focusedSlide.id, name: figma.currentPage.focusedSlide.name } : null,
    view: figma.viewport.slidesView,
  };
}

async function createSlide(p: Params) {
  requireSlides();
  if (p.newRow) figma.createSlideRow(p.row);
  const slide = p.row !== undefined ? figma.createSlide(p.row, p.col) : figma.createSlide();
  if (p.name) slide.name = String(p.name);
  if (p.focus !== false) figma.currentPage.focusedSlide = slide;
  return { id: slide.id, name: slide.name, width: slide.width, height: slide.height, rows: slideGridInfo() };
}

async function reorderSlides(p: Params) {
  requireSlides();
  const grid: string[][] = p.grid;
  if (!Array.isArray(grid) || !grid.length) throw new Error("Pass grid: [[slideId, ...], ...] containing every slide");
  const nodes: SlideNode[][] = [];
  for (const row of grid) {
    const r: SlideNode[] = [];
    for (const id of row) {
      const n = await nodeById(id);
      if (n.type !== "SLIDE") throw new Error(`${id} is a ${n.type}, not a SLIDE`);
      r.push(n);
    }
    nodes.push(r);
  }
  figma.setSlideGrid(nodes);
  return { rows: slideGridInfo() };
}

async function setSlideTransition(p: Params, nodeIds?: string[]) {
  requireSlides();
  const tr: any = {
    style: p.style ?? "DISSOLVE",
    duration: p.duration ?? 0.4,
    curve: p.curve ?? "EASE_OUT",
    timing: p.delay !== undefined ? { type: "AFTER_DELAY", delay: p.delay } : { type: "ON_CLICK" },
  };
  const out = [];
  for (const id of ids(p, nodeIds)) {
    const n = await nodeById(id);
    if (n.type !== "SLIDE") throw new Error(`${id} is a ${n.type}, not a SLIDE`);
    n.setSlideTransition(tr);
    out.push(id);
  }
  return { slides: out, transition: tr };
}

async function focusSlide(p: Params) {
  requireSlides();
  if (p.nodeId) {
    const n = await nodeById(p.nodeId);
    if (n.type !== "SLIDE") throw new Error(`${p.nodeId} is a ${n.type}, not a SLIDE`);
    figma.currentPage.focusedSlide = n;
  }
  if (p.view) figma.viewport.slidesView = p.view;
  return { focusedSlide: figma.currentPage.focusedSlide?.id ?? null, view: figma.viewport.slidesView };
}

// ------------------------------------------------------------------ FigJam

function fillHex(n: any): string | undefined {
  const f = n.fills;
  if (Array.isArray(f) && f[0]?.type === "SOLID") return toHex(f[0].color);
  return undefined;
}

async function readBoard(p: Params, nodeIds?: string[]) {
  const roots = await scope(p, nodeIds);
  const limit = p.limit ?? 1500;
  const stickies: any[] = [], shapes: any[] = [], connectors: any[] = [], sections: any[] = [];
  const tables: any[] = [], codeBlocks: any[] = [], texts: any[] = [], frames: any[] = [], other: any[] = [];
  const nameOf = new Map<string, string>();
  walk(
    roots,
    (n) => {
      const a = n as any;
      switch (n.type) {
        case "STICKY":
          stickies.push({ id: n.id, text: a.text.characters, color: fillHex(a), author: a.authorName, wide: a.isWideWidth, ...plainBox(a) });
          nameOf.set(n.id, a.text.characters.slice(0, 60));
          return false;
        case "SHAPE_WITH_TEXT":
          shapes.push({ id: n.id, shape: a.shapeType, text: a.text.characters, color: fillHex(a), ...plainBox(a) });
          nameOf.set(n.id, a.text.characters.slice(0, 60) || a.shapeType);
          return false;
        case "CONNECTOR": {
          const end = (e: any) => (e?.endpointNodeId ? { nodeId: e.endpointNodeId } : e?.position ? { position: e.position } : null);
          connectors.push({ id: n.id, from: end(a.connectorStart), to: end(a.connectorEnd), label: a.text?.characters || undefined, lineType: a.connectorLineType });
          return false;
        }
        case "SECTION":
          sections.push({ id: n.id, name: n.name, children: a.children.length, ...plainBox(a) });
          nameOf.set(n.id, n.name);
          return;
        case "TABLE": {
          const rows: string[][] = [];
          for (let r = 0; r < Math.min(a.numRows, 50); r++) {
            const row: string[] = [];
            for (let c = 0; c < Math.min(a.numColumns, 20); c++) row.push(a.cellAt(r, c)?.text?.characters ?? "");
            rows.push(row);
          }
          tables.push({ id: n.id, rows: a.numRows, columns: a.numColumns, cells: rows });
          return false;
        }
        case "CODE_BLOCK":
          codeBlocks.push({ id: n.id, language: a.codeLanguage, code: String(a.code).slice(0, 2000) });
          return false;
        case "TEXT":
          texts.push({ id: n.id, text: a.characters.slice(0, 500), ...plainBox(a) });
          nameOf.set(n.id, a.characters.slice(0, 60));
          return false;
        case "FRAME":
        case "COMPONENT":
        case "INSTANCE":
          frames.push({ id: n.id, name: n.name, type: n.type, ...plainBox(a) });
          nameOf.set(n.id, n.name);
          return false;
        case "PAGE":
        case "DOCUMENT":
          return;
        default:
          if (n.parent && (n.parent.type === "PAGE" || n.parent.type === "SECTION")) other.push({ id: n.id, type: n.type, name: n.name });
          return false;
      }
    },
    limit
  );
  const edges = connectors
    .filter((c) => c.from?.nodeId && c.to?.nodeId)
    .map((c) => ({ from: c.from.nodeId, to: c.to.nodeId, fromLabel: nameOf.get(c.from.nodeId), toLabel: nameOf.get(c.to.nodeId), label: c.label }));
  return {
    editorType: figma.editorType,
    counts: { stickies: stickies.length, shapes: shapes.length, connectors: connectors.length, sections: sections.length, tables: tables.length, codeBlocks: codeBlocks.length, texts: texts.length, frames: frames.length },
    sections, stickies, shapes, connectors, edges, tables, codeBlocks, texts, frames, other: other.slice(0, 100),
  };
}

const SHAPE_ALIASES: Record<string, ShapeWithTextNode["shapeType"]> = {
  rect: "SQUARE", square: "SQUARE", rectangle: "SQUARE", box: "SQUARE",
  rounded: "ROUNDED_RECTANGLE", round: "ROUNDED_RECTANGLE", rounded_rectangle: "ROUNDED_RECTANGLE", stadium: "ROUNDED_RECTANGLE",
  circle: "ELLIPSE", ellipse: "ELLIPSE", oval: "ELLIPSE",
  diamond: "DIAMOND", decision: "DIAMOND", rhombus: "DIAMOND",
  triangle: "TRIANGLE_UP", triangle_down: "TRIANGLE_DOWN",
  parallelogram: "PARALLELOGRAM_RIGHT", io: "PARALLELOGRAM_RIGHT", parallelogram_left: "PARALLELOGRAM_LEFT",
  database: "ENG_DATABASE", db: "ENG_DATABASE", cylinder: "ENG_DATABASE",
  queue: "ENG_QUEUE", file: "ENG_FILE", folder: "ENG_FOLDER",
  star: "STAR", hexagon: "HEXAGON", pentagon: "PENTAGON", octagon: "OCTAGON", cross: "PLUS", plus: "PLUS",
  predefined: "PREDEFINED_PROCESS", subroutine: "PREDEFINED_PROCESS", manual_input: "MANUAL_INPUT", document: "DOCUMENT_SINGLE",
  documents: "DOCUMENT_MULTIPLE", chevron: "CHEVRON", arrow_left: "ARROW_LEFT", arrow_right: "ARROW_RIGHT",
  shield: "SHIELD", speech: "SPEECH_BUBBLE", speech_bubble: "SPEECH_BUBBLE", internal_storage: "INTERNAL_STORAGE",
};

function shapeTypeOf(s: any): ShapeWithTextNode["shapeType"] {
  if (!s) return "ROUNDED_RECTANGLE";
  const k = String(s).trim();
  return (SHAPE_ALIASES[k.toLowerCase()] ?? k.toUpperCase()) as ShapeWithTextNode["shapeType"];
}

async function createDiagram(p: Params) {
  if (figma.editorType !== "figjam") throw new Error("create_diagram draws FigJam shapes and connectors — run the plugin in a FigJam board.");
  const nodes: any[] = Array.isArray(p.nodes) ? p.nodes : [];
  const edges: any[] = Array.isArray(p.edges) ? p.edges : [];
  if (!nodes.length) throw new Error("Pass nodes: [{id, label, shape?, color?}]");
  const lr = p.direction === "LR" || p.direction === "RL";
  const W = p.nodeWidth ?? 200, H = p.nodeHeight ?? 100;
  const gapMain = p.gapMain ?? 120, gapCross = p.gapCross ?? 80;
  const idx = new Map(nodes.map((n, i) => [String(n.id), i]));
  for (const e of edges) {
    if (!idx.has(String(e.from)) || !idx.has(String(e.to))) throw new Error(`Edge ${e.from} -> ${e.to} uses an unknown node id`);
  }
  // Layered layout: longest path from sources (cycles are broken by visit order).
  const layer = new Array(nodes.length).fill(0);
  const indeg = new Array(nodes.length).fill(0);
  const out: number[][] = nodes.map(() => []);
  for (const e of edges) {
    const a = idx.get(String(e.from))!, b = idx.get(String(e.to))!;
    if (a === b) continue;
    out[a].push(b);
    indeg[b]++;
  }
  const queue: number[] = [];
  indeg.forEach((d, i) => d === 0 && queue.push(i));
  const seen = new Set<number>();
  const deg = [...indeg];
  while (seen.size < nodes.length) {
    if (!queue.length) {
      const next = nodes.findIndex((_, i) => !seen.has(i));
      queue.push(next);
    }
    const i = queue.shift()!;
    if (seen.has(i)) continue;
    seen.add(i);
    for (const j of out[i]) {
      if (seen.has(j)) continue;
      layer[j] = Math.max(layer[j], layer[i] + 1);
      if (--deg[j] <= 0) queue.push(j);
    }
  }
  const layers: number[][] = [];
  nodes.forEach((_, i) => (layers[layer[i]] ??= []).push(i));
  const widest = Math.max(...layers.map((l) => (l ? l.length : 0)));
  const ox = p.x ?? (await findFreeSpace({ margin: 200 })).x;
  const oy = p.y ?? 0;
  const created = new Map<number, ShapeWithTextNode>();
  const fontsLoaded = new Set<string>();
  const ensureFont = async (f: FontName | typeof figma.mixed) => {
    if (f === figma.mixed) return;
    const k = `${f.family}|${f.style}`;
    if (!fontsLoaded.has(k)) {
      await figma.loadFontAsync(f);
      fontsLoaded.add(k);
    }
  };
  for (let li = 0; li < layers.length; li++) {
    const l = layers[li] ?? [];
    const offset = ((widest - l.length) * ((lr ? H : W) + gapCross)) / 2;
    for (let k = 0; k < l.length; k++) {
      const i = l[k];
      const spec = nodes[i];
      const s = figma.createShapeWithText();
      s.shapeType = shapeTypeOf(spec.shape);
      s.resize(spec.width ?? W, spec.height ?? H);
      const main = li * ((lr ? W : H) + gapMain);
      const cross = offset + k * ((lr ? H : W) + gapCross);
      s.x = ox + (lr ? main : cross);
      s.y = oy + (lr ? cross : main);
      await ensureFont(s.text.fontName as FontName);
      s.text.characters = String(spec.label ?? spec.id);
      if (spec.color) s.fills = [solid(mustColor(spec.color, `node ${spec.id}`))];
      s.name = String(spec.label ?? spec.id);
      created.set(i, s);
    }
  }
  const conns: ConnectorNode[] = [];
  for (const e of edges) {
    const a = created.get(idx.get(String(e.from))!)!, b = created.get(idx.get(String(e.to))!)!;
    const c = figma.createConnector();
    c.connectorStart = { endpointNodeId: a.id, magnet: "AUTO" };
    c.connectorEnd = { endpointNodeId: b.id, magnet: "AUTO" };
    c.connectorLineType = (e.lineType ?? p.lineType ?? "ELBOWED") as ConnectorNode["connectorLineType"];
    c.connectorEndStrokeCap = e.arrow === false ? "NONE" : "ARROW_LINES";
    if (e.dashed) c.dashPattern = [8, 8];
    if (e.label) {
      await ensureFont(c.text.fontName as FontName);
      c.text.characters = String(e.label);
    }
    conns.push(c);
  }
  let sectionId: string | undefined;
  if (p.sectionName) {
    const all = [...created.values()];
    const minX = Math.min(...all.map((n) => n.x)) - 80, minY = Math.min(...all.map((n) => n.y)) - 120;
    const maxX = Math.max(...all.map((n) => n.x + n.width)) + 80, maxY = Math.max(...all.map((n) => n.y + n.height)) + 80;
    const sec = figma.createSection();
    sec.name = String(p.sectionName);
    sec.x = minX;
    sec.y = minY;
    sec.resizeWithoutConstraints(maxX - minX, maxY - minY);
    for (const n of all) {
      const ax = n.x, ay = n.y;
      sec.appendChild(n);
      n.x = ax - minX;
      n.y = ay - minY;
    }
    for (const c of conns) sec.appendChild(c);
    sectionId = sec.id;
  }
  const idMap: Record<string, string> = {};
  for (const [i, s] of created) idMap[String(nodes[i].id)] = s.id;
  figma.currentPage.selection = [...created.values()];
  figma.viewport.scrollAndZoomIntoView([...created.values()]);
  return { nodes: idMap, connectors: conns.map((c) => c.id), sectionId, layers: layers.length };
}

// ------------------------------------------------------------------ styles

function rgba(input: any, fallback: string, what: string): RGBA {
  const c = mustColor(input ?? fallback, what);
  return { r: c.r, g: c.g, b: c.b, a: c.a };
}

/** Builds any Figma effect: shadows, blurs (normal/progressive), NOISE, TEXTURE, GLASS. */
function toEffect(e: any): Effect {
  const type = String(e.type ?? "DROP_SHADOW").toUpperCase();
  const visible = e.visible !== false;
  if (type === "LAYER_BLUR" || type === "BACKGROUND_BLUR") {
    if (String(e.blurType ?? "").toUpperCase() === "PROGRESSIVE" || e.startRadius !== undefined) {
      return {
        type, blurType: "PROGRESSIVE", visible,
        radius: e.radius ?? 16,
        startRadius: e.startRadius ?? 0,
        startOffset: e.startOffset ?? { x: 0.5, y: 0 },
        endOffset: e.endOffset ?? { x: 0.5, y: 1 },
      } as Effect;
    }
    return { type, blurType: "NORMAL", radius: e.radius ?? 8, visible } as Effect;
  }
  if (type === "NOISE") {
    const noiseType = String(e.noiseType ?? "MONOTONE").toUpperCase();
    const base: any = {
      type, noiseType, visible,
      color: rgba(e.color, "#00000026", "noise color"),
      noiseSize: e.noiseSize ?? 0.5,
      density: e.density ?? 0.5,
    };
    if (noiseType === "DUOTONE") base.secondaryColor = rgba(e.secondaryColor, "#FFFFFF26", "noise secondaryColor");
    if (noiseType === "MULTITONE") base.opacity = e.opacity ?? 0.2;
    return base as Effect;
  }
  if (type === "TEXTURE") {
    return { type, visible, noiseSize: e.noiseSize ?? 2, radius: e.radius ?? 2, clipToShape: e.clipToShape !== false } as Effect;
  }
  if (type === "GLASS") {
    return {
      type, visible,
      lightIntensity: e.lightIntensity ?? 0.6,
      lightAngle: e.lightAngle ?? -45,
      refraction: e.refraction ?? 0.6,
      depth: e.depth ?? 16,
      dispersion: e.dispersion ?? 0.3,
      radius: e.radius ?? 4,
    } as Effect;
  }
  const c = mustColor(e.color ?? "#00000040", "effect color");
  return {
    type,
    color: { r: c.r, g: c.g, b: c.b, a: e.opacity !== undefined ? e.opacity : c.a },
    offset: { x: e.offset?.x ?? e.x ?? 0, y: e.offset?.y ?? e.y ?? 4 },
    radius: e.radius ?? e.blur ?? 8,
    spread: e.spread ?? 0,
    visible,
    blendMode: e.blendMode ?? "NORMAL",
  } as Effect;
}

const hexA = (hex: string, alpha: number) => {
  const c = mustColor(hex, "color");
  return { r: c.r, g: c.g, b: c.b, a: alpha };
};

/** Elevation shadow stacks (key light + ambient), levels 1-5. */
function elevation(level: number, color = "#0F172A"): any[] {
  const L = Math.max(1, Math.min(5, Math.round(level)));
  const y = [1, 2, 4, 8, 16][L - 1];
  const blur = [3, 6, 12, 24, 40][L - 1];
  return [
    { type: "DROP_SHADOW", color: hexA(color, 0.06 + L * 0.015), x: 0, y: Math.ceil(y / 2), blur: Math.ceil(blur / 3), spread: 0 },
    { type: "DROP_SHADOW", color: hexA(color, 0.08 + L * 0.02), x: 0, y, blur, spread: -Math.floor(L / 2) },
  ];
}

interface PresetResult {
  effects: any[];
  fills?: Paint[];
  strokes?: Paint[];
  strokeWeight?: number;
  note?: string;
}

export const EFFECT_PRESETS = [
  "glass", "glassmorphism", "frosted", "noise", "grain", "duotone-noise", "texture", "glow", "neon",
  "neumorphism", "pressed", "inner-glow", "elevation-1", "elevation-2", "elevation-3", "elevation-4",
  "elevation-5", "progressive-blur", "soft-shadow", "hard-shadow", "long-shadow",
] as const;

function presetEffects(name: string, o: Params): PresetResult {
  const accent = o.color ?? "#7C3AED";
  const k = o.intensity ?? 1;
  const m = String(name).toLowerCase().match(/^elevation-?(\d)$/);
  if (m) return { effects: elevation(Number(m[1]), o.color ?? "#0F172A") };
  switch (String(name).toLowerCase()) {
    case "glass":
      return { effects: [{ type: "GLASS", lightIntensity: 0.6 * k, lightAngle: o.angle ?? -45, refraction: 0.6, depth: 16 * k, dispersion: 0.3, radius: 4 }] };
    case "glassmorphism":
      return {
        effects: [{ type: "BACKGROUND_BLUR", radius: 24 * k }, { type: "DROP_SHADOW", color: hexA("#0F172A", 0.18), x: 0, y: 8, blur: 32 }],
        fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1 }, opacity: 0.14 }],
        strokes: [{ type: "SOLID", color: { r: 1, g: 1, b: 1 }, opacity: 0.35 }],
        strokeWeight: 1,
        note: "Glassmorphism needs something colorful behind the layer to show the blur.",
      };
    case "frosted":
      return { effects: [{ type: "BACKGROUND_BLUR", radius: 40 * k }], fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1 }, opacity: 0.55 }] };
    case "noise":
    case "grain":
      return { effects: [{ type: "NOISE", noiseType: "MONOTONE", color: hexA(o.color ?? "#000000", 0.18 * k), noiseSize: 0.5, density: 0.6 }] };
    case "duotone-noise":
      return { effects: [{ type: "NOISE", noiseType: "DUOTONE", color: hexA(accent, 0.35 * k), secondaryColor: hexA("#FFFFFF", 0.25 * k), noiseSize: 0.6, density: 0.5 }] };
    case "texture":
      return { effects: [{ type: "TEXTURE", noiseSize: 2 * k, radius: 2, clipToShape: true }] };
    case "glow":
      return { effects: [{ type: "DROP_SHADOW", color: hexA(accent, 0.55), x: 0, y: 0, blur: 24 * k, spread: 2 }] };
    case "neon":
      return {
        effects: [
          { type: "DROP_SHADOW", color: hexA(accent, 0.9), x: 0, y: 0, blur: 4 * k },
          { type: "DROP_SHADOW", color: hexA(accent, 0.6), x: 0, y: 0, blur: 16 * k },
          { type: "DROP_SHADOW", color: hexA(accent, 0.35), x: 0, y: 0, blur: 40 * k },
          { type: "INNER_SHADOW", color: hexA(accent, 0.5), x: 0, y: 0, blur: 8 * k },
        ],
        strokes: [{ type: "SOLID", color: { r: mustColor(accent, "color").r, g: mustColor(accent, "color").g, b: mustColor(accent, "color").b } }],
        strokeWeight: 1.5,
      };
    case "neumorphism":
      return {
        effects: [
          { type: "DROP_SHADOW", color: hexA("#FFFFFF", 0.8), x: -6 * k, y: -6 * k, blur: 14 * k },
          { type: "DROP_SHADOW", color: hexA("#0F172A", 0.16), x: 6 * k, y: 6 * k, blur: 14 * k },
        ],
        note: "Neumorphism works on a light background whose color matches the layer's fill.",
      };
    case "pressed":
      return {
        effects: [
          { type: "INNER_SHADOW", color: hexA("#0F172A", 0.16), x: 4 * k, y: 4 * k, blur: 10 * k },
          { type: "INNER_SHADOW", color: hexA("#FFFFFF", 0.8), x: -4 * k, y: -4 * k, blur: 10 * k },
        ],
      };
    case "inner-glow":
      return { effects: [{ type: "INNER_SHADOW", color: hexA(accent, 0.6), x: 0, y: 0, blur: 16 * k, spread: 0 }] };
    case "progressive-blur":
      return { effects: [{ type: "LAYER_BLUR", blurType: "PROGRESSIVE", radius: 16 * k, startRadius: 0, startOffset: { x: 0.5, y: 0 }, endOffset: { x: 0.5, y: 1 } }] };
    case "soft-shadow":
      return { effects: [{ type: "DROP_SHADOW", color: hexA(o.color ?? "#0F172A", 0.1), x: 0, y: 12 * k, blur: 40 * k, spread: -8 }] };
    case "hard-shadow":
      return { effects: [{ type: "DROP_SHADOW", color: hexA(o.color ?? "#111827", 1), x: 4 * k, y: 4 * k, blur: 0, spread: 0 }] };
    case "long-shadow":
      return {
        effects: Array.from({ length: 6 }, (_, i) => ({ type: "DROP_SHADOW", color: hexA(o.color ?? "#0F172A", 0.08), x: (i + 1) * 3 * k, y: (i + 1) * 3 * k, blur: 0 })),
      };
  }
  throw new Error(`Unknown preset "${name}". Presets: ${EFFECT_PRESETS.join(", ")}`);
}

async function applyEffects(p: Params, nodeIds?: string[]) {
  let built: PresetResult;
  if (p.preset) built = presetEffects(p.preset, p);
  else if (Array.isArray(p.effects) && p.effects.length) built = { effects: p.effects };
  else throw new Error(`Pass preset (${EFFECT_PRESETS.join(", ")}) or effects`);
  const effects = built.effects.map(toEffect);
  const out: any[] = [];
  for (const id of ids(p, nodeIds)) {
    const node = (await sceneById(id)) as any;
    if (!("effects" in node)) throw new Error(`${id} (${node.type}) has no effects`);
    node.effects = p.mode === "append" ? [...node.effects, ...effects] : effects;
    const extra: string[] = [];
    if (p.styleLayer !== false) {
      if (built.fills && "fills" in node) {
        node.fills = built.fills;
        extra.push("fills");
      }
      if (built.strokes && "strokes" in node) {
        node.strokes = built.strokes;
        if (built.strokeWeight && "strokeWeight" in node) node.strokeWeight = built.strokeWeight;
        extra.push("strokes");
      }
    }
    out.push({ nodeId: id, effects: node.effects.map((e: Effect) => e.type), alsoSet: extra });
  }
  return { preset: p.preset, results: out, note: built.note };
}

async function createElevationStyles(p: Params) {
  const prefix = String(p.prefix ?? "Elevation");
  const levels = Math.max(1, Math.min(5, p.levels ?? 5));
  const out = [];
  for (let l = 1; l <= levels; l++) {
    const s = figma.createEffectStyle();
    s.name = `${prefix}/${l}`;
    s.effects = elevation(l, p.color ?? "#0F172A").map(toEffect);
    s.description = `Elevation level ${l} (key + ambient shadow)`;
    out.push({ id: s.id, key: s.key, name: s.name });
  }
  return { styles: out };
}

async function createEffectStyle(p: Params) {
  const effects: any[] = p.preset ? presetEffects(p.preset, p).effects : Array.isArray(p.effects) ? p.effects : [];
  if (!effects.length) throw new Error("Pass effects or preset");
  const s = figma.createEffectStyle();
  s.name = String(p.name ?? "Effect");
  s.effects = effects.map(toEffect);
  if (p.description) s.description = String(p.description);
  return { id: s.id, key: s.key, name: s.name, effects: s.effects.length };
}

function toGrid(g: any): LayoutGrid {
  const pattern = String(g.pattern ?? "COLUMNS").toUpperCase();
  const c = mustColor(g.color ?? "#FF00001A", "grid color");
  const color = { r: c.r, g: c.g, b: c.b, a: c.a };
  if (pattern === "GRID") return { pattern: "GRID", sectionSize: g.sectionSize ?? 8, visible: g.visible !== false, color };
  const alignment = String(g.alignment ?? "STRETCH").toUpperCase();
  const base: any = { pattern, alignment, gutterSize: g.gutterSize ?? 20, count: g.count ?? 12, visible: g.visible !== false, color };
  if (alignment !== "STRETCH") base.sectionSize = g.sectionSize ?? 80;
  if (alignment !== "CENTER") base.offset = g.offset ?? 0;
  return base as LayoutGrid;
}

async function createGridStyle(p: Params) {
  const grids: any[] = Array.isArray(p.layoutGrids) ? p.layoutGrids : [];
  if (!grids.length) throw new Error("Pass layoutGrids");
  const s = figma.createGridStyle();
  s.name = String(p.name ?? "Grid");
  s.layoutGrids = grids.map(toGrid);
  if (p.description) s.description = String(p.description);
  return { id: s.id, key: s.key, name: s.name, grids: s.layoutGrids.length };
}

// ------------------------------------------------------------------ colors

async function getColorsUsed(p: Params, nodeIds?: string[]) {
  const roots = await scope(p, nodeIds);
  const map = new Map<string, any>();
  const varNames = new Map<string, string>();
  const styleNames = new Map<string, string>();
  const varName = async (id: string) => {
    if (!varNames.has(id)) varNames.set(id, (await figma.variables.getVariableByIdAsync(id))?.name ?? id);
    return varNames.get(id)!;
  };
  const styleName = async (id: string) => {
    if (!styleNames.has(id)) styleNames.set(id, (await figma.getStyleByIdAsync(id))?.name ?? id);
    return styleNames.get(id)!;
  };
  const nodes: SceneNode[] = [];
  walk(roots, (n) => {
    if ((n as SceneNode).visible === false) return false;
    if (n.type !== "PAGE" && n.type !== "DOCUMENT") nodes.push(n as SceneNode);
  });
  let gradients = 0;
  const add = async (paint: Paint, usage: string, node: SceneNode, styleId?: string) => {
    if (paint.visible === false) return;
    if (paint.type !== "SOLID") {
      if (paint.type.startsWith("GRADIENT")) gradients++;
      return;
    }
    const hex = toHex(paint.color);
    const op = Math.round((paint.opacity ?? 1) * 100);
    const key = `${hex}|${op}`;
    const e = map.get(key) ?? { hex, opacity: op / 100, count: 0, usage: {} as Record<string, number>, variables: new Set<string>(), styles: new Set<string>(), sampleNodeIds: [] as string[] };
    e.count++;
    e.usage[usage] = (e.usage[usage] ?? 0) + 1;
    const vid = (paint as any).boundVariables?.color?.id;
    if (vid) e.variables.add(await varName(vid));
    if (styleId && typeof styleId === "string") e.styles.add(await styleName(styleId));
    if (e.sampleNodeIds.length < 5) e.sampleNodeIds.push(node.id);
    map.set(key, e);
  };
  for (const n of nodes) {
    const a = n as any;
    if (n.type === "TEXT" && a.fills === figma.mixed) {
      for (const seg of (n as TextNode).getStyledTextSegments(["fills", "fillStyleId"])) {
        for (const f of seg.fills) await add(f, "text", n, seg.fillStyleId);
      }
    } else if (Array.isArray(a.fills)) {
      for (const f of a.fills) await add(f, n.type === "TEXT" ? "text" : "fill", n, a.fillStyleId);
    }
    if (p.includeStrokes !== false && Array.isArray(a.strokes)) {
      for (const f of a.strokes) await add(f, "stroke", n, a.strokeStyleId);
    }
  }
  const colors = [...map.values()]
    .map((e) => ({ ...e, variables: [...e.variables], styles: [...e.styles], tokenized: e.variables.size > 0 || e.styles.size > 0 }))
    .sort((a, b) => b.count - a.count)
    .slice(0, p.limit ?? 200);
  return { nodesScanned: nodes.length, uniqueColors: map.size, gradients, colors };
}

function colorDistance(a: RGB, b: RGB): number {
  return Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)) * 255;
}

async function replaceColor(p: Params, nodeIds?: string[]) {
  const from = mustColor(p.from, "from");
  const to = p.to !== undefined ? mustColor(p.to, "to") : null;
  let variable: Variable | null = null;
  if (p.toVariable) {
    const vars = await figma.variables.getLocalVariablesAsync("COLOR");
    variable = vars.find((v) => v.id === p.toVariable || v.name === p.toVariable) ?? null;
    if (!variable) {
      try {
        variable = await figma.variables.getVariableByIdAsync(String(p.toVariable));
      } catch {
        variable = null;
      }
    }
    if (!variable) throw new Error(`Color variable not found: ${p.toVariable}`);
  }
  if (!to && !variable) throw new Error("Pass to (hex) or toVariable");
  const tol = p.tolerance ?? 0;
  const target = p.target ?? "both";
  const keepAlpha = !(typeof p.to === "string" && p.to.replace("#", "").length === 8);
  const matches = (paint: Paint) =>
    paint.type === "SOLID" && colorDistance(paint.color, from) <= tol + 0.5 && (from.a === 1 || Math.abs((paint.opacity ?? 1) - from.a) < 0.02);
  const swap = (paint: SolidPaint): SolidPaint => {
    let next: SolidPaint = { ...paint };
    if (to) {
      next = { type: "SOLID", color: { r: to.r, g: to.g, b: to.b }, opacity: keepAlpha ? paint.opacity ?? 1 : to.a, visible: paint.visible, blendMode: paint.blendMode };
    }
    if (variable) next = figma.variables.setBoundVariableForPaint(next, "color", variable);
    return next;
  };
  const roots = await scope(p, nodeIds);
  const changed: any[] = [];
  const nodes: SceneNode[] = [];
  walk(roots, (n) => {
    if (n.type !== "PAGE" && n.type !== "DOCUMENT") nodes.push(n as SceneNode);
  });
  for (const n of nodes) {
    const a = n as any;
    const fields: string[] = [];
    for (const field of target === "both" ? ["fills", "strokes"] : [target]) {
      const val = a[field];
      if (field === "fills" && n.type === "TEXT" && val === figma.mixed) {
        const segs = (n as TextNode).getStyledTextSegments(["fills"]);
        const hits = segs.filter((s) => s.fills.some(matches));
        if (!hits.length) continue;
        fields.push("fills(text ranges)");
        if (!p.dryRun) for (const s of hits) (n as TextNode).setRangeFills(s.start, s.end, s.fills.map((f) => (matches(f) ? swap(f as SolidPaint) : f)));
        continue;
      }
      if (!Array.isArray(val) || !val.some(matches)) continue;
      fields.push(field);
      if (!p.dryRun) a[field] = val.map((f: Paint) => (matches(f) ? swap(f as SolidPaint) : f));
    }
    if (fields.length) changed.push({ nodeId: n.id, name: n.name, fields });
  }
  return { dryRun: !!p.dryRun, from: toHex(from), to: to ? toHex(to) : undefined, toVariable: variable?.name, changed: changed.length, nodes: changed.slice(0, 300) };
}

// ------------------------------------------------------------------ rename

async function renameNodes(p: Params, nodeIds?: string[]) {
  let targets: SceneNode[] = [];
  const explicit = Array.isArray(p.nodeIds) ? p.nodeIds : [];
  if (explicit.length) {
    for (const id of explicit) targets.push(await sceneById(id));
  } else {
    const roots = await scope({ nodeId: p.scopeId }, nodeIds);
    const nameRe = p.match ? new RegExp(p.match, "i") : null;
    const types: string[] | null = Array.isArray(p.types) ? p.types.map((t: string) => t.toUpperCase()) : null;
    walk(roots, (n) => {
      if (n.type === "PAGE" || n.type === "DOCUMENT") return;
      if (roots.includes(n) && p.includeScope !== true) return;
      if (types && !types.includes(n.type)) return;
      if (nameRe && !nameRe.test(n.name)) return;
      targets.push(n as SceneNode);
      if (p.recursive === false) return false;
    });
  }
  targets = targets.slice(0, p.limit ?? 1000);
  let n = p.startAt ?? 1;
  const out: any[] = [];
  for (const t of targets) {
    let next: string;
    if (p.find !== undefined) {
      const re = p.regex ? new RegExp(String(p.find), "g") : new RegExp(escapeRe(String(p.find)), "g");
      next = t.name.replace(re, String(p.replace ?? ""));
    } else if (p.pattern) {
      const text = t.type === "TEXT" ? (t as TextNode).characters.slice(0, 40) : "";
      next = String(p.pattern)
        .replace(/\{n\}/g, String(n))
        .replace(/\{n:(\d+)\}/g, (_, w) => String(n).padStart(Number(w), "0"))
        .replace(/\{name\}/g, t.name)
        .replace(/\{type\}/g, t.type.toLowerCase())
        .replace(/\{w\}/g, String(Math.round(t.width)))
        .replace(/\{h\}/g, String(Math.round(t.height)))
        .replace(/\{text\}/g, text)
        .replace(/\{parent\}/g, t.parent?.name ?? "");
    } else {
      throw new Error("Pass pattern (e.g. 'Card {n}') or find/replace");
    }
    n++;
    if (next !== t.name) {
      out.push({ nodeId: t.id, from: t.name, to: next });
      if (!p.dryRun) t.name = next;
    }
  }
  return { dryRun: !!p.dryRun, renamed: out.length, changes: out };
}

// ------------------------------------------------------------------ CSS & code

async function getCss(p: Params, nodeIds?: string[]) {
  const roots = ids(p, nodeIds);
  if (!roots.length && figma.currentPage.selection.length) roots.push(...figma.currentPage.selection.map((n) => n.id));
  if (!roots.length) throw new Error("Pass nodeId or select a layer");
  const depth = p.depth ?? 0;
  const out: any[] = [];
  const visit = async (n: SceneNode, d: number) => {
    if (out.length >= (p.limit ?? 150)) return;
    out.push({ id: n.id, name: n.name, type: n.type, css: await n.getCSSAsync() });
    if (d < depth && "children" in n) for (const c of (n as ChildrenMixin).children) await visit(c, d + 1);
  };
  for (const id of roots) await visit(await sceneById(id), 0);
  return { nodes: out };
}

async function codeTree(p: Params) {
  const root = await sceneById(p.nodeId);
  const maxDepth = p.maxDepth ?? 14;
  const maxNodes = p.maxNodes ?? 800;
  let count = 0;
  const truncated: string[] = [];
  const visit = async (n: SceneNode, d: number, parentLayout: string | null): Promise<any> => {
    if (n.visible === false && !p.includeHidden) return null;
    if (++count > maxNodes) {
      truncated.push(n.id);
      return null;
    }
    const a = n as any;
    const node: any = {
      id: n.id,
      name: n.name,
      type: n.type,
      x: Math.round(n.x),
      y: Math.round(n.y),
      width: Math.round(n.width),
      height: Math.round(n.height),
      parentLayout,
      layoutPositioning: a.layoutPositioning,
      css: await n.getCSSAsync(),
    };
    if (n.type === "TEXT") {
      node.text = (n as TextNode).characters;
      if ((n as TextNode).hyperlink && (n as TextNode).hyperlink !== figma.mixed) node.href = ((n as TextNode).hyperlink as any).value;
    }
    if (hasImageFill(n)) {
      const img = (a.fills as Paint[]).find((f) => f.type === "IMAGE") as ImagePaint;
      node.imageHash = img.imageHash;
    }
    if (n.type === "INSTANCE") {
      const m = await (n as InstanceNode).getMainComponentAsync();
      if (m) node.component = m.parent?.type === "COMPONENT_SET" ? m.parent.name : m.name;
    }
    const vectorish = n.type !== "TEXT" && (VECTOR_TYPES.has(n.type) || (iconLike(n) && "children" in n));
    if (vectorish && p.inlineSvg !== false) {
      try {
        node.svg = (await n.exportAsync({ format: "SVG_STRING", svgIdAttribute: false } as any)) as unknown as string;
        return node;
      } catch {
        // fall through to children
      }
    }
    if ("children" in n && d < maxDepth) {
      const layout = a.layoutMode && a.layoutMode !== "NONE" ? a.layoutMode : "NONE";
      node.layoutMode = layout;
      node.children = [];
      for (const c of (n as ChildrenMixin).children) {
        const child = await visit(c, d + 1, layout);
        if (child) node.children.push(child);
      }
    } else if ("children" in n) {
      truncated.push(n.id);
    }
    return node;
  };
  const tree = await visit(root, 0, null);
  return { tree, nodes: count, truncated: truncated.slice(0, 50) };
}

// ------------------------------------------------------------------ checkpoints

const CHECKPOINT_PAGE_KEY = "checkpointPage";

async function checkpointPage(create: boolean): Promise<PageNode | null> {
  for (const page of figma.root.children) {
    if (page.getPluginData(CHECKPOINT_PAGE_KEY) === "1") return page;
  }
  if (!create) return null;
  const page = figma.createPage();
  page.name = "MCP checkpoints";
  page.setPluginData(CHECKPOINT_PAGE_KEY, "1");
  return page;
}

async function checkpoint(p: Params) {
  if (figma.editorType !== "figma") throw new Error("Checkpoints work in the Figma design editor.");
  const action = p.action ?? "create";
  if (action === "create") {
    const node = await sceneById(p.nodeId);
    const parent = node.parent as BaseNode & ChildrenMixin;
    const page = (await checkpointPage(true)) as PageNode;
    await page.loadAsync();
    const meta = {
      sourceId: node.id,
      sourceName: node.name,
      parentId: parent.id,
      pageId: pageOf(node)?.id,
      index: parent.children.indexOf(node),
      x: node.x,
      y: node.y,
      label: p.label ? String(p.label) : undefined,
      time: new Date().toISOString(),
    };
    const copy = node.clone();
    page.appendChild(copy);
    const bottom = page.children.filter((c) => c !== copy).reduce((m, c) => Math.max(m, c.y + c.height), 0);
    copy.x = 0;
    copy.y = bottom ? bottom + 200 : 0;
    copy.name = `⟲ ${meta.label ?? node.name} · ${meta.time.slice(0, 16).replace("T", " ")}`;
    copy.setPluginData("checkpoint", JSON.stringify(meta));
    return { checkpointId: copy.id, ...meta };
  }
  const page = await checkpointPage(false);
  if (action === "list") {
    if (!page) return { checkpoints: [] };
    await page.loadAsync();
    const list = page.children
      .map((c) => ({ id: c.id, name: c.name, meta: c.getPluginData("checkpoint") }))
      .filter((c) => c.meta)
      .map((c) => ({ checkpointId: c.id, name: c.name, ...JSON.parse(c.meta) }));
    return { pageId: page.id, checkpoints: list };
  }
  const cp = await sceneById(p.checkpointId);
  const raw = cp.getPluginData("checkpoint");
  if (!raw) throw new Error(`${p.checkpointId} is not a checkpoint`);
  const meta = JSON.parse(raw);
  if (action === "delete") {
    cp.remove();
    return { deleted: p.checkpointId };
  }
  if (action !== "restore") throw new Error("action must be create, list, restore or delete");
  const original = (await figma.getNodeByIdAsync(meta.sourceId)) as SceneNode | null;
  const parent = ((original?.parent ?? (await figma.getNodeByIdAsync(meta.parentId))) as (BaseNode & ChildrenMixin) | null);
  if (!parent) throw new Error("The original parent no longer exists; move the checkpoint copy manually.");
  const index = original ? (parent.children as readonly SceneNode[]).indexOf(original) : Math.min(meta.index ?? parent.children.length, parent.children.length);
  if (original && !p.replaceCurrent) throw new Error("The original layer still exists. Pass replaceCurrent: true to replace it with the checkpoint.");
  const copy = cp.clone();
  parent.insertChild(Math.max(0, index), copy);
  copy.x = meta.x;
  copy.y = meta.y;
  copy.name = meta.sourceName;
  copy.setPluginData("checkpoint", "");
  if (original) original.remove();
  return { restoredId: copy.id, replaced: original ? meta.sourceId : null, parentId: parent.id };
}

// ------------------------------------------------------------------ dispatch

const HANDLERS: Record<string, (p: Params, nodeIds?: string[]) => Promise<unknown>> = {
  x_get_annotations: getAnnotations,
  x_set_annotations: setAnnotations,
  x_add_component_property: addComponentProperty,
  x_edit_component_property: editComponentProperty,
  x_delete_component_property: deleteComponentProperty,
  x_bind_component_property: bindComponentProperty,
  x_get_instance_overrides: getInstanceOverrides,
  x_set_instance_properties: setInstanceProperties,
  x_copy_instance_overrides: copyInstanceOverrides,
  x_reset_instance_overrides: resetInstanceOverrides,
  x_outline_stroke: outlineStroke,
  x_set_mask: setMask,
  x_set_image_fill: setImageFill,
  x_collect_assets: collectAssets,
  x_scan_text_nodes: scanTextNodes,
  x_set_text_contents: setTextContents,
  x_find_replace_text: findReplaceText,
  x_style_text_range: styleTextRange,
  x_get_plugin_data: getPluginDataTool,
  x_set_plugin_data: setPluginDataTool,
  x_find_free_space: findFreeSpace,
  x_get_viewport: getViewport,
  x_notify: notify,
  x_get_document_changes: getDocumentChanges,
  x_arrange_component_set: arrangeComponentSet,
  x_find_instances: findInstances,
  x_list_library_variables: listLibraryVariables,
  x_import_library_variable: importLibraryVariable,
  x_import_library_style: importLibraryStyle,
  x_list_slides: listSlides,
  x_create_slide: createSlide,
  x_reorder_slides: reorderSlides,
  x_set_slide_transition: setSlideTransition,
  x_focus_slide: focusSlide,
  x_read_board: readBoard,
  x_create_diagram: createDiagram,
  x_create_effect_style: createEffectStyle,
  x_apply_effects: applyEffects,
  x_create_elevation_styles: createElevationStyles,
  x_create_grid_style: createGridStyle,
  x_get_colors_used: getColorsUsed,
  x_replace_color: replaceColor,
  x_rename_nodes: renameNodes,
  x_get_css: getCss,
  x_code_tree: codeTree,
  x_checkpoint: checkpoint,
};
