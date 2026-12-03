/**
 * Parses the flowchart subset of Mermaid ("graph TD" / "flowchart LR") into
 * nodes and edges for create_diagram. Supports node shapes, chained edges,
 * "&" groups, edge labels (|text| and "-- text -->"), dotted and thick links.
 * Subgraphs, classDef/style/click lines and comments are ignored.
 */

export interface DiagramNode {
  id: string;
  label: string;
  shape: string;
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
  arrow?: boolean;
}

export interface Diagram {
  direction: "TB" | "LR";
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

// Longest openers first.
const SHAPES: Array<[string, string, string]> = [
  ["(((", ")))", "circle"],
  ["([", "])", "stadium"],
  ["[[", "]]", "subroutine"],
  ["[(", ")]", "database"],
  ["((", "))", "circle"],
  ["{{", "}}", "hexagon"],
  ["[/", "/]", "parallelogram"],
  ["[\\", "\\]", "parallelogram_left"],
  ["[/", "\\]", "parallelogram"],
  ["[", "]", "rect"],
  ["(", ")", "rounded"],
  ["{", "}", "diamond"],
  [">", "]", "chevron"],
];

const ID_RE = new RegExp("[A-Za-z0-9_\\u00C0-\\uFFFF]+", "y");
const TEXT_EDGE_RES: Array<[RegExp, boolean]> = [
  [/\s*--\s+([^\s>|-][^>|]*?)\s+--[->]\s*/y, false],
  [/\s*==\s+([^=>|][^>|]*?)\s+==[=>]\s*/y, false],
  [/\s*-\.\s*([^.>|][^>|]*?)\s*\.-[->]\s*/y, true],
];
const ARROW_RE = /\s*(<)?(--[xo](?=[\s|])|-\.+->?|-{2,}>?|={2,}>?|~~~)\s*(?:\|([^|]*)\|)?\s*/y;

function unquote(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  return t.replace(/<br\s*\/?>/gi, "\n");
}

export function parseMermaid(src: string): Diagram {
  const nodes = new Map<string, DiagramNode>();
  const edges: DiagramEdge[] = [];
  let direction: "TB" | "LR" = "TB";

  const statements = src
    .replace(/%%.*$/gm, "")
    .split(/\n|;/)
    .map((s) => s.trim())
    .filter(Boolean);

  const upsert = (id: string, label?: string, shape?: string) => {
    const existing = nodes.get(id);
    if (existing) {
      if (label !== undefined) existing.label = label;
      if (shape) existing.shape = shape;
      return;
    }
    nodes.set(id, { id, label: label ?? id, shape: shape ?? "rounded" });
  };

  const parseNode = (s: string, pos: number): { ids: string[]; pos: number } | null => {
    const ids: string[] = [];
    let i = pos;
    for (;;) {
      while (s[i] === " ") i++;
      ID_RE.lastIndex = i;
      const m = ID_RE.exec(s);
      if (!m) return ids.length ? { ids, pos: i } : null;
      const id = m[0];
      i = ID_RE.lastIndex;
      let label: string | undefined;
      let shape: string | undefined;
      for (const [open, close, kind] of SHAPES) {
        if (s.startsWith(open, i)) {
          const end = s.indexOf(close, i + open.length);
          if (end === -1) continue;
          label = unquote(s.slice(i + open.length, end));
          shape = kind;
          i = end + close.length;
          break;
        }
      }
      upsert(id, label, shape);
      ids.push(id);
      const amp = /\s*&\s*/y;
      amp.lastIndex = i;
      if (amp.exec(s)) {
        i = amp.lastIndex;
        continue;
      }
      return { ids, pos: i };
    }
  };

  const parseEdge = (s: string, pos: number): { label?: string; dashed: boolean; arrow: boolean; pos: number } | null => {
    for (const [re, dashed] of TEXT_EDGE_RES) {
      re.lastIndex = pos;
      const m = re.exec(s);
      if (m) {
        const arrowEnd = s.slice(pos, re.lastIndex).trim();
        return { label: unquote(m[1]), dashed, arrow: arrowEnd.endsWith(">"), pos: re.lastIndex };
      }
    }
    ARROW_RE.lastIndex = pos;
    const m = ARROW_RE.exec(s);
    if (!m) return null;
    const token = m[2];
    return {
      label: m[3] !== undefined ? unquote(m[3]) : undefined,
      dashed: token.includes("."),
      arrow: /[>xo]$/.test(token),
      pos: ARROW_RE.lastIndex,
    };
  };

  for (const st of statements) {
    const header = st.match(/^(?:graph|flowchart)\s*(TB|TD|BT|RL|LR)?/i);
    if (header) {
      const d = (header[1] ?? "TB").toUpperCase();
      direction = d === "LR" || d === "RL" ? "LR" : "TB";
      continue;
    }
    if (/^(subgraph|end\b|classDef|class\s|style\s|linkStyle|click\s|direction\s)/i.test(st)) continue;
    let cur = parseNode(st, 0);
    if (!cur) continue;
    let pos = cur.pos;
    for (;;) {
      const e = parseEdge(st, pos);
      if (!e) break;
      const next = parseNode(st, e.pos);
      if (!next) break;
      for (const a of cur.ids) {
        for (const b of next.ids) edges.push({ from: a, to: b, label: e.label, dashed: e.dashed || undefined, arrow: e.arrow });
      }
      cur = next;
      pos = next.pos;
    }
  }
  if (!nodes.size) throw new Error("No flowchart nodes found. Start with 'flowchart TD' or 'graph LR' and lines like A[Start] --> B{OK?}");
  return { direction, nodes: [...nodes.values()], edges };
}
