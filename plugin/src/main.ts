/// <reference types="@figma/plugin-typings" />

// ============================================================================
// Figma MCP Unified - Plugin Code
// Runs inside Figma Desktop, bridges WebSocket <-> Figma Plugin API
// ============================================================================

const WS_URL = "ws://localhost:3055";
let ws: WebSocket | null = null;
let pendingCalls: Map<string, { resolve: (v: any) => void; reject: (e: any) => void }> = new Map();
let callCounter = 0;
let fileKey: string | null = null;
let fileName: string | null = null;

function log(msg: string) {
  console.log(`[Figma MCP Plugin] ${msg}`);
  try {
    if (parent) {
      parent.postMessage({ pluginMessage: { type: "log", msg } }, "*");
    }
  } catch {}
}

function connect() {
  if (ws && ws.readyState === WebSocket.OPEN) return;
  ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    log("Connected to MCP server");
    updateStatus(true);
  };

  ws.onclose = () => {
    log("Disconnected from MCP server");
    ws = null;
    updateStatus(false);
    setTimeout(connect, 2000);
  };

  ws.onerror = (err) => {
    log("WebSocket error: " + String(err));
  };

  ws.onmessage = (event) => {
    let msg: any;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    switch (msg.type) {
      case "call": {
        handleCall(msg.id, msg.tool, msg.args);
        break;
      }
      case "ping": {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "pong", id: msg.id }));
        }
        break;
      }
    }
  };
}

function updateStatus(connected: boolean) {
  try {
    if (parent) {
      parent.postMessage({ pluginMessage: { type: "status", connected } }, "*");
    }
  } catch {}
}

function sendResult(id: string, result: any) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "call_result", id, result }));
  }
}

function sendError(id: string, error: string) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "call_error", id, error }));
  }
}

async function handleCall(id: string, tool: string, args: any) {
  try {
    fileKey = args?.fileKey ?? fileKey;
    fileName = args?.fileName ?? fileName;

    switch (tool) {
      case "list_files":
        sendResult(id, [{ fileKey, name: fileName || "Connected File" }]);
        break;

      case "get_document": {
        const root = figma.root;
        sendResult(id, serializeNode(root));
        break;
      }

      case "get_selection": {
        const selection = figma.currentPage.selection;
        sendResult(id, selection.map(s => serializeNode(s)));
        break;
      }

      case "get_node": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        if (!node) throw new Error(`Node ${args.nodeId} not found`);
        sendResult(id, serializeNode(node));
        break;
      }

      case "get_styles": {
        const styles = figma.getLocalStyles();
        sendResult(id, styles.map(s => ({ id: s.id, name: s.name, type: s.styleType, key: s.key })));
        break;
      }

      case "get_variable_defs": {
        const collections = figma.variables.getLocalVariableCollections();
        const modes = collections.map(c => ({ id: c.id, name: c.name, modeIds: c.modeIds }));
        const variables = collections.flatMap(c => c.variableIds.map(vid => {
          const v = figma.variables.getVariableById(vid);
          return v ? { id: v.id, name: v.name, key: v.key, collectionId: c.id, valuesByMode: v.valuesByMode } : null;
        }).filter(Boolean));
        sendResult(id, { collections, modes, variables });
        break;
      }

      case "get_design_context": {
        const depth = args?.depth ?? 3;
        const page = figma.currentPage;
        sendResult(id, serializeNode(page, depth));
        break;
      }

      case "get_metadata": {
        sendResult(id, {
          fileKey,
          fileName,
          pageCount: figma.root.children.length,
          currentPage: figma.currentPage.name,
          currentPageId: figma.currentPage.id,
        });
        break;
      }

      case "get_screenshot": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        if (!node) throw new Error(`Node ${args.nodeId} not found`);
        const format = args.format || "png";
        const scale = args.scale || 1;

        if (format === "png" || format === "jpg") {
          const img = node.exportAsync({ format, constraint: { type: "SCALE", value: scale } });
          const bytes = await img;
          const base64 = arrayBufferToBase64(bytes);
          sendResult(id, { base64, format, nodeId: args.nodeId });
        } else if (format === "svg") {
          const svg = await node.exportAsync({ format: "SVG" });
          const base64 = arrayBufferToBase64(svg);
          sendResult(id, { base64, format: "svg", nodeId: args.nodeId });
        } else if (format === "pdf") {
          const pdf = await node.exportAsync({ format: "PDF" });
          const base64 = arrayBufferToBase64(pdf);
          sendResult(id, { base64, format: "pdf", nodeId: args.nodeId });
        }
        break;
      }

      case "create_page": {
        const page = figma.createPage();
        page.name = args.name || "New Page";
        if (args.switchTo) figma.currentPage = page;
        sendResult(id, { pageId: page.id, name: page.name });
        break;
      }

      case "create_frame": {
        const frame = figma.createFrame();
        frame.name = args.name || "Frame";
        frame.resize(args.width, args.height);
        if (args.parentId) {
          const parent = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.parentId) : figma.getNodeById(args.parentId);
          parent.appendChild(frame);
        } else {
          figma.currentPage.appendChild(frame);
        }
        sendResult(id, { nodeId: frame.id, name: frame.name });
        break;
      }

      case "create_section": {
        const section = figma.createSection();
        section.name = args.name || "Section";
        if (args.parentId) {
          const parent = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.parentId) : figma.getNodeById(args.parentId);
          parent.appendChild(section);
        } else {
          figma.currentPage.appendChild(section);
        }
        sendResult(id, { nodeId: section.id, name: section.name });
        break;
      }

      case "create_text": {
        const text = figma.createText();
        text.characters = args.characters || "";
        if (args.fontSize) text.fontSize = args.fontSize;
        if (args.parentId) {
          const parent = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.parentId) : figma.getNodeById(args.parentId);
          parent.appendChild(text);
        } else {
          figma.currentPage.appendChild(text);
        }
        sendResult(id, { nodeId: text.id, characters: text.characters });
        break;
      }

      case "create_shape": {
        let shape: BaseNode;
        if (args.shape === "RECTANGLE") shape = figma.createRectangle();
        else if (args.shape === "ELLIPSE") shape = figma.createEllipse();
        else if (args.shape === "LINE") shape = figma.createLine();
        else throw new Error(`Unknown shape: ${args.shape}`);

        shape.resize(args.width, args.height);
        if (args.parentId) {
          const parent = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.parentId) : figma.getNodeById(args.parentId);
          parent.appendChild(shape);
        } else {
          figma.currentPage.appendChild(shape);
        }
        sendResult(id, { nodeId: shape.id, type: shape.type });
        break;
      }

      case "create_sticky": {
        const sticky = figma.createSticky();
        sticky.characters = args.text || "";
        if (args.color) sticky.fills = [{ type: "SOLID", color: hexToRgb(args.color) }];
        if (args.parentId) {
          const parent = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.parentId) : figma.getNodeById(args.parentId);
          parent.appendChild(sticky);
        } else {
          figma.currentPage.appendChild(sticky);
        }
        sendResult(id, { nodeId: sticky.id, text: sticky.characters });
        break;
      }

      case "create_connector": {
        const from = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.fromNodeId) : figma.getNodeById(args.fromNodeId);
        const to = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.toNodeId) : figma.getNodeById(args.toNodeId);
        const connector = figma.createConnector();
        connector.endpoints = [
          { node: from, magnet: "CENTER" },
          { node: to, magnet: "CENTER" },
        ];
        sendResult(id, { nodeId: connector.id });
        break;
      }

      case "create_image": {
        // Create a rectangle with image fill
        const rect = figma.createRectangle();
        rect.resize(args.width || 100, args.height || 100);
        // Note: Image fills require async image loading; simplified here
        if (args.parentId) {
          const parent = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.parentId) : figma.getNodeById(args.parentId);
          parent.appendChild(rect);
        } else {
          figma.currentPage.appendChild(rect);
        }
        sendResult(id, { nodeId: rect.id, note: "Image URL loading requires additional async handling" });
        break;
      }

      case "create_svg": {
        const nodes = figma.createNodeFromSvg(args.svg);
        const root = nodes[0] ?? nodes;
        if (args.parentId) {
          const parent = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.parentId) : figma.getNodeById(args.parentId);
          parent.appendChild(root);
        } else {
          figma.currentPage.appendChild(root);
        }
        sendResult(id, { nodeId: root.id, count: nodes.length });
        break;
      }

      case "set_text_content": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        if (node.type === "TEXT" || node.type === "STICKY" || (node as any).characters !== undefined) {
          (node as any).characters = args.characters;
        } else if ("characters" in node) {
          (node as any).characters = args.characters;
        } else {
          throw new Error("Node does not support text content");
        }
        sendResult(id, { nodeId: args.nodeId, characters: args.characters });
        break;
      }

      case "set_text_properties": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        if (args.fontSize) (node as any).fontSize = args.fontSize;
        if (args.textAlignHorizontal) (node as any).textAlignHorizontal = args.textAlignHorizontal;
        if (args.textAlignVertical) (node as any).textAlignVertical = args.textAlignVertical;
        if (args.fills) node.fills = args.fills;
        sendResult(id, { nodeId: args.nodeId });
        break;
      }

      case "set_node_properties": {
        const nodeIds = args.nodeIds ? args.nodeIds : [args.nodeId];
        for (const nid of nodeIds) {
          const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(nid) : figma.getNodeById(nid);
          if (!node) continue;
          if (args.name !== undefined) node.name = args.name;
          if (args.x !== undefined) node.x = args.x;
          if (args.y !== undefined) node.y = args.y;
          if (args.width !== undefined) node.resize(args.width, node.height);
          if (args.height !== undefined) node.resize(node.width, args.height);
          if (args.visible !== undefined) (node as any).visible = args.visible;
          if (args.opacity !== undefined) node.opacity = args.opacity;
          if (args.cornerRadius !== undefined) (node as any).cornerRadius = args.cornerRadius;
        }
        sendResult(id, { nodeIds, updated: nodeIds.length });
        break;
      }

      case "set_node_visibility": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        (node as any).visible = args.visible;
        sendResult(id, { nodeId: args.nodeId, visible: args.visible });
        break;
      }

      case "set_solid_fill": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        const paint = { type: "SOLID", color: args.color };
        if (args.target === "stroke") node.strokes = [paint];
        else node.fills = [paint];
        sendResult(id, { nodeId: args.nodeId, target: args.target || "fill" });
        break;
      }

      case "set_gradient_fill": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        if (args.target === "stroke") node.strokes = [args.gradient];
        else node.fills = [args.gradient];
        sendResult(id, { nodeId: args.nodeId, target: args.target || "fill" });
        break;
      }

      case "set_effects": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        node.effects = args.effects;
        sendResult(id, { nodeId: args.nodeId });
        break;
      }

      case "set_stroke_properties": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        if (args.strokeWeight !== undefined) node.strokeWeight = args.strokeWeight;
        if (args.strokeAlign) node.strokeAlign = args.strokeAlign;
        if (args.strokeCap) node.strokeCap = args.strokeCap;
        if (args.strokeJoin) node.strokeJoin = args.strokeJoin;
        if (args.dashPattern) node.dashPattern = args.dashPattern;
        sendResult(id, { nodeId: args.nodeId });
        break;
      }

      case "set_auto_layout": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        if (args.direction === "NONE") {
          node.layoutMode = "NONE";
        } else {
          node.layoutMode = args.direction;
          if (args.itemSpacing !== undefined) node.itemSpacing = args.itemSpacing;
          if (args.padding) {
            if (args.padding.left !== undefined) node.paddingLeft = args.padding.left;
            if (args.padding.right !== undefined) node.paddingRight = args.padding.right;
            if (args.padding.top !== undefined) node.paddingTop = args.padding.top;
            if (args.padding.bottom !== undefined) node.paddingBottom = args.padding.bottom;
          }
          if (args.primaryAxisAlign) node.primaryAxisAlignItems = args.primaryAxisAlign;
          if (args.counterAxisAlign) node.counterAxisAlignItems = args.counterAxisAlign;
        }
        sendResult(id, { nodeId: args.nodeId, layoutMode: node.layoutMode });
        break;
      }

      case "apply_paint_style": {
        const nodeIds = args.nodeIds ? args.nodeIds : [args.nodeId];
        for (const nid of nodeIds) {
          const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(nid) : figma.getNodeById(nid);
          const style = figma.getStyleByIdAsync ? await figma.getStyleByIdAsync(args.styleId) : figma.getStyleById(args.styleId);
          if (args.target === "stroke") node.strokeStyleId = style.id;
          else node.fillStyleId = style.id;
        }
        sendResult(id, { nodeIds, styleId: args.styleId, target: args.target || "fill" });
        break;
      }

      case "create_component_from_node": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        const comp = node.createComponent();
        if (args.name) comp.name = args.name;
        sendResult(id, { nodeId: comp.id, oldId: args.nodeId });
        break;
      }

      case "combine_as_variants": {
        const components = await Promise.all(args.nodeIds.map((nid: string) =>
          figma.getNodeByIdAsync ? figma.getNodeByIdAsync(nid) : figma.getNodeById(nid)
        ));
        const compSet = figma.createComponentSet();
        compSet.name = "Component Set";
        const parent = args.parentId
          ? (figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.parentId) : figma.getNodeById(args.parentId))
          : components[0]?.parent;
        parent?.appendChild(compSet);
        for (const comp of components) {
          compSet.appendChild(comp);
        }
        sendResult(id, { setId: compSet.id, variantIds: components.map(c => c.id) });
        break;
      }

      case "duplicate_nodes": {
        const nodeIds = args.nodeIds;
        const duplicated: any[] = [];
        for (const nid of nodeIds) {
          const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(nid) : figma.getNodeById(nid);
          const clone = node.clone();
          duplicated.push({ nodeId: clone.id, originalId: nid });
        }
        sendResult(id, { duplicated });
        break;
      }

      case "duplicate_with_offset": {
        const nodeIds = args.nodeIds;
        const offsetX = args.offsetX || 0;
        const offsetY = args.offsetY || 0;
        const duplicated: any[] = [];
        for (const nid of nodeIds) {
          const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(nid) : figma.getNodeById(nid);
          const clone = node.clone();
          clone.x = (clone.x || 0) + offsetX;
          clone.y = (clone.y || 0) + offsetY;
          duplicated.push({ nodeId: clone.id, originalId: nid });
        }
        sendResult(id, { duplicated });
        break;
      }

      case "reparent_nodes": {
        const parent = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.parentId) : figma.getNodeById(args.parentId);
        const moved: any[] = [];
        for (const nid of args.nodeIds) {
          const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(nid) : figma.getNodeById(nid);
          parent.appendChild(node);
          moved.push({ nodeId: nid, newParentId: args.parentId });
        }
        sendResult(id, { moved });
        break;
      }

      case "group_nodes": {
        const group = figma.group(args.nodeIds, figma.currentPage);
        sendResult(id, { nodeId: group.id });
        break;
      }

      case "ungroup_node": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        if ("children" in node) {
          const parent = node.parent;
          for (const child of node.children) parent.appendChild(child);
          node.remove();
        }
        sendResult(id, { nodeId: args.nodeId, ungrouped: true });
        break;
      }

      case "delete_nodes": {
        if (!args.confirm) throw new Error("confirm: true required to delete nodes");
        for (const nid of args.nodeIds) {
          const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(nid) : figma.getNodeById(nid);
          node.remove();
        }
        sendResult(id, { deleted: args.nodeIds.length });
        break;
      }

      case "set_selection": {
        const nodes = await Promise.all(args.nodeIds.map((nid: string) =>
          figma.getNodeByIdAsync ? figma.getNodeByIdAsync(nid) : figma.getNodeById(nid)
        ));
        figma.currentPage.selection = nodes.filter(Boolean);
        sendResult(id, { selected: args.nodeIds.length });
        break;
      }

      case "scroll_and_zoom_into_view": {
        const nodes = await Promise.all(args.nodeIds.map((nid: string) =>
          figma.getNodeByIdAsync ? figma.getNodeByIdAsync(nid) : figma.getNodeById(nid)
        ));
        figma.viewport.scrollAndZoomIntoView(nodes.filter(Boolean));
        sendResult(id, { framed: args.nodeIds.length });
        break;
      }

      case "set_reactions": {
        const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(args.nodeId) : figma.getNodeById(args.nodeId);
        node.setReactions(args.reactions);
        sendResult(id, { nodeId: args.nodeId, reactions: args.reactions.length });
        break;
      }

      case "get_motion_styles": {
        sendResult(id, { presets: [], note: "Motion styles available via run_script" });
        break;
      }

      case "apply_animation_style": {
        sendResult(id, { nodeId: args.nodeId, animationId: args.animationId, note: "Use run_script for animation" });
        break;
      }

      case "run_script": {
        if (!args.allowRemove && args.script.includes(".remove()")) {
          throw new Error("Script calls .remove() without allowRemove: true");
        }
        const fn = new Function("figma", `return (async () => { ${args.script} })()`);
        const result = await fn(figma);
        sendResult(id, result);
        break;
      }

      default:
        throw new Error(`Unknown tool: ${tool}`);
    }
  } catch (err: any) {
    sendError(id, err.message || String(err));
  }
}

function serializeNode(node: BaseNode, depth: number = 3, currentDepth: number = 0): any {
  if (currentDepth > depth) return { id: node.id, name: node.name, type: node.type, truncated: true };

  const base: any = {
    id: node.id,
    name: node.name,
    type: node.type,
    visible: (node as any).visible,
    opacity: node.opacity,
  };

  if ("absoluteBoundingBox" in node) base.absoluteBoundingBox = node.absoluteBoundingBox;
  if ("fills" in node) base.fills = node.fills;
  if ("strokes" in node) base.strokes = node.strokes;
  if ("characters" in node) base.characters = node.characters;
  if ("fontSize" in node) base.fontSize = node.fontSize;
  if ("layoutMode" in node) base.layoutMode = node.layoutMode;
  if ("itemSpacing" in node) base.itemSpacing = node.itemSpacing;

  if ("children" in node && currentDepth < depth) {
    base.children = node.children.map((c: BaseNode) => serializeNode(c, depth, currentDepth + 1));
  }

  return base;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const c = hex.replace("#", "");
  return {
    r: parseInt(c.substring(0, 2), 16) / 255,
    g: parseInt(c.substring(2, 4), 16) / 255,
    b: parseInt(c.substring(4, 6), 16) / 255,
  };
}

// Connect on startup
connect();
