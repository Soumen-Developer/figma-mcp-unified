#!/usr/bin/env node
/**
 * Offline unit tests (no Figma needed): Mermaid parser, PNG codec + pixel
 * diff, and the code generator. Run after `npm run build`:  npm run test:unit
 */
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imp = (p) => import(pathToFileURL(path.join(root, "server", "dist", p)).href);
const { parseMermaid } = await imp("mermaid.js");
const { decodePng, encodePng, diffImages, resize } = await imp("png.js");
const { generateCode } = await imp("codegen.js");

let pass = 0;
const t = (name, fn) => {
  fn();
  pass++;
  console.log("ok -", name);
};

t("mermaid: shapes, labels, dotted links", () => {
  const d = parseMermaid("flowchart TD\n  A[Start] --> B{Is it OK?}\n  B -->|Yes| C(Done)\n  B -- No --> D[(DB)]\n  D -.-> A");
  assert.equal(d.direction, "TB");
  assert.deepEqual(d.nodes.map((n) => [n.id, n.label, n.shape]), [["A", "Start", "rect"], ["B", "Is it OK?", "diamond"], ["C", "Done", "rounded"], ["D", "DB", "database"]]);
  assert.deepEqual(d.edges.map((e) => [e.from, e.to, e.label ?? null, !!e.dashed]), [["A", "B", null, false], ["B", "C", "Yes", false], ["B", "D", "No", false], ["D", "A", null, true]]);
});
t("mermaid: LR, chains, &, no spaces, --x, comments", () => {
  const d = parseMermaid("graph LR;\n%% comment\nA-->B-->C\nX & Y --- Z\nP --x Q\nsubgraph S\nend");
  assert.equal(d.direction, "LR");
  assert.deepEqual(d.edges.map((e) => e.from + ">" + e.to), ["A>B", "B>C", "X>Z", "Y>Z", "P>Q"]);
  assert.equal(d.edges[2].arrow, false);
});
t("mermaid: empty input errors", () => {
  assert.throws(() => parseMermaid(""));
});
t("png: encode/decode roundtrip, resize, diff regions", () => {
  const w = 40, h = 30;
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([200, 100, 50, 255], i * 4);
  const img = decodePng(encodePng({ width: w, height: h, data }));
  assert.deepEqual([img.width, img.height, ...img.data.slice(0, 4)], [40, 30, 200, 100, 50, 255]);
  assert.equal(diffImages(img, img).mismatchPercent, 0);
  const other = { width: w, height: h, data: new Uint8Array(img.data) };
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) other.data.set([0, 0, 255], (y * w + x) * 4);
  const d = diffImages(img, other);
  assert.ok(d.mismatchPercent > 8 && d.mismatchPercent < 9);
  assert.equal(d.regions.length, 1);
  assert.equal(resize(img, 80, 60).width, 80);
});
t("codegen: react+tailwind, html+css, inline", () => {
  const tree = {
    id: "1:1", name: "Login Card", type: "FRAME", x: 0, y: 0, width: 320, height: 200, parentLayout: null, layoutMode: "VERTICAL",
    css: { display: "flex", "flex-direction": "column", gap: "12px" },
    children: [
      { id: "1:2", name: "Title", type: "TEXT", x: 0, y: 0, width: 100, height: 20, parentLayout: "VERTICAL", css: { color: "#111" }, text: "Sign in <now>" },
      { id: "1:3", name: "Logo", type: "VECTOR", x: 0, y: 0, width: 20, height: 20, parentLayout: "VERTICAL", css: {}, svg: '<svg fill-rule="evenodd"><path stroke-width="2"/></svg>' },
      { id: "1:4", name: "Photo", type: "RECTANGLE", x: 0, y: 0, width: 50, height: 50, parentLayout: "VERTICAL", css: {}, imageHash: "abc" },
      { id: "1:5", name: "Badge", type: "FRAME", x: 10, y: 5, width: 40, height: 20, parentLayout: "NONE", css: {}, children: [] },
    ],
  };
  const react = generateCode(tree, { framework: "react", styling: "tailwind" }).files["LoginCard.tsx"];
  assert.match(react, /export default function LoginCard/);
  assert.match(react, /flex flex-col \[gap:12px\]/);
  assert.match(react, /Sign in &lt;now&gt;/);
  assert.match(react, /fillRule="evenodd"/);
  assert.match(react, /absolute \[left:10px\] \[top:5px\]/);
  const html = generateCode(tree, { framework: "html", styling: "css", images: { abc: "assets/abc.jpg" } }).files["index.html"];
  assert.match(html, /\.login-card \{/);
  assert.match(html, /src="assets\/abc.jpg"/);
  assert.match(generateCode(tree, { framework: "react", styling: "inline" }).files["LoginCard.tsx"], /"flexDirection": "column"/);
});
console.log(`\n${pass} passed`);
