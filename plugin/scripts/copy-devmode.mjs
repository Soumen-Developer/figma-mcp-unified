// Copies the built plugin into devmode/dist so the Dev Mode manifest
// (devmode/manifest.json) can load the same code. Figma doesn't allow one
// manifest to combine Dev Mode with FigJam, so Dev Mode gets its own.
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "devmode", "dist");
mkdirSync(out, { recursive: true });
for (const f of ["code.js", "index.html"]) copyFileSync(path.join(root, "dist", f), path.join(out, f));
console.log("devmode/dist updated");
