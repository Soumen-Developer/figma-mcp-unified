/**
 * Client for the MCP server built into Figma Desktop ("Dev Mode MCP server",
 * enabled in Figma Desktop under Preferences). It listens on
 * http://127.0.0.1:3845/mcp and gives code-ready design context, variables,
 * screenshots and metadata for the selection or a node id. Read-only.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { VERSION } from "../version.js";

const DEFAULT_URL = "http://127.0.0.1:3845/mcp";

export interface DesktopToolInfo {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export class DesktopMcp {
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;

  constructor(private url: string = process.env.FIGMA_DESKTOP_MCP_URL ?? DEFAULT_URL) {}

  get endpoint(): string {
    return this.url;
  }

  private async connect(): Promise<Client> {
    if (this.client) return this.client;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const client = new Client({ name: "figma-mcp-unified", version: VERSION });
      const transport = new StreamableHTTPClientTransport(new URL(this.url));
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timed out")), 4000).unref()
      );
      try {
        await Promise.race([client.connect(transport), timeout]);
      } catch (err) {
        await client.close().catch(() => undefined);
        throw new Error(
          `Figma Desktop MCP server not reachable at ${this.url} (${err instanceof Error ? err.message : String(err)}). ` +
            "Open Figma Desktop and enable it under Figma menu → Preferences → Enable Dev Mode MCP Server."
        );
      }
      transport.onclose = () => {
        this.client = null;
      };
      this.client = client;
      return client;
    })();
    try {
      return await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  async isReachable(): Promise<boolean> {
    try {
      await this.connect();
      return true;
    } catch {
      return false;
    }
  }

  async listTools(): Promise<DesktopToolInfo[]> {
    const client = await this.connect();
    const res = await client.listTools();
    return res.tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    }));
  }

  async callTool(name: string, args: Record<string, unknown>) {
    const client = await this.connect();
    try {
      return await client.callTool({ name, arguments: args });
    } catch (err) {
      // A dropped session (Figma restarted) — reconnect once.
      this.client = null;
      const retry = await this.connect();
      if (!retry) throw err;
      return retry.callTool({ name, arguments: args });
    }
  }
}

export const desktopMcp = new DesktopMcp();
