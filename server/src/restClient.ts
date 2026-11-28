const BASE = "https://api.figma.com/v1";

export interface FigmaFile {
  id: string;
  name: string;
  lastModified: string;
  thumbnailUrl: string;
  version: string;
  role: string;
  editorType: string;
}

export interface FigmaNode {
  id: string;
  name: string;
  type: string;
  absoluteBoundingBox?: { x: number; y: number; width: number; height: number };
  children?: FigmaNode[];
  fills?: any[];
  strokes?: any[];
  characters?: string;
  style?: any;
  [key: string]: any;
}

export interface FigmaStyles {
  [key: string]: any;
}

export interface FigmaVariables {
  [key: string]: any;
}

export class FigmaRestClient {
  private token: string;
  private baseDelay = 1000;

  constructor(token: string) {
    this.token = token;
  }

  private headers(): Record<string, string> {
    return {
      "X-Figma-Token": this.token,
      "Content-Type": "application/json",
    };
  }

  private async request(path: string, opts: RequestInit = {}): Promise<any> {
    const url = `${BASE}${path}`;
    const res = await fetch(url, { ...opts, headers: { ...this.headers(), ...opts.headers } });

    if (res.status === 429) {
      const retryAfter = res.headers.get("retry-after") || "60";
      throw new Error(`Rate limited. Retry after ${retryAfter} seconds`);
    }

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Figma API ${res.status}: ${text}`);
    }

    return res.json();
  }

  /** Extract file key from a Figma URL */
  static extractFileKey(urlOrKey: string): string {
    const match = urlOrKey.match(/figma\.com\/(?:design|file)\/([a-zA-Z0-9]+)/);
    return match ? match[1] : urlOrKey;
  }

  async getFile(fileKey: string): Promise<FigmaFile & { document: FigmaNode; components: any; styles: any }> {
    return this.request(`/files/${fileKey}`);
  }

  async getNodes(fileKey: string, ids: string[]): Promise<any> {
    const idsParam = ids.join(",");
    return this.request(`/files/${fileKey}/nodes?ids=${idsParam}`);
  }

  async getImage(fileKey: string, nodeId: string, format: "png" | "svg" | "jpg" | "pdf" = "png", scale = 1): Promise<string> {
    const res = await this.request(`/images/${fileKey}?ids=${nodeId}&format=${format}&scale=${scale}`);
    return res.images?.[nodeId] ?? null;
  }

  async getVersions(fileKey: string): Promise<any> {
    return this.request(`/files/${fileKey}/versions`);
  }

  async getComponents(fileKey: string): Promise<any> {
    return this.request(`/files/${fileKey}/components`);
  }

  async getStyles(fileKey: string): Promise<any> {
    return this.request(`/files/${fileKey}/styles`);
  }

  async getFileKeyFromUrl(url: string): Promise<string> {
    return FigmaRestClient.extractFileKey(url);
  }

  async getProject(fileKey: string): Promise<any> {
    return this.request(`/files/${fileKey}`);
  }

  async getComments(fileKey: string): Promise<any> {
    return this.request(`/files/${fileKey}/comments`);
  }
}
