/**
 * Minimal PNG decode/encode (no dependencies) plus a pixel diff, used by
 * compare_images to check an implementation screenshot against a Figma
 * render. Decodes non-interlaced PNGs of any color type at bit depth 1-16.
 */
import zlib from "node:zlib";

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel, row-major. */
  data: Uint8Array;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export function isPng(buf: Buffer): boolean {
  return buf.length > 8 && buf.subarray(0, 8).equals(SIGNATURE);
}

export function decodePng(buf: Buffer): RgbaImage {
  if (!isPng(buf)) throw new Error("Not a PNG file (only PNG screenshots are supported)");
  let pos = 8;
  let width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("latin1", pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8];
      colorType = body[9];
      interlace = body[12];
    } else if (type === "PLTE") palette = body;
    else if (type === "tRNS") trns = body;
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
  }
  if (!width || !height) throw new Error("PNG has no IHDR");
  if (interlace) throw new Error("Interlaced PNGs are not supported; re-save the screenshot without interlacing");
  const channels = CHANNELS[colorType];
  if (!channels) throw new Error(`Unsupported PNG color type ${colorType}`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bitsPerPixel = channels * depth;
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const pixels = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[x] = v & 0xff;
    }
    prev = out;
  }
  const data = new Uint8Array(width * height * 4);
  const sample = (row: Buffer, index: number): number => {
    if (depth === 8) return row[index];
    if (depth === 16) return row[index * 2];
    const perByte = 8 / depth;
    const byte = row[Math.floor(index / perByte)];
    const shift = 8 - depth * ((index % perByte) + 1);
    const v = (byte >> shift) & ((1 << depth) - 1);
    return colorType === 3 ? v : Math.round((v * 255) / ((1 << depth) - 1));
  };
  for (let y = 0; y < height; y++) {
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const i = x * channels;
      if (colorType === 3) {
        const idx = sample(row, x);
        data[o] = palette ? palette[idx * 3] : 0;
        data[o + 1] = palette ? palette[idx * 3 + 1] : 0;
        data[o + 2] = palette ? palette[idx * 3 + 2] : 0;
        data[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
      } else if (colorType === 0 || colorType === 4) {
        const g = sample(row, i);
        data[o] = data[o + 1] = data[o + 2] = g;
        data[o + 3] = colorType === 4 ? sample(row, i + 1) : 255;
      } else {
        data[o] = sample(row, i);
        data[o + 1] = sample(row, i + 1);
        data[o + 2] = sample(row, i + 2);
        data[o + 3] = colorType === 6 ? sample(row, i + 3) : 255;
      }
    }
  }
  return { width, height, data };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const tb = Buffer.concat([Buffer.from(type, "latin1"), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(tb));
  return Buffer.concat([len, tb, crc]);
}

export function encodePng(img: RgbaImage): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = img.width * 4;
  const raw = Buffer.alloc((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(img.data.buffer, img.data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Nearest-neighbour resize. */
export function resize(img: RgbaImage, width: number, height: number): RgbaImage {
  if (img.width === width && img.height === height) return img;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(img.height - 1, Math.floor((y * img.height) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(img.width - 1, Math.floor((x * img.width) / width));
      const s = (sy * img.width + sx) * 4;
      const d = (y * width + x) * 4;
      data[d] = img.data[s];
      data[d + 1] = img.data[s + 1];
      data[d + 2] = img.data[s + 2];
      data[d + 3] = img.data[s + 3];
    }
  }
  return { width, height, data };
}

export interface DiffRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  mismatchPercent: number;
}

export interface DiffResult {
  width: number;
  height: number;
  mismatchedPixels: number;
  mismatchPercent: number;
  regions: DiffRegion[];
  diff: RgbaImage;
}

/**
 * Compares two images of the same size (composited on white). A pixel
 * mismatches when any channel differs by more than `threshold` (0-255).
 * Regions are connected groups of `cell`×`cell` blocks with >1% mismatch.
 */
export function diffImages(a: RgbaImage, b: RgbaImage, threshold = 24, cell = 24): DiffResult {
  const { width, height } = a;
  const diff = new Uint8Array(width * height * 4);
  const cols = Math.ceil(width / cell), rows = Math.ceil(height / cell);
  const cellBad = new Uint32Array(cols * rows);
  let bad = 0;
  const onWhite = (d: Uint8Array, i: number, ch: number) => {
    const al = d[i + 3] / 255;
    return d[i + ch] * al + 255 * (1 - al);
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let m = 0;
      for (let ch = 0; ch < 3; ch++) m = Math.max(m, Math.abs(onWhite(a.data, i, ch) - onWhite(b.data, i, ch)));
      const gray = (onWhite(a.data, i, 0) * 0.3 + onWhite(a.data, i, 1) * 0.59 + onWhite(a.data, i, 2) * 0.11) * 0.25 + 191;
      if (m > threshold) {
        bad++;
        cellBad[Math.floor(y / cell) * cols + Math.floor(x / cell)]++;
        diff[i] = 230;
        diff[i + 1] = 20;
        diff[i + 2] = 60;
      } else {
        diff[i] = diff[i + 1] = diff[i + 2] = gray;
      }
      diff[i + 3] = 255;
    }
  }
  const flagged = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const w = Math.min(cell, width - c * cell), h = Math.min(cell, height - r * cell);
      if (cellBad[r * cols + c] / (w * h) > 0.01) flagged[r * cols + c] = 1;
    }
  }
  const regions: DiffRegion[] = [];
  const seen = new Uint8Array(cols * rows);
  for (let start = 0; start < flagged.length; start++) {
    if (!flagged[start] || seen[start]) continue;
    let minC = cols, minR = rows, maxC = 0, maxR = 0, count = 0, area = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const k = stack.pop() as number;
      const r = Math.floor(k / cols), c = k % cols;
      minC = Math.min(minC, c); maxC = Math.max(maxC, c); minR = Math.min(minR, r); maxR = Math.max(maxR, r);
      count += cellBad[k];
      area += Math.min(cell, width - c * cell) * Math.min(cell, height - r * cell);
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nr = r + dr, nc = c + dc;
        if (nr < 0 || nc < 0 || nr >= rows || nc >= cols) continue;
        const nk = nr * cols + nc;
        if (flagged[nk] && !seen[nk]) {
          seen[nk] = 1;
          stack.push(nk);
        }
      }
    }
    regions.push({
      x: minC * cell,
      y: minR * cell,
      width: Math.min(width, (maxC + 1) * cell) - minC * cell,
      height: Math.min(height, (maxR + 1) * cell) - minR * cell,
      mismatchPercent: Math.round((count / area) * 1000) / 10,
    });
  }
  regions.sort((p, q) => q.width * q.height - p.width * p.height);
  return {
    width,
    height,
    mismatchedPixels: bad,
    mismatchPercent: Math.round((bad / (width * height)) * 10000) / 100,
    regions: regions.slice(0, 12),
    diff: { width, height, data: diff },
  };
}
