#!/usr/bin/env node
/**
 * Registers figma-mcp-unified (and Figma's official remote MCP server) in every
 * AI agent found on this computer: Claude Code, Claude Desktop, Cursor, VS Code
 * (+ Insiders), Windsurf, Gemini CLI, Antigravity, Codex, Hermes, Cline, Roo
 * Code, Kiro, OpenCode, Zed, Amazon Q, LM Studio, GitHub Copilot CLI and Qwen
 * Code. Agents that aren't installed are skipped. Works on macOS, Windows and
 * Linux. Check the result with `npm run doctor`.
 *
 *   node scripts/install.mjs                 install / update everywhere
 *   node scripts/install.mjs --dry-run       show what would change
 *   node scripts/install.mjs --only cursor,claude-code
 *   node scripts/install.mjs --uninstall     remove figma-mcp-unified entries
 *   node scripts/install.mjs --no-official   don't add Figma's official remote server
 *   node scripts/install.mjs --enable-run-script   allow the run_script tool
 *   FIGMA_PAT=figd_... node scripts/install.mjs --save-pat
 *                                            store the token in ~/.figma-mcp-unified/config.json
 *
 * Every file is backed up next to itself (*.bak-figma-unified-<time>) before it changes.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "figma-mcp-unified";
const OFFICIAL_NAME = "figma";
const OFFICIAL_URL = "https://mcp.figma.com/mcp";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(ROOT, "server", "dist", "index.js");
const MANIFEST = path.join(ROOT, "plugin", "manifest.json");
const SKILL_SRC = path.join(ROOT, "skills", "figma-unified", "SKILL.md");
const HOME = os.homedir();
const PLATFORM = process.platform;
const STAMP = new Date().toISOString().replace(/[:.]/g, "-");

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const DRY = flag("--dry-run");
const UNINSTALL = flag("--uninstall");
const OFFICIAL = !flag("--no-official");
const RUN_SCRIPT = flag("--enable-run-script");
const onlyArg = args.find((a) => a.startsWith("--only"));
const ONLY = onlyArg ? (onlyArg.includes("=") ? onlyArg.split("=")[1] : args[args.indexOf(onlyArg) + 1] ?? "").split(",").filter(Boolean) : null;

const results = [];
const DRY_VERBS = { configured: "would configure", removed: "would remove", installed: "would install", saved: "would save" };
const log = (agent, status, detail = "") =>
  results.push({ agent, status: DRY ? DRY_VERBS[status] ?? status : status, detail });

function appData() {
  if (PLATFORM === "win32") return process.env.APPDATA ?? path.join(HOME, "AppData", "Roaming");
  if (PLATFORM === "darwin") return path.join(HOME, "Library", "Application Support");
  return process.env.XDG_CONFIG_HOME ?? path.join(HOME, ".config");
}

/**
 * Picks a Node binary with a stable path for the agent configs. The node that
 * runs this script may be a private runtime (e.g. bundled inside another app)
 * that can move on update, so system installs are preferred. --node overrides.
 */
function resolveNode() {
  const override = args[args.indexOf("--node") + 1];
  if (args.includes("--node") && override) return override;
  const candidates =
    PLATFORM === "darwin"
      ? ["/opt/homebrew/bin/node", "/usr/local/bin/node"]
      : PLATFORM === "win32"
        ? [path.join(process.env.ProgramFiles ?? "C:\\Program Files", "nodejs", "node.exe")]
        : ["/usr/bin/node", "/usr/local/bin/node", "/snap/bin/node"];
  for (const c of candidates) {
    try {
      const major = Number(execFileSync(c, ["-v"], { encoding: "utf8" }).trim().replace(/^v/, "").split(".")[0]);
      if (major >= 20) return c;
    } catch {
      /* not installed */
    }
  }
  return process.execPath;
}
const NODE = resolveNode();

const serverEnv = RUN_SCRIPT ? { FIGMA_BRIDGE_ENABLE_RUN_SCRIPT: "1" } : {};
const stdioEntry = () => ({ command: NODE, args: [ENTRY], ...(RUN_SCRIPT ? { env: serverEnv } : {}) });

function backup(file) {
  if (existsSync(file) && !DRY) copyFileSync(file, `${file}.bak-figma-unified-${STAMP}`);
}

function readJson(file) {
  if (!existsSync(file)) return {};
  const text = readFileSync(file, "utf8").trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    // VS Code allows comments/trailing commas in mcp.json; strip them conservatively.
    return JSON.parse(text.replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1"));
  }
}

function writeJson(file, data) {
  if (DRY) return;
  mkdirSync(path.dirname(file), { recursive: true });
  backup(file);
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}

/** Generic JSON client: servers live under `key`; `remote` builds the official-server entry. */
function jsonClient(agent, file, key, stdio, remote, { requireDir } = {}) {
  if (ONLY && !ONLY.includes(agent)) return;
  if (requireDir && !existsSync(requireDir)) return log(agent, "skipped", "not installed");
  try {
    const data = readJson(file);
    data[key] ??= {};
    const before = JSON.stringify(data);
    if (UNINSTALL) {
      delete data[key][NAME];
    } else {
      data[key][NAME] = stdio;
      if (OFFICIAL && remote && !data[key][OFFICIAL_NAME] && !Object.values(data[key]).some((s) => JSON.stringify(s).includes("mcp.figma.com"))) {
        data[key][OFFICIAL_NAME] = remote;
      }
    }
    if (JSON.stringify(data) === before) return log(agent, "unchanged", file);
    writeJson(file, data);
    log(agent, UNINSTALL ? "removed" : "configured", file);
  } catch (e) {
    log(agent, "failed", `${file}: ${e.message}`);
  }
}

function claudeCode() {
  const agent = "claude-code";
  if (ONLY && !ONLY.includes(agent)) return;
  const claude = PLATFORM === "win32" ? "claude.cmd" : "claude";
  const run = (cmdArgs) => execFileSync(claude, cmdArgs, { stdio: "pipe", encoding: "utf8" });
  try {
    run(["--version"]);
  } catch {
    return log(agent, "skipped", "claude CLI not found");
  }
  try {
    let existing = "";
    try {
      existing = run(["mcp", "get", NAME]);
    } catch {
      /* not registered */
    }
    if (DRY) return log(agent, "would configure", existing ? "replace user-scope entry" : "add user-scope entry");
    if (existing) {
      try {
        run(["mcp", "remove", NAME, "-s", "user"]);
      } catch {
        /* registered in another scope */
      }
    }
    if (UNINSTALL) return log(agent, existing ? "removed" : "unchanged", "claude mcp (user scope)");
    run(["mcp", "add-json", NAME, JSON.stringify({ type: "stdio", ...stdioEntry() }), "-s", "user"]);
    let officialNote = "";
    if (OFFICIAL) {
      const installed = path.join(HOME, ".claude", "plugins", "installed_plugins.json");
      const hasPlugin = existsSync(installed) && readFileSync(installed, "utf8").includes("figma@claude-plugins-official");
      try {
        if (hasPlugin) {
          run(["plugin", "enable", "figma@claude-plugins-official"]);
          officialNote = "; enabled the official Figma plugin (remote MCP + Figma skills)";
        } else {
          run(["mcp", "add", "--transport", "http", OFFICIAL_NAME, OFFICIAL_URL, "-s", "user"]);
          officialNote = "; added official Figma remote MCP";
        }
      } catch (e) {
        const msg = String(e.stderr || e.stdout || e.message);
        officialNote = /already (enabled|exists)/i.test(msg)
          ? "; official Figma plugin/server already enabled"
          : `; official Figma server not added (${msg.trim().split("\n")[0]})`;
      }
    }
    log(agent, "configured", `claude mcp (user scope)${officialNote}`);
  } catch (e) {
    log(agent, "failed", String(e.stderr || e.message).trim().split("\n")[0]);
  }
}

function codex() {
  const agent = "codex";
  if (ONLY && !ONLY.includes(agent)) return;
  const dir = path.join(HOME, ".codex");
  if (!existsSync(dir)) return log(agent, "skipped", "not installed");
  const file = path.join(dir, "config.toml");
  try {
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    const lines = text.split("\n");
    const out = [];
    let skipping = false;
    for (const line of lines) {
      const header = line.match(/^\s*\[([^\]]+)\]\s*$/);
      if (header) skipping = header[1] === `mcp_servers.${NAME}` || header[1].startsWith(`mcp_servers.${NAME}.`);
      if (!skipping) out.push(line);
    }
    let next = out.join("\n").replace(/\n+$/, "\n");
    if (!UNINSTALL) {
      const q = (s) => JSON.stringify(s);
      next += `\n[mcp_servers.${NAME}]\ncommand = ${q(NODE)}\nargs = [${q(ENTRY)}]\n`;
      if (RUN_SCRIPT) next += `\n[mcp_servers.${NAME}.env]\nFIGMA_BRIDGE_ENABLE_RUN_SCRIPT = "1"\n`;
    }
    if (next === text) return log(agent, "unchanged", file);
    if (!DRY) {
      backup(file);
      writeFileSync(file, next);
    }
    log(agent, UNINSTALL ? "removed" : "configured", `${file} (official remote server: add it in Codex if your version supports remote MCP)`);
  } catch (e) {
    log(agent, "failed", e.message);
  }
}

function hermes() {
  const agent = "hermes";
  if (ONLY && !ONLY.includes(agent)) return;
  const file = path.join(HOME, ".hermes", "config.yaml");
  if (!existsSync(file)) return log(agent, "skipped", "not installed");
  try {
    const text = readFileSync(file, "utf8");
    const lines = text.split("\n");
    // Remove an existing entry (2-space indented key under mcp_servers) and everything nested under it.
    const out = [];
    let inServers = false;
    let skipping = false;
    for (const line of lines) {
      if (/^\S/.test(line)) {
        inServers = /^mcp_servers:\s*$/.test(line);
        skipping = false;
      } else if (inServers && /^ {2}\S/.test(line)) {
        skipping = line.trim() === `${NAME}:`;
      }
      if (!skipping) out.push(line);
    }
    if (!UNINSTALL) {
      let idx = out.findIndex((l) => /^mcp_servers:\s*$/.test(l));
      if (idx === -1) {
        out.push("mcp_servers:");
        idx = out.length - 1;
      }
      const block = [
        `  ${NAME}:`,
        `    command: ${JSON.stringify(NODE)}`,
        "    args:",
        `      - ${JSON.stringify(ENTRY)}`,
        ...(RUN_SCRIPT ? ["    env:", '      FIGMA_BRIDGE_ENABLE_RUN_SCRIPT: "1"'] : []),
        "    enabled: true",
      ];
      out.splice(idx + 1, 0, ...block);
    }
    const next = out.join("\n");
    if (next === text) return log(agent, "unchanged", file);
    if (!DRY) {
      backup(file);
      writeFileSync(file, next);
    }
    log(agent, UNINSTALL ? "removed" : "configured", file);
  } catch (e) {
    log(agent, "failed", e.message);
  }
}

function installSkill(agent, destDir, requireDir) {
  if (ONLY && !ONLY.includes(agent)) return;
  if (!existsSync(requireDir) || !existsSync(SKILL_SRC)) return;
  const dest = path.join(destDir, "SKILL.md");
  if (UNINSTALL) {
    const had = existsSync(dest);
    if (had && !DRY) rmSync(destDir, { recursive: true, force: true });
    return log(`${agent} skill`, had ? "removed" : "unchanged", destDir);
  }
  if (!DRY) {
    mkdirSync(destDir, { recursive: true });
    copyFileSync(SKILL_SRC, dest);
  }
  log(`${agent} skill`, "installed", dest);
}

function savePat() {
  const token = (process.env.FIGMA_PAT ?? "").trim();
  if (!token) {
    log("figma token", "failed", "set FIGMA_PAT in the environment when running with --save-pat");
    return;
  }
  const dir = path.join(HOME, ".figma-mcp-unified");
  const file = path.join(dir, "config.json");
  if (!DRY) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const existing = existsSync(file) ? readJson(file) : {};
    writeFileSync(file, JSON.stringify({ ...existing, figmaPat: token }, null, 2) + "\n", { mode: 0o600 });
    try {
      chmodSync(file, 0o600);
    } catch {
      /* Windows */
    }
  }
  log("figma token", "saved", `${file} (owner-only)`);
}

/**
 * More JSON-configured agents: [agent, config file, servers key, our entry,
 * official remote entry (or null), folder that must exist].
 */
export function extraClients() {
  const ad = appData();
  const vsGlobal = (ext) => path.join(ad, "Code", "User", "globalStorage", ext);
  const env = RUN_SCRIPT ? serverEnv : undefined;
  const zedDir = PLATFORM === "win32" ? path.join(ad, "Zed") : path.join(HOME, ".config", "zed");
  return [
    ["vscode-insiders", path.join(ad, "Code - Insiders", "User", "mcp.json"), "servers", { type: "stdio", ...stdioEntry() }, { type: "http", url: OFFICIAL_URL }, path.join(ad, "Code - Insiders", "User")],
    ["antigravity", path.join(HOME, ".gemini", "antigravity", "mcp_config.json"), "mcpServers", stdioEntry(), { serverUrl: OFFICIAL_URL }, path.join(HOME, ".gemini", "antigravity")],
    ["cline", path.join(vsGlobal("saoudrizwan.claude-dev"), "settings", "cline_mcp_settings.json"), "mcpServers", { ...stdioEntry(), disabled: false }, null, vsGlobal("saoudrizwan.claude-dev")],
    ["roo-code", path.join(vsGlobal("rooveterinaryinc.roo-cline"), "settings", "mcp_settings.json"), "mcpServers", { ...stdioEntry(), disabled: false }, null, vsGlobal("rooveterinaryinc.roo-cline")],
    ["kiro", path.join(HOME, ".kiro", "settings", "mcp.json"), "mcpServers", { ...stdioEntry(), disabled: false }, null, path.join(HOME, ".kiro")],
    ["opencode", path.join(HOME, ".config", "opencode", "opencode.json"), "mcp", { type: "local", command: [NODE, ENTRY], enabled: true, ...(env ? { environment: env } : {}) }, { type: "remote", url: OFFICIAL_URL, enabled: true }, path.join(HOME, ".config", "opencode")],
    ["zed", path.join(zedDir, "settings.json"), "context_servers", { source: "custom", command: NODE, args: [ENTRY], env: env ?? {} }, null, zedDir],
    ["amazon-q", path.join(HOME, ".aws", "amazonq", "mcp.json"), "mcpServers", stdioEntry(), null, path.join(HOME, ".aws", "amazonq")],
    ["lm-studio", path.join(HOME, ".lmstudio", "mcp.json"), "mcpServers", stdioEntry(), null, path.join(HOME, ".lmstudio")],
    ["copilot-cli", path.join(HOME, ".copilot", "mcp-config.json"), "mcpServers", { type: "local", ...stdioEntry(), tools: ["*"] }, null, path.join(HOME, ".copilot")],
    ["qwen-code", path.join(HOME, ".qwen", "settings.json"), "mcpServers", stdioEntry(), { httpUrl: OFFICIAL_URL }, path.join(HOME, ".qwen")],
  ];
}

// ---------------------------------------------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) !== fileURLToPath(import.meta.url)) {
  // Imported (by doctor.mjs): expose helpers only.
} else {
if (!UNINSTALL && !existsSync(ENTRY)) {
  console.error(`Server not built: ${ENTRY} is missing. Run "npm run build" (or "bun run build") in ${ROOT} first.`);
  process.exit(1);
}
if (flag("--save-pat")) savePat();

const ad = appData();
claudeCode();
jsonClient("claude-desktop", path.join(ad, "Claude", "claude_desktop_config.json"), "mcpServers", stdioEntry(), null, { requireDir: path.join(ad, "Claude") });
jsonClient("cursor", path.join(HOME, ".cursor", "mcp.json"), "mcpServers", stdioEntry(), { url: OFFICIAL_URL }, { requireDir: path.join(HOME, ".cursor") });
jsonClient("vscode", path.join(ad, "Code", "User", "mcp.json"), "servers", { type: "stdio", ...stdioEntry() }, { type: "http", url: OFFICIAL_URL }, { requireDir: path.join(ad, "Code", "User") });
jsonClient("windsurf", path.join(HOME, ".codeium", "windsurf", "mcp_config.json"), "mcpServers", stdioEntry(), { serverUrl: OFFICIAL_URL }, { requireDir: path.join(HOME, ".codeium", "windsurf") });
jsonClient("gemini", path.join(HOME, ".gemini", "settings.json"), "mcpServers", stdioEntry(), { httpUrl: OFFICIAL_URL }, { requireDir: path.join(HOME, ".gemini") });
for (const [agent, file, key, entry, remote, dir] of extraClients()) jsonClient(agent, file, key, entry, remote, { requireDir: dir });
codex();
hermes();
installSkill("claude-code", path.join(HOME, ".claude", "skills", "figma-unified"), path.join(HOME, ".claude"));
installSkill("codex", path.join(HOME, ".codex", "skills", "figma-unified"), path.join(HOME, ".codex"));
installSkill("hermes", path.join(HOME, ".hermes", "skills", "design", "figma-unified"), path.join(HOME, ".hermes"));

const width = Math.max(...results.map((r) => r.agent.length));
console.log(`\nfigma-mcp-unified ${UNINSTALL ? "uninstall" : "install"}${DRY ? " (dry run — nothing written)" : ""}\n`);
for (const r of results) console.log(`  ${r.agent.padEnd(width)}  ${r.status.padEnd(12)} ${r.detail}`);
if (!UNINSTALL) {
  console.log(`
Next steps
  1. Figma Desktop → Plugins → Development → Import plugin from manifest… →
     ${MANIFEST}
     then run it in each file you want agents to edit (Plugins → Development → Figma MCP Unified).
     It works in design files, FigJam boards and Slides decks. For Dev Mode, also import
     ${path.join(ROOT, "plugin", "devmode", "manifest.json")} (optional, read-only).
  2. Claude Desktop: add Figma's official server under Settings → Connectors for browser-file edits.
  3. Restart the agents (or reload their MCP servers) so they pick up the change.
  4. Check everything: npm run doctor
  5. Optional: FIGMA_PAT=figd_… node scripts/install.mjs --save-pat   (read browser-only files)`);
}
if (results.some((r) => r.status === "failed")) process.exitCode = 1;
}
