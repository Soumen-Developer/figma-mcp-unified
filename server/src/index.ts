import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { WebSocketServer, WebSocket } from "ws";
import { z } from "zod";
import { FigmaRestClient } from "./restClient.js";

// ============================================================================
// TYPES
// ============================================================================

interface ConnectedPlugin {
  ws: WebSocket;
  fileKey: string | null;
  fileName: string | null;
  connectedAt: Date;
  pendingCalls: Map<string, { resolve: (v: any) => void; reject: (e: any) => void }>;
}

interface PluginMessage {
  type: "init" | "call" | "call_result" | "call_error" | "event" | "pong";
  id?: string;
  tool?: string;
  args?: any;
  fileKey?: string;
  fileName?: string;
  result?: any;
  error?: string;
  event?: string;
  data?: any;
}

// ============================================================================
// STATE
// ============================================================================

const plugins = new Map<string, ConnectedPlugin>(); // ws -> plugin
const callCounter = { n: 0 };
const WSS_PORT = process.env.FIGMA_MCP_PORT ? parseInt(process.env.FIGMA_MCP_PORT) : 3055;
const FIGMA_PAT = process.env.FIGMA_PAT || null;

const restClient = FIGMA_PAT ? new FigmaRestClient(FIGMA_PAT) : null;

if (restClient) {
  console.error("[figma-mcp-unified] REST API mode enabled (Figma PAT provided)");
} else {
  console.error("[figma-mcp-unified] REST API mode disabled (set FIGMA_PAT env var for browser Figma support)");
}

function nextId(): string {
  return `call_${++callCounter.n}_${Date.now()}`;
}

function getPluginByFileKey(fileKey?: string): ConnectedPlugin | undefined {
  if (!fileKey) {
    // Return first connected plugin
    return plugins.values().next().value;
  }
  for (const p of plugins.values()) {
    if (p.fileKey === fileKey) return p;
  }
  return undefined;
}

function sendToPlugin(plugin: ConnectedPlugin, msg: PluginMessage): void {
  if (plugin.ws.readyState === WebSocket.OPEN) {
    plugin.ws.send(JSON.stringify(msg));
  }
}

function waitForPluginResponse(plugin: ConnectedPlugin, id: string, timeoutMs = 30000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      plugin.pendingCalls.delete(id);
      reject(new Error(`Plugin response timeout for call ${id}`));
    }, timeoutMs);
    plugin.pendingCalls.set(id, { resolve, reject });
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    timer.unref?.();
  });
}

// ============================================================================
// WEBSOCKET SERVER (Figma Plugin connections)
// ============================================================================

const wss = new WebSocketServer({ port: WSS_PORT });
console.error(`[figma-mcp-unified] WebSocket server listening on ws://localhost:${WSS_PORT}`);

wss.on("connection", (ws) => {
  const plugin: ConnectedPlugin = {
    ws,
    fileKey: null,
    fileName: null,
    connectedAt: new Date(),
    pendingCalls: new Map(),
  };
  plugins.set(ws.toString(), plugin);

  ws.on("message", (raw: string | Buffer) => {
    let msg: PluginMessage;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    switch (msg.type) {
      case "init": {
        plugin.fileKey = msg.fileKey ?? null;
        plugin.fileName = msg.fileName ?? null;
        console.error(`[figma-mcp-unified] Plugin connected: ${plugin.fileName ?? "unknown"} (${plugin.fileKey ?? "no-key"})`);
        break;
      }

      case "call_result": {
        const pending = plugin.pendingCalls.get(msg.id ?? "");
        if (pending) {
          plugin.pendingCalls.delete(msg.id ?? "");
          pending.resolve(msg.result);
        }
        break;
      }

      case "call_error": {
        const pending = plugin.pendingCalls.get(msg.id ?? "");
        if (pending) {
          plugin.pendingCalls.delete(msg.id ?? "");
          pending.reject(new Error(msg.error ?? "Plugin error"));
        }
        break;
      }
    }
  });

  ws.on("close", () => {
    // Reject all pending calls
    for (const [, pending] of plugin.pendingCalls) {
      pending.reject(new Error("Plugin disconnected"));
    }
    plugin.pendingCalls.clear();
    plugins.delete(ws.toString());
    console.error(`[figma-mcp-unified] Plugin disconnected: ${plugin.fileName ?? "unknown"}`);
  });

  ws.on("error", () => {
    ws.close();
  });
});

// ============================================================================
// TOOL DEFINITIONS
// ============================================================================

const TOOLS: Tool[] = [
  // --- Read ---
  {
    name: "list_files",
    description: "List all connected Figma files (supports multi-file workflows)",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_document",
    description: "Get the current Figma page document tree",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, includePrototype: { type: "boolean" } },
      additionalProperties: false,
    },
  },
  {
    name: "get_selection",
    description: "Get the currently selected nodes in Figma",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "get_node",
    description: "Get a specific Figma node by ID (colon format, e.g. 4029:12345)",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeId: { type: "string" },
        includePrototype: { type: "boolean" },
      },
      required: ["nodeId"],
      additionalProperties: false,
    },
  },
  {
    name: "get_styles",
    description: "Get all local paint, text, effect, and grid styles",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "get_variable_defs",
    description: "Get all variable collections, modes, and values (design tokens)",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "get_design_context",
    description: "Get a depth-limited tree optimized for understanding design context",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, depth: { type: "number" } },
      additionalProperties: false,
    },
  },
  {
    name: "get_metadata",
    description: "Get file name, pages, and current page info",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "get_screenshot",
    description: "Export nodes as PNG/SVG/JPG/PDF (base64-encoded)",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeId: { type: "string" },
        format: { type: "string", enum: ["png", "svg", "jpg", "pdf"] },
        scale: { type: "number" },
      },
      required: ["nodeId"],
      additionalProperties: false,
    },
  },
  {
    name: "get_prototype_connections",
    description: "Read prototype interactions on a node and its descendants",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" }, nodeId: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "trace_prototype_flow",
    description: "Trace prototype navigation between screens",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" }, startNodeId: { type: "string" } }, additionalProperties: false },
  },

  // --- Design System (Console-style) ---
  {
    name: "figma_audit_design_system_report",
    description: "Design system health score across categories",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "figma_check_design_parity",
    description: "Compare a Figma component against its code implementation",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        componentId: { type: "string" },
        codePath: { type: "string" },
      },
      required: ["componentId"],
      additionalProperties: false,
    },
  },
  {
    name: "figma_audit_component_accessibility",
    description: "Audit component accessibility (WCAG contrast, focus, etc.)",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" }, nodeId: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "figma_export_tokens",
    description: "Export design tokens to CSS, Tailwind, Sass, or JSON",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        format: { type: "string", enum: ["css", "tailwind", "sass", "json", "dart", "swift"] },
      },
      required: ["format"],
      additionalProperties: false,
    },
  },
  {
    name: "figma_import_tokens",
    description: "Import DTCG design tokens into Figma variables",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        tokens: { type: "string" },
      },
      required: ["tokens"],
      additionalProperties: false,
    },
  },
  {
    name: "figma_lint_design",
    description: "Lint design for consistency issues",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" } }, additionalProperties: false },
  },

  // --- Write (Nodes) ---
  {
    name: "create_page",
    description: "Create a new page in the document",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, name: { type: "string" }, switchTo: { type: "boolean" } },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "create_frame",
    description: "Create a new frame",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        parentId: { type: "string" },
        name: { type: "string" },
        width: { type: "number" },
        height: { type: "number" },
      },
      required: ["name", "width", "height"],
      additionalProperties: false,
    },
  },
  {
    name: "create_section",
    description: "Create a section container",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, parentId: { type: "string" }, name: { type: "string" } },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "create_text",
    description: "Create a new text node",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        parentId: { type: "string" },
        characters: { type: "string" },
        fontSize: { type: "number" },
        fontName: { type: "object" },
      },
      required: ["characters"],
      additionalProperties: false,
    },
  },
  {
    name: "create_shape",
    description: "Create a rectangle, ellipse, or line",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        parentId: { type: "string" },
        shape: { type: "string", enum: ["RECTANGLE", "ELLIPSE", "LINE"] },
        width: { type: "number" },
        height: { type: "number" },
      },
      required: ["shape", "width", "height"],
      additionalProperties: false,
    },
  },
  {
    name: "create_sticky",
    description: "Create a sticky note in FigJam",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        parentId: { type: "string" },
        text: { type: "string" },
        color: { type: "string" },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: "create_connector",
    description: "Create a connector between two nodes in FigJam",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        fromNodeId: { type: "string" },
        toNodeId: { type: "string" },
      },
      required: ["fromNodeId", "toNodeId"],
      additionalProperties: false,
    },
  },
  {
    name: "create_image",
    description: "Create an image-backed rectangle from path, URL, or data URI",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        parentId: { type: "string" },
        imageUrl: { type: "string" },
        width: { type: "number" },
        height: { type: "number" },
      },
      required: ["imageUrl"],
      additionalProperties: false,
    },
  },
  {
    name: "create_svg",
    description: "Import raw SVG markup as editable vector layers",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        parentId: { type: "string" },
        svg: { type: "string" },
      },
      required: ["svg"],
      additionalProperties: false,
    },
  },

  // --- Write (Edit) ---
  {
    name: "set_text_content",
    description: "Replace the contents of a text node",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, nodeId: { type: "string" }, characters: { type: "string" } },
      required: ["nodeId", "characters"],
      additionalProperties: false,
    },
  },
  {
    name: "set_text_properties",
    description: "Patch font, size, alignment, color, bounds on text nodes",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeId: { type: "string" },
        fontSize: { type: "number" },
        fontName: { type: "object" },
        textAlignHorizontal: { type: "string" },
        textAlignVertical: { type: "string" },
        fills: { type: "array" },
      },
      required: ["nodeId"],
      additionalProperties: false,
    },
  },
  {
    name: "set_node_properties",
    description: "Patch name, position, size, visibility, opacity, corner radius (single or batch)",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeId: { type: "string" },
        nodeIds: { type: "array", items: { type: "string" } },
        name: { type: "string" },
        x: { type: "number" },
        y: { type: "number" },
        width: { type: "number" },
        height: { type: "number" },
        visible: { type: "boolean" },
        opacity: { type: "number" },
        cornerRadius: { type: "number" },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: "set_node_visibility",
    description: "Show or hide specific nodes",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, nodeId: { type: "string" }, visible: { type: "boolean" } },
      required: ["nodeId", "visible"],
      additionalProperties: false,
    },
  },
  {
    name: "set_solid_fill",
    description: "Replace a node's fill or stroke with a single solid paint",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeId: { type: "string" },
        color: { type: "object" },
        target: { type: "string", enum: ["fill", "stroke"] },
      },
      required: ["nodeId", "color"],
      additionalProperties: false,
    },
  },
  {
    name: "set_gradient_fill",
    description: "Replace a node's fill with a gradient",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeId: { type: "string" },
        gradient: { type: "object" },
        target: { type: "string", enum: ["fill", "stroke"] },
      },
      required: ["nodeId", "gradient"],
      additionalProperties: false,
    },
  },
  {
    name: "set_effects",
    description: "Replace a node's effects list (shadows, blurs)",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, nodeId: { type: "string" }, effects: { type: "array" } },
      required: ["nodeId", "effects"],
      additionalProperties: false,
    },
  },
  {
    name: "set_stroke_properties",
    description: "Patch stroke weight, align, dash, cap, join",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeId: { type: "string" },
        strokeWeight: { type: "number" },
        strokeAlign: { type: "string" },
        strokeCap: { type: "string" },
        strokeJoin: { type: "string" },
        dashPattern: { type: "array", items: { type: "number" } },
      },
      required: ["nodeId"],
      additionalProperties: false,
    },
  },
  {
    name: "set_auto_layout",
    description: "Configure auto-layout direction, padding, gap, alignment, sizing",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeId: { type: "string" },
        direction: { type: "string", enum: ["HORIZONTAL", "VERTICAL", "NONE"] },
        padding: { type: "object" },
        itemSpacing: { type: "number" },
        primaryAxisAlign: { type: "string" },
        counterAxisAlign: { type: "string" },
      },
      required: ["nodeId"],
      additionalProperties: false,
    },
  },
  {
    name: "apply_paint_style",
    description: "Link local Figma Paint Styles to fills or strokes",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeId: { type: "string" },
        nodeIds: { type: "array", items: { type: "string" } },
        styleId: { type: "string" },
        target: { type: "string", enum: ["fill", "stroke"] },
      },
      required: ["nodeId", "styleId"],
      additionalProperties: false,
    },
  },
  {
    name: "create_component_from_node",
    description: "Convert a node into a Component in place",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, nodeId: { type: "string" }, name: { type: "string" } },
      required: ["nodeId"],
      additionalProperties: false,
    },
  },
  {
    name: "combine_as_variants",
    description: "Combine Components into a Component Set (Variants)",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeIds: { type: "array", items: { type: "string" } },
        parentId: { type: "string" },
        gap: { type: "number" },
      },
      required: ["nodeIds"],
      additionalProperties: false,
    },
  },
  {
    name: "duplicate_nodes",
    description: "Duplicate nodes in place",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, nodeIds: { type: "array", items: { type: "string" } } },
      required: ["nodeIds"],
      additionalProperties: false,
    },
  },
  {
    name: "duplicate_with_offset",
    description: "Duplicate nodes and move each by a fixed offset",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeIds: { type: "array", items: { type: "string" } },
        offsetX: { type: "number" },
        offsetY: { type: "number" },
      },
      required: ["nodeIds"],
      additionalProperties: false,
    },
  },
  {
    name: "reparent_nodes",
    description: "Move nodes into another parent",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeIds: { type: "array", items: { type: "string" } },
        parentId: { type: "string" },
      },
      required: ["nodeIds", "parentId"],
      additionalProperties: false,
    },
  },
  {
    name: "group_nodes",
    description: "Wrap nodes in a new group",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, nodeIds: { type: "array", items: { type: "string" } } },
      required: ["nodeIds"],
      additionalProperties: false,
    },
  },
  {
    name: "ungroup_node",
    description: "Ungroup a group or frame",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" }, nodeId: { type: "string" } }, required: ["nodeId"], additionalProperties: false },
  },
  {
    name: "delete_nodes",
    description: "Delete nodes (requires confirm: true)",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        nodeIds: { type: "array", items: { type: "string" } },
        confirm: { type: "boolean" },
      },
      required: ["nodeIds", "confirm"],
      additionalProperties: false,
    },
  },

  // --- Selection & Viewport ---
  {
    name: "set_selection",
    description: "Set page selection to a list of node IDs",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" }, nodeIds: { type: "array", items: { type: "string" } } }, required: ["nodeIds"], additionalProperties: false },
  },
  {
    name: "scroll_and_zoom_into_view",
    description: "Frame viewport around given nodes",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" }, nodeIds: { type: "array", items: { type: "string" } } }, required: ["nodeIds"], additionalProperties: false },
  },

  // --- Prototype ---
  {
    name: "set_reactions",
    description: "Replace prototype interactions on a node",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, nodeId: { type: "string" }, reactions: { type: "array" } },
      required: ["nodeId", "reactions"],
      additionalProperties: false,
    },
  },

  // --- Motion (beta) ---
  {
    name: "get_motion_styles",
    description: "List available animation presets (beta)",
    inputSchema: { type: "object", properties: { fileKey: { type: "string" } }, additionalProperties: false },
  },
  {
    name: "apply_animation_style",
    description: "Apply a preset animation style to a node (beta)",
    inputSchema: {
      type: "object",
      properties: { fileKey: { type: "string" }, nodeId: { type: "string" }, animationId: { type: "string" } },
      required: ["nodeId", "animationId"],
      additionalProperties: false,
    },
  },

  // --- Escape Hatch ---
  {
    name: "run_script",
    description: "Run Plugin API JavaScript in the plugin sandbox (opt-in)",
    inputSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string" },
        script: { type: "string" },
        allowRemove: { type: "boolean" },
      },
      required: ["script"],
      additionalProperties: false,
    },
  },
];

// ============================================================================
// MCP SERVER
// ============================================================================

const server = new Server(
  {
    name: "figma-mcp-unified",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return { tools: TOOLS };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const a = args as any;

  const plugin = getPluginByFileKey(a?.fileKey);
  const readOnlyTools = [
    "list_files", "get_document", "get_selection", "get_node", "get_styles",
    "get_variable_defs", "get_design_context", "get_metadata", "get_screenshot",
    "get_prototype_connections", "trace_prototype_flow", "figma_audit_design_system_report",
    "figma_check_design_parity", "figma_audit_component_accessibility", "figma_export_tokens",
    "figma_lint_design",
  ];

  // --- Try WebSocket plugin first ---
  if (plugin) {
    const id = nextId();
    const callMsg: PluginMessage = { type: "call", id, tool: name, args };
    sendToPlugin(plugin, callMsg);

    try {
      const result = await waitForPluginResponse(plugin, id);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    } catch (err: any) {
      return {
        content: [{ type: "text", text: `Plugin error: ${err.message}` }],
        isError: true,
      };
    }
  }

  // --- Fall back to REST API (read-only, browser Figma) ---
  if (restClient && readOnlyTools.includes(name)) {
    try {
      let result: any;
      const fileKey = a?.fileKey;

      switch (name) {
        case "list_files":
          result = { connected: [], note: "REST mode: use get_document with a fileKey instead" };
          break;
        case "get_document": {
          if (!fileKey) throw new Error("fileKey required");
          result = await restClient.getFile(fileKey);
          break;
        }
        case "get_node": {
          if (!fileKey || !a?.nodeId) throw new Error("fileKey and nodeId required");
          result = await restClient.getNodes(fileKey, [a.nodeId]);
          break;
        }
        case "get_styles": {
          if (!fileKey) throw new Error("fileKey required");
          result = await restClient.getStyles(fileKey);
          break;
        }
        case "get_metadata": {
          if (!fileKey) throw new Error("fileKey required");
          result = await restClient.getFile(fileKey);
          break;
        }
        case "get_screenshot": {
          if (!fileKey || !a?.nodeId) throw new Error("fileKey and nodeId required");
          const imageUrl = await restClient.getImage(fileKey, a.nodeId, a.format || "png", a.scale || 1);
          result = { imageUrl, nodeId: a.nodeId, format: a.format || "png" };
          break;
        }
        case "get_variable_defs": {
          if (!fileKey) throw new Error("fileKey required");
          result = await restClient.getFile(fileKey);
          break;
        }
        default:
          throw new Error(`Tool "${name}" not available in REST mode (read-only). Connect the Figma Desktop plugin for write access.`);
      }

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    } catch (err: any) {
      return {
        content: [{ type: "text", text: `REST API error: ${err.message}` }],
        isError: true,
      };
    }
  }

  // --- No plugin, no REST, or write tool without plugin ---
  if (!plugin && !restClient) {
    return {
      content: [{
        type: "text",
        text: "No Figma connection available.\n\nOption 1 (Desktop, full read/write): Open Figma Desktop, import plugin/manifest.json, run 'Figma MCP Unified' plugin.\nOption 2 (Browser, read-only): Set FIGMA_PAT env var with your Figma Personal Access Token.",
      }],
      isError: true,
    };
  }

  if (!plugin && restClient && !readOnlyTools.includes(name)) {
    return {
      content: [{
        type: "text",
        text: `Tool "${name}" requires the Figma Desktop plugin for write access. REST mode is read-only.\n\nImport plugin/manifest.json in Figma Desktop and run it to enable writes.`,
      }],
      isError: true,
    };
  }

  return {
    content: [{ type: "text", text: `Unknown tool: ${name}` }],
    isError: true,
  };
});

// ============================================================================
// START
// ============================================================================

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[figma-mcp-unified] MCP server started on stdio");
}

main().catch((err) => {
  console.error("[figma-mcp-unified] Fatal error:", err);
  process.exit(1);
});
