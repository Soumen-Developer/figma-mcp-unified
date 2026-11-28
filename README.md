# figma-mcp-unified

One MCP server to **read, create and manage Figma designs from any AI agent** — Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Gemini CLI, Codex, Hermes — on macOS, Windows and Linux, for files open in Figma Desktop or in the browser.

It merges three open-source Figma bridges into a single codebase and adds what none of them had: REST and Figma Desktop backends, a one-call screen builder with web/mobile presets, design-system tools and a one-command installer for every agent.

## How it works

```
                        ┌──────────────────────── figma-mcp-unified (Node, stdio MCP) ───────────────────────┐
 Claude Code / Cursor / │  ~150 tools  ──►  router                                                           │
 Claude Desktop / VS    │                   ├─► Plugin bridge  ── ws://localhost:1995 ──► Figma plugin        │──► Figma Desktop (Mac/Win)
 Code / Windsurf /      │                   ├─► REST API (FIGMA_PAT)  ─────────────────► api.figma.com       │──► any file, incl. browser
 Gemini / Codex / Hermes│                   └─► Dev Mode MCP  ── http://127.0.0.1:3845 ─► Figma Desktop      │──► code-ready context
                        └────────────────────────────────────────────────────────────────────────────────────┘
                        + Figma's official remote MCP (mcp.figma.com) registered alongside for browser-file edits
```

| Backend | Read | Write | Browser files | Needs |
|---|---|---|---|---|
| **Plugin bridge** | ✅ | ✅ full | ❌ (until the plugin is published) | Figma Desktop + plugin running |
| **REST API** | ✅ | comments only | ✅ | `FIGMA_PAT` (rate limits depend on your seat) |
| **Figma Desktop Dev Mode MCP** | ✅ code context | ❌ | ❌ | Figma Desktop, seat with Dev Mode |
| **Official Figma MCP** (`figma`) | ✅ | ✅ (`use_figma`, beta) | ✅ | Figma login (OAuth) |

Several agents can use it at once: the first server becomes the leader that the plugin talks to, the others route through it (leader election from gethopp).

## Quick start

```bash
git clone https://github.com/Soumen-Developer/figma-mcp-unified.git
cd figma-mcp-unified
npm run setup          # install deps, build server + plugin, register in every agent found
```

Then in **Figma Desktop**: *Plugins → Development → Import plugin from manifest…* → `plugin/manifest.json`, and run **Figma MCP Unified** in each file you want agents to work on. Restart your agents.

Optional — read files that are only open in the browser:

```bash
FIGMA_PAT=figd_xxx node scripts/install.mjs --save-pat   # stored in ~/.figma-mcp-unified/config.json (owner-only)
```

Installer options: `--dry-run`, `--only cursor,claude-code`, `--uninstall`, `--no-official` (skip Figma's official server), `--enable-run-script` (allow `run_script`). Every config file is backed up before it changes.

Manual config for any other MCP client:

```json
{ "mcpServers": { "figma-mcp-unified": { "command": "node", "args": ["/path/to/figma-mcp-unified/server/dist/index.js"] } } }
```

## Tools (≈150)

**Start / routing** — `figma_status`, `parse_figma_url`, `list_files`

**Read** — `get_document`, `get_node`, `get_nodes`, `get_children`, `get_selection`, `get_metadata`, `get_layout_tree`, `get_design_context`, `get_styles`, `get_local_styles`, `get_variable_defs`, `get_local_variables`, `search_nodes`, `search_components`, `search_styles`, `search_variables`, `get_prototype_connections`, `trace_prototype_flow`, `get_screenshot`, `save_screenshots`, `view_node` (returns images the agent can see)

**REST (browser files)** — `rest_get_file`, `rest_get_nodes`, `rest_export_images`, `rest_get_components`, `rest_get_styles`, `rest_get_variables`, `rest_get_comments`, `rest_post_comment`, `rest_get_versions`, `rest_list_files`. Read tools such as `get_node` and `view_node` fall back to REST automatically when the plugin isn't connected and you pass a Figma URL.

**Figma Desktop Dev Mode MCP** — `get_code_context`, `desktop_mcp_tools`, `desktop_mcp_call`

**Create** — `build_screen` (whole screen/component from one JSON spec; presets `desktop`, `desktop-hd`, `laptop`, `tablet`, `tablet-landscape`, `mobile-web`, `iphone`, `iphone-pro-max`, `iphone-se`, `android`, `android-compact`, `ipad-mini`, `watch`), `create_frame`, `create_text`, `create_shape`, `create_ellipse`, `create_line`, `create_svg`, `create_image`, `create_section`, `create_page`, `create_component`, `create_component_from_node`, `combine_as_variants`, `create_instance`, `import_html_layers`, `list_fonts`, `list_components`

**Edit** — `set_node_properties`, `set_text_content`, `set_text_properties`, `set_text_style`, `set_fills`, `set_solid_fill`, `set_gradient_fill`, `set_strokes`, `set_stroke_properties`, `set_corner_radius`, `set_effects`, `set_auto_layout`, `set_layout_align`, `set_node_constraints`, `set_size_limits`, `set_clips_content`, `resize_nodes`, `move_nodes`, `set_rotation`, `reorder_node`, `clone_nodes`, `duplicate_nodes`, `duplicate_with_offset`, `group_nodes`, `ungroup_node(s)`, `reparent_nodes`, `move_to_page`, `align_to_grid`, `distribute_*`, `place_below`, `place_right_of`, `fit_to_content`, `swap_instance`, `detach_instance`, `delete_nodes` (needs `confirm: true`), `run_script` (opt-in)

**Design system** — `design_system_report`, `lint_design`, `audit_accessibility`, `export_tokens` (css, scss, tailwind, tailwind4, dtcg, json, ts, swift, dart), `import_tokens`, `create_variable_collection`, `create_variable`, `set_variable`, `unbind_variable`, `set_variable_mode`, `rename_variable`, `delete_variables`, `add_mode` / `rename_mode` / `delete_mode`, `create_paint_style`, `create_text_style`, `apply_style`, `apply_paint_style`, `delete_style`, `set_description`, `generate_component_doc`, `check_design_parity`

**Pages, prototype, motion** — `set_current_page`, `rename_page`, `duplicate_page`, `delete_page`, `set_reactions`, `add_reaction`, `remove_reaction`, `set_flow_starting_point`, animation/keyframe tools (beta)

**FigJam** — stickies, connectors, shapes with text, sections, tables (create, cells, rows/columns), code blocks, link previews

An agent skill (`skills/figma-unified/SKILL.md`) with workflows for reading, building and managing designs is installed for Claude Code and Hermes; every client also receives the same guidance as MCP server instructions.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `FIGMA_PAT` | — | Figma personal access token for the REST backend (or `--save-pat`) |
| `FIGMA_BRIDGE_PORT` | `1995` | WebSocket port shared by the server and plugin (rebuild the plugin with `VITE_FIGMA_BRIDGE_WS` and update `manifest.json` if you change it) |
| `FIGMA_BRIDGE_HOST` | `127.0.0.1` | Set `0.0.0.0` only if the plugin runs on another machine on a trusted network |
| `FIGMA_DESKTOP_MCP_URL` | `http://127.0.0.1:3845/mcp` | Figma Desktop's Dev Mode MCP server |
| `FIGMA_BRIDGE_ENABLE_RUN_SCRIPT` | off | `1` enables `run_script` (arbitrary Plugin API code in the open file) |

## Limits worth knowing

- **Browser Figma can't load a development plugin**, so the bridge writes only through Figma Desktop. For browser-only or Linux editing the installer registers Figma's official remote server; publishing this plugin to the Figma Community (planned) would also make the bridge run in the browser.
- REST limits depend on your Figma seat: Starter plans and View/Collab seats get very few calls per month; Dev/Full seats on paid plans get per-minute limits. The plugin bridge has no limits.
- `get_code_context` needs a Figma seat that includes Dev Mode.
- Accessibility contrast uses solid fills only (images/gradients behind text are approximated).

## Development

```bash
npm run deps && npm run build    # or: bun install / bun run build in server/ and plugin/
npm run smoke                    # start the server, list tools, call figma_status
npm run typecheck
```

Layout: `server/src` (MCP server — `tools.ts` gethopp tools, `unified-tools.ts` new tools, `backends/` REST + Dev Mode MCP, `magic-spells/` ported tools, `tokens.ts` token formats), `plugin/src/main` (plugin — `code.ts`, `unified.ts`, `magic-spells/handlers.js`), `scripts/` (installer, smoke test), `skills/` (agent skill).

## Credits

Built on [gethopp/figma-mcp-bridge](https://github.com/gethopp/figma-mcp-bridge) (MIT) and [magic-spells/figma-mcp-bridge](https://github.com/magic-spells/figma-mcp-bridge) (MIT), with html-figma by Sergei Savelev (MIT). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

MIT © Soumen-Developer and contributors
