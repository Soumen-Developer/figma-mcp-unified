---
name: figma-unified
description: Read, create and manage Figma designs through the figma-mcp-unified MCP server (plus Figma's official server for browser-only files). Use when the user wants to get a design from Figma, build or edit screens/components in Figma (web or mobile app layouts), manage a design system (tokens, variables, styles, components), audit designs for consistency or accessibility, or turn a Figma design into code.
---

# Figma, all in one

The `figma-mcp-unified` server exposes ~150 tools over four backends. Pick the right one, reuse the file's design system, and always look at what you built.

## 1. Orient (every session)

Call `figma_status`. It tells you:

| Backend | When it's available | Use it for |
|---|---|---|
| Plugin bridge | Figma Desktop file with the **Figma MCP Unified** plugin running (`list_files`) | Everything: reads, creates, edits, design-system work. No rate limits. |
| REST API | `FIGMA_PAT` configured | Reading any file — including ones open only in the browser. Comments, versions, image export. |
| Figma Desktop Dev Mode MCP | Figma Desktop with Dev Mode MCP enabled (needs a seat with Dev Mode) | `get_code_context` when writing UI code from a design. |
| Official Figma MCP (`figma` server, `use_figma`) | Registered separately | **Editing** files that are open only in the browser or on Linux. |

If the user gives a Figma URL, `parse_figma_url` splits it into `fileKey` + `nodeId`. Any tool's `fileKey` also accepts the URL directly.

## 2. Get a design from Figma

- Structure: `get_metadata` (pages) → `get_nodes` / `get_children` (compact, one level) → `get_node` (full subtree, can be large).
- Find things: `search_nodes`, `search_components`, `search_styles`, `search_variables`.
- Tokens: `get_variable_defs`, `get_local_variables`, `export_tokens` (css, scss, tailwind, tailwind4, dtcg, json, ts, swift, dart).
- Visual: `view_node` returns real images — use it instead of guessing from JSON.
- For implementation: `get_code_context` (Dev Mode MCP) or `get_design_context` (bridge), then write code that uses the project's own components and tokens.
- Browser-only file and no plugin: pass the URL as `fileKey` to `get_document` / `get_node` / `view_node`, or use `rest_*` tools.

## 3. Create designs

1. **Inventory first.** `list_components`, `get_local_variables` / `search_variables`, `get_local_styles`, `list_fonts`. Reuse what exists — instances of real components, colors bound to variables (`fillVariable`), text styles (`textStyle`).
2. **Build in one call** with `build_screen`. Choose a `preset`: web → `desktop` (1440), `laptop`, `tablet`, `mobile-web`; app → `iphone` (393×852), `iphone-pro-max`, `android` (412×917), `ipad-mini`, `watch`.
3. **Use auto layout everywhere**: `layout: {mode: "VERTICAL", gap: 16, padding: [24, 20]}` and `sizing: {horizontal: "FILL"}` for children that stretch. Avoid absolute x/y except for overlays (`absolute: true`).
4. **Verify**: `view_node` on the returned `rootId`. Fix with `set_*` tools, `set_auto_layout`, `set_text_properties`, or rebuild a section with `build_screen` + `parentId`.
5. **Check quality**: `lint_design` and `audit_accessibility` on the new frame; fix what they report.
6. **Responsive**: build separate frames per breakpoint (e.g. desktop + tablet + iphone) side by side; keep content identical, change layout.

Example spec (mobile login):

```json
{
  "preset": "iphone",
  "spec": {
    "name": "Login", "fill": "#FFFFFF",
    "layout": { "mode": "VERTICAL", "gap": 24, "padding": [64, 24], "align": "MIN" },
    "children": [
      { "type": "TEXT", "text": "Welcome back", "fontSize": 28, "fontWeight": 700, "sizing": { "horizontal": "FILL" } },
      { "type": "TEXT", "text": "Sign in to continue", "fontSize": 16, "color": "#6B7280", "sizing": { "horizontal": "FILL" } },
      { "name": "Email", "layout": { "mode": "HORIZONTAL", "padding": [14, 16] }, "stroke": "#D1D5DB", "radius": 12,
        "sizing": { "horizontal": "FILL" }, "children": [ { "type": "TEXT", "text": "you@example.com", "color": "#9CA3AF", "fontSize": 16 } ] },
      { "name": "Sign in button", "layout": { "mode": "HORIZONTAL", "padding": [16, 24], "align": "CENTER", "crossAlign": "CENTER" },
        "fill": "#2563EB", "radius": 12, "height": 52, "sizing": { "horizontal": "FILL" },
        "children": [ { "type": "TEXT", "text": "Sign in", "color": "#FFFFFF", "fontWeight": 600, "fontSize": 16 } ] }
    ]
  }
}
```

### Design defaults when the file has no system

- Spacing on a 4/8 px scale (4, 8, 12, 16, 24, 32, 48, 64). Type scale 12/14/16/20/24/32/40.
- Body text ≥ 14 px (16 on mobile); contrast ≥ 4.5:1 for body text, 3:1 for large text.
- Touch targets ≥ 44×44 (iOS) / 48×48 (Android).
- Name every layer for its role ("Header", "Primary button"), not "Frame 12".

## 4. Manage the design system

- Health: `design_system_report` (score + top fixes), `lint_design`, `audit_accessibility`.
- Tokens: `import_tokens` (DTCG or flat JSON, multiple modes) / `export_tokens`; fine-grained `create_variable_collection`, `create_variable`, `set_variable` (set value or bind to a node/style), `add_mode`, `rename_variable`, `delete_variables`, `set_variable_mode`.
- Styles: `create_paint_style`, `create_text_style`, `apply_style`, `delete_style`.
- Components: `create_component_from_node`, `combine_as_variants`, `create_instance`, `swap_instance`, `detach_instance`, `set_description`, `generate_component_doc`, `check_design_parity` (Figma props vs a React/TS component).

## 5. Rules

- Never delete without the user asking; `delete_nodes` needs `confirm: true`.
- Make changes in small, verifiable steps and look at the result (`view_node`) before saying it's done.
- Tell the user which backend you used, and when a capability needs something they must do (run the plugin, set FIGMA_PAT, a Figma seat with Dev Mode).
