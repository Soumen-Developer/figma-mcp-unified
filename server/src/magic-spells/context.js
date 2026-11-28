// Ported from @magic-spells/figma-mcp-bridge v0.4.0 src/tools/context.js (MIT, see THIRD_PARTY_NOTICES.md).
/**
 * figma_get_context tool
 * Returns current document context including connection status, file info, and selection
 */

export const contextTool = {
  name: 'figma_get_context',
  description: 'Get the current Figma document context including file info, current page, and selection. Use this to understand what document is open and what the user has selected.',
  inputSchema: {
    type: 'object',
    properties: {},
    required: []
  }
};

export async function handleGetContext(bridge) {
  if (!bridge.isConnected()) {
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          connected: false,
          message: 'Figma plugin is not connected. Open the file in Figma Desktop and run the Figma MCP Unified plugin.'
        }, null, 2)
      }]
    };
  }

  try {
    const result = await bridge.sendCommand('get_context', {});

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          connected: true,
          ...result
        }, null, 2)
      }]
    };
  } catch (error) {
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          connected: true,
          error: {
            code: error.code || 'UNKNOWN_ERROR',
            message: error.message
          }
        }, null, 2)
      }],
      isError: true
    };
  }
}
