/**
 * Converts Figma variables (as returned by the plugin's get_local_variables
 * request) into code: CSS, SCSS, Tailwind v3/v4, DTCG JSON, flat JSON,
 * TypeScript, Swift and Dart.
 */

export type Rgba = { r: number; g: number; b: number; a?: number };
export type VarValue = Rgba | number | string | boolean | { alias: string; aliasId: string };

export interface FigmaVariable {
  id: string;
  name: string;
  type: "COLOR" | "FLOAT" | "STRING" | "BOOLEAN";
  description?: string;
  scopes?: string[];
  valuesByMode: Record<string, VarValue>;
}

export interface FigmaCollection {
  id: string;
  name: string;
  defaultModeId: string;
  modes: Array<{ modeId: string; name: string }>;
  variables: FigmaVariable[];
}

export interface LocalVariablesPayload {
  collections: FigmaCollection[];
}

export const TOKEN_FORMATS = [
  "css",
  "scss",
  "tailwind",
  "tailwind4",
  "dtcg",
  "json",
  "ts",
  "swift",
  "dart",
] as const;
export type TokenFormat = (typeof TOKEN_FORMATS)[number];

const UNITLESS = /opacity|weight|z-?index|ratio|scale|duration|line-?height-?ratio|elevation/i;
const UNITLESS_SCOPES = new Set(["OPACITY", "FONT_WEIGHT"]);

function isAlias(v: VarValue): v is { alias: string; aliasId: string } {
  return typeof v === "object" && v !== null && "aliasId" in v;
}

function isColor(v: VarValue): v is Rgba {
  return typeof v === "object" && v !== null && "r" in v;
}

const hex2 = (n: number) =>
  Math.round(Math.max(0, Math.min(1, n)) * 255)
    .toString(16)
    .padStart(2, "0");

export function colorToHex(c: Rgba): string {
  const a = c.a ?? 1;
  return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${a < 1 ? hex2(a) : ""}`.toUpperCase();
}

function colorToCss(c: Rgba): string {
  const a = c.a ?? 1;
  if (a >= 1) return colorToHex(c);
  return `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${+a.toFixed(3)})`;
}

function needsUnit(v: FigmaVariable): boolean {
  if (v.type !== "FLOAT") return false;
  if (UNITLESS.test(v.name)) return false;
  if (v.scopes?.some((s) => UNITLESS_SCOPES.has(s))) return false;
  return true;
}

const segments = (name: string) =>
  name
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);

const kebab = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();

const camel = (s: string) => {
  const k = kebab(s);
  const c = k.replace(/-([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
  return /^[0-9]/.test(c) ? `_${c}` : c;
};

const cssVarName = (name: string) => `--${segments(name).map(kebab).join("-")}`;

class Resolver {
  private byId = new Map<string, { v: FigmaVariable; c: FigmaCollection }>();
  constructor(private payload: LocalVariablesPayload) {
    for (const c of payload.collections) for (const v of c.variables) this.byId.set(v.id, { v, c });
  }

  modeIdFor(c: FigmaCollection, modeName?: string): string {
    if (!modeName) return c.defaultModeId;
    return c.modes.find((m) => m.name.toLowerCase() === modeName.toLowerCase())?.modeId ?? c.defaultModeId;
  }

  /** Follows alias chains to a literal value. */
  resolve(v: FigmaVariable, modeId: string, depth = 0): Exclude<VarValue, { aliasId: string }> | undefined {
    const raw = v.valuesByMode[modeId] ?? Object.values(v.valuesByMode)[0];
    if (raw === undefined) return undefined;
    if (!isAlias(raw)) return raw;
    if (depth > 20) return undefined;
    const target = this.byId.get(raw.aliasId);
    if (!target) return undefined;
    const c = target.c;
    // Keep the same mode name when the target collection has it.
    const modeName = this.modeNameOf(v, modeId);
    const targetMode = modeName ? this.modeIdFor(c, modeName) : c.defaultModeId;
    return this.resolve(target.v, targetMode, depth + 1);
  }

  aliasTarget(v: FigmaVariable, modeId: string): FigmaVariable | undefined {
    const raw = v.valuesByMode[modeId];
    if (raw && isAlias(raw)) return this.byId.get(raw.aliasId)?.v;
    return undefined;
  }

  private modeNameOf(v: FigmaVariable, modeId: string): string | undefined {
    const c = this.byId.get(v.id)?.c;
    return c?.modes.find((m) => m.modeId === modeId)?.name;
  }
}

function literal(v: FigmaVariable, value: VarValue | undefined, style: "css" | "code"): string {
  if (value === undefined) return style === "css" ? "initial" : "undefined";
  if (isColor(value)) return colorToCss(value);
  if (typeof value === "number") {
    const n = +value.toFixed(4);
    return style === "css" && needsUnit(v) ? `${n}px` : String(n);
  }
  if (typeof value === "boolean") return String(value);
  return style === "css" ? JSON.stringify(value) : JSON.stringify(value);
}

function setPath(obj: Record<string, unknown>, path: string[], value: unknown) {
  let cur = obj;
  path.forEach((p, i) => {
    if (i === path.length - 1) {
      cur[p] = value;
    } else {
      if (typeof cur[p] !== "object" || cur[p] === null) cur[p] = {};
      cur = cur[p] as Record<string, unknown>;
    }
  });
}

function tailwindGroup(v: FigmaVariable): string | undefined {
  const n = v.name.toLowerCase();
  if (v.type === "COLOR") return "colors";
  if (v.type !== "FLOAT") return undefined;
  if (/radius|rounded|corner/.test(n)) return "borderRadius";
  if (/font-?size|text-?size|^text\//.test(n)) return "fontSize";
  if (/weight/.test(n)) return "fontWeight";
  if (/line-?height|leading/.test(n)) return "lineHeight";
  if (/opacity/.test(n)) return "opacity";
  if (/shadow|blur/.test(n)) return "blur";
  if (/space|spacing|gap|padding|margin|size|inset/.test(n)) return "spacing";
  return "spacing";
}

const TW4_NAMESPACE: Record<string, string> = {
  colors: "color",
  spacing: "spacing",
  borderRadius: "radius",
  fontSize: "text",
  fontWeight: "font-weight",
  lineHeight: "leading",
  opacity: "opacity",
  blur: "blur",
};

/** Strips a leading group segment like "color/" so Tailwind names read naturally. */
function tailwindKey(v: FigmaVariable, group: string): string[] {
  const segs = segments(v.name).map(kebab);
  const drop = /^(color|colors|spacing|space|radius|radii|font-size|font|text|size|sizes|opacity)$/;
  const rest = segs.length > 1 && drop.test(segs[0]) ? segs.slice(1) : segs;
  return group === "colors" ? rest : [rest.join("-")];
}

export function formatTokens(
  payload: LocalVariablesPayload,
  format: TokenFormat,
  opts: { collection?: string; mode?: string } = {}
): string {
  const collections = payload.collections.filter(
    (c) => !opts.collection || c.name.toLowerCase() === opts.collection.toLowerCase()
  );
  if (!collections.length) {
    throw new Error(
      opts.collection
        ? `No variable collection named "${opts.collection}". Available: ${payload.collections.map((c) => c.name).join(", ") || "(none)"}`
        : "This file has no local variables."
    );
  }
  const r = new Resolver(payload);
  const header = `Generated by figma-mcp-unified from Figma variables`;

  switch (format) {
    case "css": {
      const blocks = new Map<string, string[]>();
      for (const c of collections) {
        const modes = opts.mode ? [{ modeId: r.modeIdFor(c, opts.mode), name: opts.mode }] : c.modes;
        for (const m of modes) {
          const selector =
            opts.mode || m.modeId === c.defaultModeId ? ":root" : `[data-theme="${kebab(m.name)}"]`;
          const lines = blocks.get(selector) ?? [];
          for (const v of c.variables) {
            const alias = r.aliasTarget(v, m.modeId);
            const value = alias ? `var(${cssVarName(alias.name)})` : literal(v, r.resolve(v, m.modeId), "css");
            lines.push(`  ${cssVarName(v.name)}: ${value};`);
          }
          blocks.set(selector, lines);
        }
      }
      return `/* ${header} */\n` + [...blocks].map(([s, l]) => `${s} {\n${l.join("\n")}\n}`).join("\n\n") + "\n";
    }
    case "scss": {
      const lines = [`// ${header}`];
      for (const c of collections) {
        const modeId = r.modeIdFor(c, opts.mode);
        lines.push(`\n// ${c.name}`);
        for (const v of c.variables) {
          const alias = r.aliasTarget(v, modeId);
          const name = `$${segments(v.name).map(kebab).join("-")}`;
          const value = alias ? `$${segments(alias.name).map(kebab).join("-")}` : literal(v, r.resolve(v, modeId), "css");
          lines.push(`${name}: ${value};`);
        }
      }
      return lines.join("\n") + "\n";
    }
    case "tailwind": {
      const extend: Record<string, Record<string, unknown>> = {};
      for (const c of collections) {
        const modeId = r.modeIdFor(c, opts.mode);
        for (const v of c.variables) {
          const group = tailwindGroup(v);
          if (!group) continue;
          extend[group] ??= {};
          setPath(extend[group], tailwindKey(v, group), literal(v, r.resolve(v, modeId), "css").replace(/^"|"$/g, ""));
        }
      }
      return `// ${header}\n/** @type {import('tailwindcss').Config} */\nmodule.exports = {\n  theme: {\n    extend: ${JSON.stringify(extend, null, 2).replace(/\n/g, "\n    ")},\n  },\n};\n`;
    }
    case "tailwind4": {
      const lines: string[] = [];
      for (const c of collections) {
        const modeId = r.modeIdFor(c, opts.mode);
        for (const v of c.variables) {
          const group = tailwindGroup(v);
          if (!group) continue;
          const ns = TW4_NAMESPACE[group] ?? "spacing";
          lines.push(`  --${ns}-${tailwindKey(v, group).join("-")}: ${literal(v, r.resolve(v, modeId), "css")};`);
        }
      }
      return `/* ${header} */\n@theme {\n${lines.join("\n")}\n}\n`;
    }
    case "dtcg": {
      const out: Record<string, unknown> = {};
      for (const c of collections) {
        const modeId = r.modeIdFor(c, opts.mode);
        for (const v of c.variables) {
          const alias = r.aliasTarget(v, modeId);
          const resolved = r.resolve(v, modeId);
          const $type =
            v.type === "COLOR" ? "color" : v.type === "FLOAT" ? (needsUnit(v) ? "dimension" : "number") : v.type === "BOOLEAN" ? "boolean" : "string";
          const $value = alias
            ? `{${segments(alias.name).join(".")}}`
            : resolved === undefined
              ? null
              : isColor(resolved)
                ? colorToHex(resolved)
                : $type === "dimension"
                  ? `${resolved}px`
                  : resolved;
          const token: Record<string, unknown> = { $type, $value };
          if (v.description) token.$description = v.description;
          if (c.modes.length > 1 && !opts.mode) {
            const modes: Record<string, unknown> = {};
            for (const m of c.modes) {
              const val = r.resolve(v, m.modeId);
              modes[m.name] = val !== undefined && isColor(val) ? colorToHex(val) : val;
            }
            token.$extensions = { "com.figma.modes": modes };
          }
          setPath(out, segments(v.name), token);
        }
      }
      return JSON.stringify(out, null, 2) + "\n";
    }
    case "json": {
      const out: Record<string, unknown> = {};
      for (const c of collections) {
        for (const v of c.variables) {
          const byMode: Record<string, unknown> = {};
          for (const m of c.modes) {
            if (opts.mode && m.name.toLowerCase() !== opts.mode.toLowerCase()) continue;
            const val = r.resolve(v, m.modeId);
            byMode[m.name] = val !== undefined && isColor(val) ? colorToCss(val) : val;
          }
          out[v.name] = Object.keys(byMode).length === 1 ? Object.values(byMode)[0] : byMode;
        }
      }
      return JSON.stringify(out, null, 2) + "\n";
    }
    case "ts": {
      const out: Record<string, unknown> = {};
      for (const c of collections) {
        const modeId = r.modeIdFor(c, opts.mode);
        for (const v of c.variables) {
          const val = r.resolve(v, modeId);
          setPath(out, segments(v.name).map(camel), val !== undefined && isColor(val) ? colorToCss(val) : val);
        }
      }
      return `// ${header}\nexport const tokens = ${JSON.stringify(out, null, 2)} as const;\n\nexport type Tokens = typeof tokens;\n`;
    }
    case "swift": {
      const lines = [`// ${header}`, "import SwiftUI", "", "public enum Tokens {"];
      for (const c of collections) {
        const modeId = r.modeIdFor(c, opts.mode);
        lines.push(`    // ${c.name}`);
        for (const v of c.variables) {
          const val = r.resolve(v, modeId);
          const id = camel(segments(v.name).join("-"));
          if (val !== undefined && isColor(val)) {
            lines.push(
              `    public static let ${id} = Color(red: ${+val.r.toFixed(4)}, green: ${+val.g.toFixed(4)}, blue: ${+val.b.toFixed(4)}, opacity: ${+(val.a ?? 1).toFixed(4)})`
            );
          } else if (typeof val === "number") {
            lines.push(`    public static let ${id}: CGFloat = ${+val.toFixed(4)}`);
          } else if (typeof val === "boolean") {
            lines.push(`    public static let ${id} = ${val}`);
          } else if (typeof val === "string") {
            lines.push(`    public static let ${id} = ${JSON.stringify(val)}`);
          }
        }
      }
      lines.push("}");
      return lines.join("\n") + "\n";
    }
    case "dart": {
      const lines = [`// ${header}`, "import 'package:flutter/material.dart';", "", "class Tokens {", "  Tokens._();"];
      for (const c of collections) {
        const modeId = r.modeIdFor(c, opts.mode);
        lines.push(`  // ${c.name}`);
        for (const v of c.variables) {
          const val = r.resolve(v, modeId);
          const id = camel(segments(v.name).join("-"));
          if (val !== undefined && isColor(val)) {
            const argb = `${hex2(val.a ?? 1)}${hex2(val.r)}${hex2(val.g)}${hex2(val.b)}`.toUpperCase();
            lines.push(`  static const Color ${id} = Color(0x${argb});`);
          } else if (typeof val === "number") {
            lines.push(`  static const double ${id} = ${Number.isInteger(val) ? val.toFixed(1) : +val.toFixed(4)};`);
          } else if (typeof val === "boolean") {
            lines.push(`  static const bool ${id} = ${val};`);
          } else if (typeof val === "string") {
            lines.push(`  static const String ${id} = ${JSON.stringify(val)};`);
          }
        }
      }
      lines.push("}");
      return lines.join("\n") + "\n";
    }
  }
}

/** Flattens a DTCG (or plain nested) token object into name → token entries. */
export function flattenTokenTree(
  tree: Record<string, unknown>,
  prefix: string[] = [],
  inheritedType?: string
): Array<{ name: string; type?: string; value: unknown; description?: string }> {
  const out: Array<{ name: string; type?: string; value: unknown; description?: string }> = [];
  const groupType = typeof tree.$type === "string" ? (tree.$type as string) : inheritedType;
  for (const [key, node] of Object.entries(tree)) {
    if (key.startsWith("$")) continue;
    if (node && typeof node === "object" && !Array.isArray(node)) {
      const n = node as Record<string, unknown>;
      if ("$value" in n || "value" in n) {
        out.push({
          name: [...prefix, key].join("/"),
          type: (n.$type as string) ?? (n.type as string) ?? groupType,
          value: n.$value ?? n.value,
          description: (n.$description as string) ?? (n.description as string),
        });
      } else {
        out.push(...flattenTokenTree(n, [...prefix, key], groupType));
      }
    } else if (node !== undefined) {
      out.push({ name: [...prefix, key].join("/"), value: node, type: groupType });
    }
  }
  return out;
}
