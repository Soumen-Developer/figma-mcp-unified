/** Instructions sent to MCP clients on connect (shown to the agent). */
export const SERVER_INSTRUCTIONS = `# figma-mcp-unified

One server for reading, creating and managing Figma designs from any agent.

## Pick the backend (call figma_status first if unsure)
- **Plugin bridge** (Figma Desktop with the "Figma MCP Unified" plugin running): full read/write, no rate limits. All create_*, set_*, build_screen, design-system and variable tools use it. list_files shows connected files.
- **REST API** (FIGMA_PAT set): read any file the token can see, including files open only in the browser. Pass a Figma URL as fileKey to get_document / get_node / get_screenshot / view_node and it answers from REST when the plugin isn't connected. rest_* tools add comments, versions, components, image export.
- **Figma Desktop Dev Mode MCP** (127.0.0.1:3845): get_code_context gives code-ready context for implementing a design.
- **Official Figma remote MCP** (separate server, usually named "figma", tools like use_figma): use it to EDIT files that are open only in the browser or on Linux, where this plugin cannot run.

## Creating designs
1. Look before you build: list_components, get_local_variables / search_variables, get_local_styles, list_fonts — reuse the file's design system.
2. Build a whole screen in one call with build_screen (preset: desktop, laptop, tablet, iphone, android, mobile-web, ...). Use auto layout (layout.mode) and sizing FILL/HUG rather than absolute x/y; bind colors with fillVariable when tokens exist; use INSTANCE nodes for existing components.
3. Always verify with view_node (it returns an image) and fix what looks wrong with the set_* tools.
4. For responsive work, build each breakpoint as its own frame (desktop, tablet, iphone).

## Managing design systems
lint_design, audit_accessibility, design_system_report, export_tokens (css, scss, tailwind, tailwind4, dtcg, json, ts, swift, dart), import_tokens, variable CRUD (create_variable_collection, create_variable, set_variable, add_mode, ...), create_paint_style / create_text_style, set_description, generate_component_doc, check_design_parity.

## Safety
delete_nodes needs confirm: true. run_script executes arbitrary Plugin API code and is only available when FIGMA_BRIDGE_ENABLE_RUN_SCRIPT=1.
`;
