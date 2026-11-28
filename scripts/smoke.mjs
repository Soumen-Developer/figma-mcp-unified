#!/usr/bin/env node
/**
 * Starts the built server over stdio (on a spare port, so it doesn't touch a
 * running bridge), lists its tools and calls figma_status.
 *   node scripts/smoke.mjs
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "server", "package.json"));
const sdkClient = path.dirname(require.resolve("@modelcontextprotocol/sdk/client/index.js"));
const { Client } = await import(path.join(sdkClient, "index.js"));
const { StdioClientTransport } = await import(path.join(sdkClient, "stdio.js"));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(root, "server", "dist", "index.js")],
  env: { ...process.env, FIGMA_BRIDGE_PORT: process.env.SMOKE_PORT ?? "19995" },
  stderr: "pipe",
});
const client = new Client({ name: "figma-mcp-unified-smoke", version: "0" });
await client.connect(transport);
const { tools } = await client.listTools();
const names = tools.map((t) => t.name);
const dupes = names.filter((n, i) => names.indexOf(n) !== i);
console.log(`server: ${client.getServerVersion()?.name} ${client.getServerVersion()?.version}`);
console.log(`tools: ${names.length}${dupes.length ? ` (DUPLICATES: ${dupes.join(", ")})` : ""}`);
const status = await client.callTool({ name: "figma_status", arguments: {} });
const s = JSON.parse(status.content[0].text);
console.log(`plugin files: ${s.plugin.connectedFiles.length} | REST: ${s.rest.configured ? s.rest.user ?? s.rest.error : "not configured"} | Desktop MCP: ${s.desktopDevModeMcp.reachable ? "reachable" : "not reachable"}`);
await client.close();
if (dupes.length) process.exit(1);
