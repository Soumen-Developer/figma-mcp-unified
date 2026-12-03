/**
 * Mounts the toolkit tools (server/src/toolkit) on this server.
 *
 * Their handlers expect a bridge with sendCommand(command, payload); this
 * adapter routes those commands over the leader/follower bridge as
 * "tk:<command>" requests, which the plugin forwards to its toolkit command
 * handlers. Only tools the core set lacks (or does in a weaker form) are
 * exposed, with the "figma_" prefix dropped.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Node } from "./node.js";
import { registerTools as registerToolkitTools } from "./toolkit/index.js";

/** Toolkit tool name → name exposed here. Anything not listed is not registered. */
export const TOOLKIT_TOOLS: Record<string, string> = {
  // Query / navigation
  figma_get_nodes: "get_nodes",
  figma_get_children: "get_children",
  figma_set_current_page: "set_current_page",
  figma_search_nodes: "search_nodes",
  figma_search_components: "search_components",
  figma_search_styles: "search_styles",
  figma_search_variables: "search_variables",
  figma_get_local_styles: "get_local_styles",
  figma_get_local_variables: "get_local_variables",
  // Geometry / layout
  figma_set_fills: "set_fills",
  figma_set_strokes: "set_strokes",
  figma_set_corner_radius: "set_corner_radius",
  figma_resize_nodes: "resize_nodes",
  figma_move_nodes: "move_nodes",
  figma_set_rotation: "set_rotation",
  figma_set_size_limits: "set_size_limits",
  figma_set_clips_content: "set_clips_content",
  figma_set_layout_align: "set_layout_align",
  figma_reorder_node: "reorder_node",
  figma_clone_nodes: "clone_nodes",
  figma_ungroup_nodes: "ungroup_nodes",
  figma_move_to_page: "move_to_page",
  figma_create_ellipse: "create_ellipse",
  figma_create_line: "create_line",
  figma_create_polygon: "create_polygon",
  figma_create_vector: "create_vector",
  figma_boolean_operation: "boolean_operation",
  figma_set_blend_mode: "set_blend_mode",
  figma_set_layout_grids: "set_layout_grids",
  // Components / instances / styles
  figma_create_component: "create_component",
  figma_detach_instance: "detach_instance",
  figma_swap_instance: "swap_instance",
  figma_apply_style: "apply_style",
  figma_set_text_style: "set_text_style",
  figma_create_paint_style: "create_paint_style",
  figma_create_text_style: "create_text_style",
  figma_delete_style: "delete_style",
  // Variables
  figma_set_variable: "set_variable",
  figma_unbind_variable: "unbind_variable",
  figma_set_variable_mode: "set_variable_mode",
  figma_create_variable_collection: "create_variable_collection",
  figma_create_variable: "create_variable",
  figma_rename_variable: "rename_variable",
  figma_delete_variables: "delete_variables",
  figma_delete_variable_collection: "delete_variable_collection",
  figma_rename_variable_collection: "rename_variable_collection",
  figma_rename_mode: "rename_mode",
  figma_add_mode: "add_mode",
  figma_delete_mode: "delete_mode",
  // Pages / prototype
  figma_rename_page: "rename_page",
  figma_delete_page: "delete_page",
  figma_duplicate_page: "duplicate_page",
  figma_reorder_page: "reorder_page",
  figma_set_flow_starting_point: "set_flow_starting_point",
  figma_add_reaction: "add_reaction",
  figma_remove_reaction: "remove_reaction",
  // FigJam
  figma_set_sticky: "set_sticky",
  figma_set_shape_type: "set_shape_type",
  figma_set_connector: "set_connector",
  figma_set_section: "set_section",
  figma_create_table: "create_table",
  figma_set_table_cell: "set_table_cell",
  figma_insert_table_row: "insert_table_row",
  figma_insert_table_column: "insert_table_column",
  figma_remove_table_row: "remove_table_row",
  figma_remove_table_column: "remove_table_column",
  figma_resize_table_row: "resize_table_row",
  figma_resize_table_column: "resize_table_column",
  figma_move_table_row: "move_table_row",
  figma_move_table_column: "move_table_column",
  figma_create_code_block: "create_code_block",
  figma_set_code_block: "set_code_block",
  figma_create_link_preview: "create_link_preview",
};

/** Toolkit names that map to a core tool, for rewriting cross-references in descriptions. */
const CORE_ALIASES: Record<string, string> = {
  figma_set_text: "set_text_content",
  figma_get_reactions: "get_prototype_connections",
  figma_create_connector: "create_connector",
  figma_create_frame: "create_frame",
  figma_create_text: "create_text",
  figma_create_rectangle: "create_shape",
  figma_create_instance: "create_instance",
  figma_create_page: "create_page",
  figma_create_section: "create_section",
  figma_create_sticky: "create_sticky",
  figma_create_shape_with_text: "create_shape_with_text",
  figma_delete_nodes: "delete_nodes",
  figma_group_nodes: "group_nodes",
  figma_reparent_nodes: "reparent_nodes",
  figma_set_auto_layout: "set_auto_layout",
  figma_set_effects: "set_effects",
  figma_set_constraints: "set_node_constraints",
  figma_set_selection: "set_selection",
  figma_set_visible: "set_node_visibility",
  figma_set_opacity: "set_node_properties",
  figma_rename_node: "set_node_properties",
  figma_zoom_to_node: "scroll_and_zoom_into_view",
  figma_export_node: "save_screenshots",
  figma_list_pages: "get_metadata",
  figma_get_context: "get_metadata",
  figma_server_info: "figma_status",
  figma_combine_as_variants: "combine_as_variants",
};

const fileKeyField = z
  .string()
  .optional()
  .describe("Connected file key (see list_files) or a Figma URL. Required when several files are connected.");

type Handler = (args: Record<string, unknown>, extra: unknown) => Promise<unknown>;

export function registerToolkitAdapter(server: McpServer, node: Node, port: number): string[] {
  const store = new AsyncLocalStorage<{ fileKey?: string }>();
  const registered: string[] = [];

  const bridge = {
    port,
    // Let the real call report "No plugin connected" with the unified hint.
    isConnected: () => true,
    getDocumentInfo: () => null,
    async sendCommand(command: string, payload: Record<string, unknown> = {}) {
      const resp = await node.sendWithParams(`tk:${command}`, undefined, payload, store.getStore()?.fileKey);
      if (resp.error) {
        const err = new Error(resp.error) as Error & { code?: string };
        err.code = resp.error.match(/^([A-Z][A-Z_]+):/)?.[1] ?? "OPERATION_FAILED";
        throw err;
      }
      return resp.data;
    },
  };

  const proxy = {
    tool(name: string, description: string, ...rest: unknown[]) {
      const exposed = TOOLKIT_TOOLS[name];
      if (!exposed) return;
      const handler = rest[rest.length - 1] as Handler;
      const shape = (rest.length > 1 ? rest[0] : {}) as Record<string, z.ZodTypeAny>;
      const desc = description.replace(/\bfigma_([a-z_]+)/g, (m, n: string) => TOOLKIT_TOOLS[`figma_${n}`] ?? CORE_ALIASES[`figma_${n}`] ?? n);
      server.tool(exposed, desc, { ...shape, fileKey: fileKeyField }, (async (args: Record<string, unknown>, extra: unknown) => {
        const { fileKey, ...toolArgs } = args;
        return store.run({ fileKey: fileKey as string | undefined }, () => handler(toolArgs, extra));
      }) as never);
      registered.push(exposed);
    },
  };

  registerToolkitTools(proxy, bridge);
  return registered;
}
