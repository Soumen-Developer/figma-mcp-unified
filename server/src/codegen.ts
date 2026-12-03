/**
 * Turns the plugin's code tree (node → Figma's own CSS from getCSSAsync,
 * text, image hashes, inline SVG) into starter UI code: plain HTML + CSS,
 * React + CSS, React + Tailwind (arbitrary properties) or React with inline
 * styles. Layout comes from auto layout (flex); children of frames without
 * auto layout are absolutely positioned.
 */

export interface CodeNode {
  id: string;
  name: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  parentLayout: string | null;
  layoutPositioning?: string;
  layoutMode?: string;
  css: Record<string, string>;
  text?: string;
  href?: string;
  imageHash?: string;
  component?: string;
  svg?: string;
  children?: CodeNode[];
}

export type Framework = "html" | "react";
export type Styling = "css" | "tailwind" | "inline";

export interface CodegenOptions {
  framework: Framework;
  styling: Styling;
  componentName?: string;
  /** imageHash → relative asset path. */
  images?: Record<string, string>;
  /** node id → relative svg path (when SVGs are written as files). */
  svgFiles?: Record<string, string>;
}

export interface CodegenResult {
  files: Record<string, string>;
  componentName: string;
  classes: number;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "node";

export const pascal = (s: string) =>
  (s.replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/).map((w) => w[0].toUpperCase() + w.slice(1)).join("") || "Component").replace(/^[0-9]/, "C$&");

const camel = (prop: string) => (prop.startsWith("--") ? prop : prop.replace(/-([a-z])/g, (_, c) => c.toUpperCase()));

const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => escHtml(s).replace(/"/g, "&quot;");
const escJsx = (s: string) => escHtml(s).replace(/\{/g, "&#123;").replace(/\}/g, "&#125;");

/** Figma's CSS often comments the token name inside var(); keep it simple. */
function cleanValue(v: string): string {
  return v.replace(/\/\*.*?\*\//g, "").replace(/\s+/g, " ").trim();
}

function stylesFor(n: CodeNode, isRoot: boolean, hasAbsoluteChildren: boolean): Record<string, string> {
  const s: Record<string, string> = {};
  for (const [k, v] of Object.entries(n.css ?? {})) s[k] = cleanValue(String(v));
  const absolute = !isRoot && (n.parentLayout === "NONE" || n.layoutPositioning === "ABSOLUTE");
  if (absolute) {
    s.position = "absolute";
    s.left = `${n.x}px`;
    s.top = `${n.y}px`;
  }
  if (hasAbsoluteChildren && !s.position) s.position = "relative";
  if (n.imageHash && !(n.children?.length)) delete s.background;
  if (n.type === "TEXT") {
    delete s.display;
  }
  return s;
}

const TW_MAP: Record<string, string> = {
  "display:flex": "flex",
  "display:inline-flex": "inline-flex",
  "flex-direction:column": "flex-col",
  "flex-direction:row": "flex-row",
  "align-items:center": "items-center",
  "align-items:flex-start": "items-start",
  "align-items:flex-end": "items-end",
  "align-items:stretch": "items-stretch",
  "justify-content:center": "justify-center",
  "justify-content:space-between": "justify-between",
  "justify-content:flex-start": "justify-start",
  "justify-content:flex-end": "justify-end",
  "position:absolute": "absolute",
  "position:relative": "relative",
  "flex-wrap:wrap": "flex-wrap",
  "flex-shrink:0": "shrink-0",
  "flex:1 0 0": "flex-1",
  "align-self:stretch": "self-stretch",
  "overflow:hidden": "overflow-hidden",
  "text-align:center": "text-center",
  "text-align:right": "text-right",
};

function tailwindClasses(styles: Record<string, string>): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(styles)) {
    const mapped = TW_MAP[`${k}:${v}`];
    if (mapped) {
      out.push(mapped);
      continue;
    }
    out.push(`[${k}:${v.replace(/_/g, "\\_").replace(/\s+/g, "_")}]`);
  }
  return out.join(" ");
}

function jsxSvg(svg: string): string {
  return svg
    .replace(/<\?xml[^>]*>/g, "")
    .replace(/\sxmlns:xlink=/g, " xmlnsXlink=")
    .replace(/\sxlink:href=/g, " xlinkHref=")
    .replace(/\sclass=/g, " className=")
    .replace(/\sstyle="[^"]*"/g, "")
    .replace(/\s([a-z]+(?:-[a-z]+)+)=/g, (_, a: string) => ` ${a.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())}=`)
    .trim();
}

export function generateCode(root: CodeNode, opts: CodegenOptions): CodegenResult {
  const componentName = opts.componentName ? pascal(opts.componentName) : pascal(root.name);
  const used = new Map<string, number>();
  const cssRules: string[] = [];
  const react = opts.framework === "react";
  const classAttr = react ? "className" : "class";
  const indent = (d: number) => "  ".repeat(d);

  const className = (n: CodeNode) => {
    const base = slug(n.name);
    const c = (used.get(base) ?? 0) + 1;
    used.set(base, c);
    return c === 1 ? base : `${base}-${c}`;
  };

  const attrsFor = (n: CodeNode, isRoot: boolean): string => {
    const hasAbs = !!n.children?.some((c) => c.parentLayout === "NONE" || c.layoutPositioning === "ABSOLUTE");
    const styles = stylesFor(n, isRoot, hasAbs);
    const name = className(n);
    const parts: string[] = [];
    if (opts.styling === "tailwind") {
      parts.push(`${classAttr}="${escAttr(tailwindClasses(styles))}"`);
    } else if (opts.styling === "inline") {
      if (react) {
        const obj = Object.entries(styles)
          .map(([k, v]) => `${JSON.stringify(camel(k))}: ${JSON.stringify(v)}`)
          .join(", ");
        parts.push(`style={{ ${obj} }}`);
      } else {
        parts.push(`style="${escAttr(Object.entries(styles).map(([k, v]) => `${k}: ${v}`).join("; "))}"`);
      }
    } else {
      parts.push(`${classAttr}="${name}"`);
      if (Object.keys(styles).length) {
        cssRules.push(`.${name} {\n${Object.entries(styles).map(([k, v]) => `  ${k}: ${v};`).join("\n")}\n}`);
      }
    }
    parts.push(react ? `data-figma-id="${n.id}"` : `data-figma-id="${n.id}"`);
    return parts.join(" ");
  };

  const render = (n: CodeNode, d: number, isRoot = false): string => {
    const attrs = attrsFor(n, isRoot);
    const pad = indent(d);
    if (n.svg !== undefined) {
      const file = opts.svgFiles?.[n.id];
      if (file) return `${pad}<img ${attrs} src="${file}" alt="${escAttr(n.name)}"${react ? " />" : ">"}`;
      const svg = react ? jsxSvg(n.svg) : n.svg.replace(/<\?xml[^>]*>/g, "").trim();
      return `${pad}<div ${attrs} aria-label="${escAttr(n.name)}">\n${pad}  ${svg.replace(/\n/g, `\n${pad}  `)}\n${pad}</div>`;
    }
    if (n.type === "TEXT") {
      const text = (n.text ?? "").split("\n").map((l) => (react ? escJsx(l) : escHtml(l))).join(react ? "<br />" : "<br>");
      const tag = n.href ? "a" : "p";
      const href = n.href ? ` href="${escAttr(n.href)}"` : "";
      return `${pad}<${tag} ${attrs}${href}>${text}</${tag}>`;
    }
    if (n.imageHash && !n.children?.length) {
      const src = opts.images?.[n.imageHash] ?? `assets/${n.imageHash}.png`;
      return `${pad}<img ${attrs} src="${src}" alt="${escAttr(n.name)}"${react ? " />" : ">"}`;
    }
    const comment = n.component ? (react ? `${pad}  {/* ${n.component} */}\n` : `${pad}  <!-- ${escHtml(n.component)} -->\n`) : "";
    const kids = (n.children ?? []).map((c) => render(c, d + 1)).join("\n");
    const bg = n.imageHash ? (opts.images?.[n.imageHash] ?? `assets/${n.imageHash}.png`) : null;
    const bgAttr = bg
      ? react
        ? ` style={{ backgroundImage: "url(${bg})", backgroundSize: "cover" }}`
        : ` style="background-image: url(${bg}); background-size: cover"`
      : "";
    const tag = n.type === "INSTANCE" && /button/i.test(n.component ?? n.name) ? "button" : "div";
    if (!kids && !comment) return `${pad}<${tag} ${attrs}${opts.styling === "inline" ? "" : bgAttr}></${tag}>`;
    return `${pad}<${tag} ${attrs}${opts.styling === "inline" ? "" : bgAttr}>\n${comment}${kids}\n${pad}</${tag}>`;
  };

  const files: Record<string, string> = {};
  if (react) {
    const body = render(root, 2, true);
    const cssFile = `${componentName}.css`;
    const imports = opts.styling === "css" ? `import "./${cssFile}";\n\n` : "";
    files[`${componentName}.tsx`] =
      `${imports}export default function ${componentName}() {\n  return (\n${body}\n  );\n}\n`;
    if (opts.styling === "css") files[cssFile] = cssRules.join("\n\n") + "\n";
  } else {
    const body = render(root, 2, true);
    const head =
      opts.styling === "tailwind"
        ? `  <script src="https://cdn.tailwindcss.com"></script>\n`
        : opts.styling === "css"
          ? `  <style>\n    * { box-sizing: border-box; margin: 0; }\n${cssRules.map((r) => "    " + r.replace(/\n/g, "\n    ")).join("\n")}\n  </style>\n`
          : "";
    files["index.html"] =
      `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1" />\n  <title>${escHtml(root.name)}</title>\n${head}</head>\n<body>\n${body}\n</body>\n</html>\n`;
  }
  return { files, componentName, classes: used.size };
}
