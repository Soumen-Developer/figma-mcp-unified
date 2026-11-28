import { Leader } from "./leader.js";
import { Follower } from "./follower.js";
import { Role } from "./types.js";
import type { BridgeResponse, ConnectedFile } from "./types.js";
import { parseFigmaUrl } from "./backends/rest.js";

/**
 * Node is the dynamic handler that switches between leader and follower roles.
 * It routes MCP tool calls to the appropriate backend based on its current role.
 */
export type FallbackHandler = (
  err: unknown,
  requestType: string,
  nodeIds?: string[],
  params?: Record<string, unknown>,
  fileKey?: string
) => Promise<BridgeResponse | undefined>;

export class Node {
  private fallback: FallbackHandler | undefined;
  private _role: Role = Role.Unknown;
  private leader: Leader | null = null;
  private follower: Follower;

  constructor(
    private port: number,
    private host: string
  ) {
    this.follower = new Follower(`http://localhost:${port}`);
  }

  get role(): Role {
    return this._role;
  }

  get roleName(): string {
    switch (this._role) {
      case Role.Leader:
        return "LEADER";
      case Role.Follower:
        return "FOLLOWER";
      default:
        return "UNKNOWN";
    }
  }

  send(requestType: string, nodeIds?: string[], fileKey?: string): Promise<BridgeResponse> {
    return this.sendWithParams(requestType, nodeIds, undefined, fileKey);
  }

  /**
   * figma-mcp-unified: optional handler used when no plugin is connected
   * (e.g. the file is only open in the browser). Returns undefined when it
   * cannot answer the request, in which case the original error is thrown.
   */
  setFallback(fn: FallbackHandler): void {
    this.fallback = fn;
  }

  async sendWithParams(
    requestType: string,
    nodeIds?: string[],
    params?: Record<string, unknown>,
    fileKey?: string
  ): Promise<BridgeResponse> {
    // Accept a full Figma URL wherever a fileKey is expected.
    if (fileKey && fileKey.includes("figma.com")) {
      const parsed = parseFigmaUrl(fileKey);
      if (parsed) {
        fileKey = parsed.fileKey;
        if ((!nodeIds || nodeIds.length === 0) && parsed.nodeId) nodeIds = [parsed.nodeId];
      }
    }
    try {
      if (this._role === Role.Leader && this.leader) {
        return await this.leader.getBridge().sendWithParams(requestType, nodeIds, params, fileKey);
      }
      return await this.follower.sendWithParams(requestType, nodeIds, params, fileKey);
    } catch (err) {
      if (this.fallback) {
        const viaFallback = await this.fallback(err, requestType, nodeIds, params, fileKey);
        if (viaFallback) return viaFallback;
      }
      throw err;
    }
  }

  listConnectedFiles(): ConnectedFile[] | undefined {
    if (this._role === Role.Leader && this.leader) {
      return this.leader.getBridge().listConnectedFiles();
    }
    // Followers return undefined — the tool handler falls back to RPC
    return undefined;
  }

  async becomeLeader(): Promise<void> {
    if (this._role === Role.Leader) return;

    const leader = new Leader(this.port, this.host);
    await leader.start();

    this.leader = leader;
    this._role = Role.Leader;
    console.error("Became LEADER");
  }

  becomeFollower(): void {
    if (this._role === Role.Follower) return;

    if (this.leader) {
      this.leader.stop();
      this.leader = null;
    }

    this._role = Role.Follower;
    console.error("Became FOLLOWER");
  }

  stop(): void {
    if (this.leader) {
      this.leader.stop();
      this.leader = null;
    }
    this._role = Role.Unknown;
  }
}
