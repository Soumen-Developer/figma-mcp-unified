#!/usr/bin/env node
/**
 * figma-mcp-unified doctor: checks that everything needed is in place and
 * tells you how to fix what isn't.
 *
 *   npm run doctor            (or: node scripts/doctor.mjs)
 *   node scripts/doctor.mjs --json
 *
 * Checks: Node version, build output, server start-up (MCP handshake + tool
 * count), registration in every installed agent (and that the command/path it
 * points to exist), agent skills, the Figma plugin import, the live bridge
 * (port 1995) with connected files, Figma Desktop's Dev Mode MCP, and the
 * optional REST token.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "figma-mcp-unified";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(ROOT, "server", "dist", "index.js");
const MANIFEST = path.join(ROOT, "plugin", "manifest.json");
const HOME = os.homedir();
const PLATFORM = process.platform;
const PORT = Number(process.env.FIGMA_BRIDGE_PORT ?? 1995);
const JSON_OUT = process.argv.includes("--json");
const appData =
  PLATFORM === "win32"
    ? process.env.APPDATA ?? path.join(HOME, "AppData", "Roaming")
    : PLATFORM === "darwin"
      ? path.join(HOME, "Library", "Application Support")
      : process.env.XDG_CONFIG_HOME ?? path.join(HOME, ".config");

const rows = [];
const add = (group, item, status, detail = "", fix = "") => rows.push({ group, item, status, detail, fix });
const read = (f) => readFileSync(f, "utf8");
const readJson = (f) => {
  const t = read(f).trim();
  if (!t) return {};
  try {
    return JSON.parse(t);
  } catch {
    return JSON.parse(t.replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1"));
  }
};
const fixInstall = (only) => `npm run agents:install${only ? ` -- --only ${only}` : ""}`;

// ---------------------------------------------------------------- runtime & build
const major = Number(process.versions.node.split(".")[0]);
add("runtime", "Node.js", major >= 20 ? "ok" : "fail", `v${process.versions.node}`, major >= 20 ? "" : "Install Node 20 or newer");

const builds = [
  ["server build", ENTRY, path.join(ROOT, "server", "src")],
  ["plugin code", path.join(ROOT, "plugin", "dist", "code.js"), path.join(ROOT, "plugin", "src", "main")],
  ["plugin UI", path.join(ROOT, "plugin", "dist", "index.html"), path.join(ROOT, "plugin", "src", "ui")],
];
for (const [label, out, srcDir] of builds) {
  if (!existsSync(out)) {
    add("build", label, "fail", "missing", "npm run build");
    continue;
  }
  let newest = 0;
  const walk = (d) => {
    for (const f of readdir(d)) {
      const p = path.join(d, f);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else newest = Math.max(newest, st.mtimeMs);
    }
  };
  try {
    walk(srcDir);
  } catch {
    /* ignore */
  }
  const stale = newest > statSync(out).mtimeMs + 1000;
  add("build", label, stale ? "warn" : "ok", stale ? "older than its source" : path.relative(ROOT, out), stale ? "npm run build" : "");
}
function readdir(d) {
  try {
    return readdirSync(d);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- server handshake
async function handshake(command) {
  return new Promise((resolve) => {
    const child = spawn(command, [ENTRY], { env: { ...process.env, FIGMA_BRIDGE_PORT: "19993" }, stdio: ["pipe", "pipe", "pipe"] });
    let buf = "";
    const timer = setTimeout(() => {
      child.kill();
      resolve({ ok: false, error: "no answer within 15s" });
    }, 15000);
    const send = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
    child.stdout.on("data", (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          send({ method: "notifications/initialized" });
          send({ id: 2, method: "tools/list", params: {} });
        } else if (msg.id === 2) {
          clearTimeout(timer);
          child.kill();
          resolve({ ok: true, tools: msg.result?.tools?.length ?? 0, server: null });
        }
      }
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, error: e.message });
    });
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "doctor", version: "1" } } });
  });
}

// ---------------------------------------------------------------- agents
function checkEntry(group, agent, file, entry, how) {
  if (!entry) return add(group, agent, "fail", `not registered in ${file}`, fixInstall(how));
  const cmd = Array.isArray(entry.command) ? entry.command[0] : entry.command;
  const args = Array.isArray(entry.command) ? entry.command.slice(1) : entry.args ?? [];
  if (entry.disabled === true || entry.enabled === false) return add(group, agent, "warn", "registered but disabled", `Enable "${NAME}" in ${agent}`);
  if (!cmd || !existsSync(cmd)) return add(group, agent, "fail", `command not found: ${cmd}`, fixInstall(how));
  if (path.resolve(args[0] ?? "") !== ENTRY) return add(group, agent, "fail", `points to ${args[0]}`, fixInstall(how));
  add(group, agent, "ok", file.replace(HOME, "~"));
}

const jsonAgents = [
  ["claude-desktop", path.join(appData, "Claude", "claude_desktop_config.json"), "mcpServers", path.join(appData, "Claude")],
  ["cursor", path.join(HOME, ".cursor", "mcp.json"), "mcpServers", path.join(HOME, ".cursor")],
  ["vscode", path.join(appData, "Code", "User", "mcp.json"), "servers", path.join(appData, "Code", "User")],
  ["vscode-insiders", path.join(appData, "Code - Insiders", "User", "mcp.json"), "servers", path.join(appData, "Code - Insiders", "User")],
  ["windsurf", path.join(HOME, ".codeium", "windsurf", "mcp_config.json"), "mcpServers", path.join(HOME, ".codeium", "windsurf")],
  ["gemini", path.join(HOME, ".gemini", "settings.json"), "mcpServers", path.join(HOME, ".gemini")],
  ["antigravity", path.join(HOME, ".gemini", "antigravity", "mcp_config.json"), "mcpServers", path.join(HOME, ".gemini", "antigravity")],
  ["cline", path.join(appData, "Code", "User", "globalStorage", "saoudrizwan.claude-dev", "settings", "cline_mcp_settings.json"), "mcpServers", path.join(appData, "Code", "User", "globalStorage", "saoudrizwan.claude-dev")],
  ["roo-code", path.join(appData, "Code", "User", "globalStorage", "rooveterinaryinc.roo-cline", "settings", "mcp_settings.json"), "mcpServers", path.join(appData, "Code", "User", "globalStorage", "rooveterinaryinc.roo-cline")],
  ["kiro", path.join(HOME, ".kiro", "settings", "mcp.json"), "mcpServers", path.join(HOME, ".kiro")],
  ["opencode", path.join(HOME, ".config", "opencode", "opencode.json"), "mcp", path.join(HOME, ".config", "opencode")],
  ["zed", PLATFORM === "win32" ? path.join(appData, "Zed", "settings.json") : path.join(HOME, ".config", "zed", "settings.json"), "context_servers", PLATFORM === "win32" ? path.join(appData, "Zed") : path.join(HOME, ".config", "zed")],
  ["amazon-q", path.join(HOME, ".aws", "amazonq", "mcp.json"), "mcpServers", path.join(HOME, ".aws", "amazonq")],
  ["lm-studio", path.join(HOME, ".lmstudio", "mcp.json"), "mcpServers", path.join(HOME, ".lmstudio")],
  ["copilot-cli", path.join(HOME, ".copilot", "mcp-config.json"), "mcpServers", path.join(HOME, ".copilot")],
  ["qwen-code", path.join(HOME, ".qwen", "settings.json"), "mcpServers", path.join(HOME, ".qwen")],
];

function agents() {
  // Claude Code: ask the CLI, which also proves the entry parses.
  try {
    execFileSync(PLATFORM === "win32" ? "claude.cmd" : "claude", ["--version"], { stdio: "pipe" });
    try {
      const out = execFileSync(PLATFORM === "win32" ? "claude.cmd" : "claude", ["mcp", "get", NAME], { stdio: "pipe", encoding: "utf8" });
      const ok = out.includes(ENTRY);
      add("agents", "claude-code", ok ? "ok" : "fail", ok ? "claude mcp get → user scope" : "registered with a different path", ok ? "" : fixInstall("claude-code"));
    } catch {
      add("agents", "claude-code", "fail", "not registered", fixInstall("claude-code"));
    }
  } catch {
    add("agents", "claude-code", "skip", "claude CLI not installed");
  }
  for (const [agent, file, key, dir] of jsonAgents) {
    if (!existsSync(dir)) {
      add("agents", agent, "skip", "not installed");
      continue;
    }
    if (!existsSync(file)) {
      add("agents", agent, "fail", `no config at ${file.replace(HOME, "~")}`, fixInstall(agent));
      continue;
    }
    try {
      checkEntry("agents", agent, file.replace(HOME, "~"), readJson(file)?.[key]?.[NAME], agent);
    } catch (e) {
      add("agents", agent, "fail", `cannot parse ${file}: ${e.message}`);
    }
  }
  const codexFile = path.join(HOME, ".codex", "config.toml");
  if (!existsSync(path.join(HOME, ".codex"))) add("agents", "codex", "skip", "not installed");
  else if (!existsSync(codexFile) || !read(codexFile).includes(`[mcp_servers.${NAME}]`)) add("agents", "codex", "fail", "not registered", fixInstall("codex"));
  else {
    const block = read(codexFile).split(`[mcp_servers.${NAME}]`)[1].split(/\n\[/)[0];
    checkEntry("agents", "codex", "~/.codex/config.toml", {
      command: block.match(/command\s*=\s*"([^"]+)"/)?.[1],
      args: [block.match(/args\s*=\s*\["([^"]+)"/)?.[1]],
    }, "codex");
  }
  const hermesFile = path.join(HOME, ".hermes", "config.yaml");
  if (!existsSync(hermesFile)) add("agents", "hermes", "skip", "not installed");
  else {
    const text = read(hermesFile);
    const i = text.indexOf(`  ${NAME}:`);
    if (i < 0) add("agents", "hermes", "fail", "not registered", fixInstall("hermes"));
    else {
      const block = text.slice(i, i + 600);
      checkEntry("agents", "hermes", "~/.hermes/config.yaml", {
        command: block.match(/command:\s*"?([^"\n]+)"?/)?.[1],
        args: [block.match(/-\s*"?([^"\n]+index\.js)"?/)?.[1]],
        enabled: !/enabled:\s*false/.test(block.split(/\n {2}\S/)[0]),
      }, "hermes");
    }
  }
  for (const [agent, dir, need] of [
    ["claude-code skill", path.join(HOME, ".claude", "skills", "figma-unified", "SKILL.md"), path.join(HOME, ".claude")],
    ["codex skill", path.join(HOME, ".codex", "skills", "figma-unified", "SKILL.md"), path.join(HOME, ".codex")],
    ["hermes skill", path.join(HOME, ".hermes", "skills", "design", "figma-unified", "SKILL.md"), path.join(HOME, ".hermes")],
  ]) {
    if (!existsSync(need)) continue;
    if (!existsSync(dir)) add("skills", agent, "warn", "not installed", fixInstall());
    else {
      const same = read(dir) === read(path.join(ROOT, "skills", "figma-unified", "SKILL.md"));
      add("skills", agent, same ? "ok" : "warn", same ? dir.replace(HOME, "~") : "outdated copy", same ? "" : fixInstall());
    }
  }
}

// ---------------------------------------------------------------- Figma
function figma() {
  const settings =
    PLATFORM === "win32" ? path.join(appData, "Figma", "settings.json") : PLATFORM === "darwin" ? path.join(appData, "Figma", "settings.json") : null;
  if (!settings || !existsSync(settings)) {
    add("figma", "Figma Desktop", PLATFORM === "linux" ? "skip" : "warn", PLATFORM === "linux" ? "no Figma Desktop on Linux — use the official remote MCP" : "Figma Desktop settings not found", PLATFORM === "linux" ? "" : "Install Figma Desktop");
    return;
  }
  try {
    const list = readJson(settings).localFileExtensions ?? [];
    const hit = list.find((e) => path.resolve(e.manifestPath ?? "") === MANIFEST);
    add("figma", "plugin imported", hit ? "ok" : "fail", hit ? `"${hit.lastKnownName ?? NAME}" from this folder` : "not imported from this folder", hit ? "" : `Figma → Plugins → Development → Import plugin from manifest… → ${MANIFEST}`);
    const DEV_MANIFEST = path.join(ROOT, "plugin", "devmode", "manifest.json");
    const dev = list.find((e) => path.resolve(e.manifestPath ?? "") === DEV_MANIFEST);
    add("figma", "Dev Mode plugin", dev ? "ok" : "skip", dev ? "imported (optional)" : "not imported (optional: only for Dev Mode)", dev ? "" : `Optional: import ${DEV_MANIFEST}`);
    const others = list.filter((e) => e.lastKnownName && /mcp|bridge/i.test(e.lastKnownName) && ![MANIFEST, DEV_MANIFEST].includes(path.resolve(e.manifestPath ?? "")));
    if (others.length) add("figma", "other bridge plugins", "warn", others.map((o) => o.lastKnownName).join(", "), "Run only \"Figma MCP Unified\" in your files; other bridge plugins use a different port");
  } catch (e) {
    add("figma", "plugin imported", "warn", `could not read Figma settings: ${e.message}`);
  }
}

async function bridge() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/ping`, { signal: AbortSignal.timeout(2000) });
    if (!r.ok) throw new Error(String(r.status));
    const running = (await r.json().catch(() => ({}))).version;
    const built = JSON.parse(read(path.join(ROOT, "server", "package.json"))).version;
    if (running && running !== built) {
      add("bridge", `leader on :${PORT}`, "warn", `running v${running}, built v${built}`, "Restart your AI apps (or their MCP servers) so the bridge runs the new build");
    } else add("bridge", `leader on :${PORT}`, "ok", `v${running ?? "?"} is running and owns the bridge`);
    try {
      const rpc = await fetch(`http://127.0.0.1:${PORT}/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tool: "list_files" }),
        signal: AbortSignal.timeout(3000),
      });
      const data = (await rpc.json()).data ?? [];
      add("bridge", "Figma files connected", data.length ? "ok" : "warn", data.length ? data.map((f) => f.fileName).join(", ") : "none", data.length ? "" : "Open a file in Figma Desktop and run Plugins → Development → Figma MCP Unified");
    } catch (e) {
      add("bridge", "Figma files connected", "warn", `could not list files (${e.message})`);
    }
  } catch {
    add("bridge", `leader on :${PORT}`, "warn", "no MCP server running right now", "Open any agent that has figma-mcp-unified configured; it starts the bridge");
  }
  try {
    const r = await fetch("http://127.0.0.1:3845/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "doctor", version: "1" } } }), signal: AbortSignal.timeout(2000) });
    add("figma", "Dev Mode MCP (:3845)", r.status < 500 ? "ok" : "warn", `HTTP ${r.status}`);
  } catch {
    add("figma", "Dev Mode MCP (:3845)", "skip", "off (optional)", "Figma Desktop → Preferences → Enable Dev Mode MCP server");
  }
}

function token() {
  const env = process.env.FIGMA_PAT ?? process.env.FIGMA_ACCESS_TOKEN ?? process.env.FIGMA_API_KEY;
  const cfg = path.join(HOME, ".figma-mcp-unified", "config.json");
  let saved = false;
  try {
    saved = !!readJson(cfg).figmaPat;
  } catch {
    /* none */
  }
  add("rest", "FIGMA_PAT", env || saved ? "ok" : "skip", env ? "set in environment" : saved ? "saved in ~/.figma-mcp-unified/config.json" : "not set (optional: browser-only files, REST tools)", env || saved ? "" : "FIGMA_PAT=figd_… npm run agents:install -- --save-pat");
}

// ---------------------------------------------------------------- run
if (existsSync(ENTRY)) {
  const hs = await handshake(process.execPath);
  add("server", "MCP handshake", hs.ok ? "ok" : "fail", hs.ok ? `${hs.tools} tools` : hs.error, hs.ok ? "" : "npm run build, then check the error above");
} else add("server", "MCP handshake", "fail", "server not built", "npm run build");
agents();
figma();
await bridge();
token();

const ORDER = ["runtime", "build", "server", "agents", "skills", "figma", "bridge", "rest"];
rows.sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group));
if (JSON_OUT) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  const icon = { ok: "✔", warn: "▲", fail: "✖", skip: "·" };
  const color = { ok: "\x1b[32m", warn: "\x1b[33m", fail: "\x1b[31m", skip: "\x1b[90m" };
  const reset = "\x1b[0m";
  const tty = process.stdout.isTTY;
  console.log(`\nfigma-mcp-unified doctor  (${ROOT})\n`);
  let group = "";
  for (const r of rows) {
    if (r.group !== group) {
      group = r.group;
      console.log(`  ${group.toUpperCase()}`);
    }
    const mark = tty ? `${color[r.status]}${icon[r.status]}${reset}` : icon[r.status];
    console.log(`    ${mark} ${r.item.padEnd(24)} ${r.detail}`);
    if (r.fix && r.status !== "ok") console.log(`        ↳ ${r.fix}`);
  }
  const fails = rows.filter((r) => r.status === "fail").length;
  const warns = rows.filter((r) => r.status === "warn").length;
  console.log(`\n  ${fails ? `${fails} problem(s)` : "No problems"}${warns ? `, ${warns} warning(s)` : ""}.\n`);
}
process.exitCode = rows.some((r) => r.status === "fail") ? 1 : 0;
