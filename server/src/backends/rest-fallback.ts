/**
 * When no plugin is connected, answers the read-only bridge requests from the
 * Figma REST API instead, so the same tools (get_document, get_node, ...) also
 * work for files open only in the browser. Needs FIGMA_PAT and a fileKey/URL.
 */
import type { BridgeResponse } from "../types.js";
import { getRestClient, pruneTree, resolveFileRef } from "./rest.js";

export const REST_FALLBACK_TYPES = new Set([
  "get_document",
  "get_node",
  "get_metadata",
  "get_styles",
  "get_screenshot",
  "get_variable_defs",
  "get_design_context",
]);

export function isNoPluginError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /No plugin connected|Plugin not connected|Bridge closed/i.test(msg);
}

export async function restFallback(
  requestType: string,
  nodeIds: string[] | undefined,
  params: Record<string, unknown> | undefined,
  fileRef: string | undefined
): Promise<BridgeResponse | undefined> {
  if (!REST_FALLBACK_TYPES.has(requestType)) return undefined;
  const rest = getRestClient();
  if (!rest || !fileRef) return undefined;

  const { fileKey, nodeId: urlNodeId } = resolveFileRef(fileRef);
  const ids = nodeIds?.length ? nodeIds : urlNodeId ? [urlNodeId] : [];
  const base = { type: requestType, requestId: "rest" };
  const depth = typeof params?.depth === "number" ? (params.depth as number) : undefined;

  switch (requestType) {
    case "get_metadata": {
      const file = await rest.getFile(fileKey, { depth: 1 });
      const doc = file.document as { children?: Array<{ id: string; name: string }> };
      return {
        ...base,
        data: {
          source: "rest",
          fileKey,
          fileName: file.name,
          lastModified: file.lastModified,
          version: file.version,
          editorType: file.editorType,
          pages: (doc.children ?? []).map((p) => ({ id: p.id, name: p.name })),
        },
      };
    }
    case "get_document": {
      const file = await rest.getFile(fileKey, { depth: depth ?? 3 });
      return {
        ...base,
        data: { source: "rest", fileKey, fileName: file.name, document: file.document },
      };
    }
    case "get_node":
    case "get_design_context": {
      if (!ids.length) throw new Error("REST fallback needs a nodeId (or a URL with ?node-id=).");
      const res = await rest.getNodes(fileKey, ids, { depth });
      const nodes = res.nodes as Record<string, { document: unknown } | null>;
      const out: Record<string, unknown> = {};
      for (const [id, n] of Object.entries(nodes)) {
        out[id] = n ? pruneTree(n.document, depth ?? 6) : null;
      }
      return { ...base, data: { source: "rest", fileKey, nodes: out } };
    }
    case "get_styles": {
      const res = await rest.getStyles(fileKey);
      return { ...base, data: { source: "rest", fileKey, ...res } };
    }
    case "get_variable_defs": {
      const res = await rest.getLocalVariables(fileKey);
      return { ...base, data: { source: "rest", fileKey, ...res } };
    }
    case "get_screenshot": {
      if (!ids.length) throw new Error("REST fallback needs nodeIds (or a URL with ?node-id=).");
      const format = String(params?.format ?? "PNG").toUpperCase();
      const scale = typeof params?.scale === "number" ? (params.scale as number) : 1;
      const res = await rest.getImages(fileKey, ids, { format, scale });
      const exports = [];
      for (const id of ids) {
        const url = res.images?.[id];
        if (!url) {
          exports.push({ nodeId: id, error: "Figma could not render this node" });
          continue;
        }
        const img = await rest.downloadAsBase64(url);
        exports.push({ nodeId: id, nodeName: "", format, base64: img.base64, width: 0, height: 0 });
      }
      return { ...base, data: { source: "rest", exports } };
    }
  }
  return undefined;
}
