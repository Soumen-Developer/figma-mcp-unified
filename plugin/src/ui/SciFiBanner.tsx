import React, { useEffect, useMemo, useRef, useState } from "react";

/** ANSI-shadow style ASCII lettering. */
const ROWS = [
  "███████╗██╗ ██████╗ ███╗   ███╗ █████╗ ",
  "██╔════╝██║██╔════╝ ████╗ ████║██╔══██╗",
  "█████╗  ██║██║  ███╗██╔████╔██║███████║",
  "██╔══╝  ██║██║   ██║██║╚██╔╝██║██╔══██║",
  "██║     ██║╚██████╔╝██║ ╚═╝ ██║██║  ██║",
  "╚═╝     ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═╝  ╚═╝",
];
const NOISE_GLYPHS = "░▒▓█▀▄■◆◇#%@$&*+=<>/\\|01";
const RAIN_GLYPHS = "0123456789ABCDEF<>/{}[]#$%";
/** Sci-fi palettes: [accent-1, accent-2, accent-3]. Every accent in the popup follows these. */
export const PALETTES: Array<{ name: string; colors: [string, string, string] }> = [
  { name: "figma", colors: ["#a259ff", "#1abcfe", "#0acf83"] },
  { name: "cyberpunk", colors: ["#ff2bd6", "#7c3aed", "#22d3ee"] },
  { name: "synthwave", colors: ["#f472b6", "#fb923c", "#facc15"] },
  { name: "matrix", colors: ["#22c55e", "#4ade80", "#a3e635"] },
  { name: "ice", colors: ["#818cf8", "#38bdf8", "#e0f2fe"] },
  { name: "plasma", colors: ["#f43f5e", "#a855f7", "#3b82f6"] },
  { name: "aurora", colors: ["#2dd4bf", "#a78bfa", "#f0abfc"] },
];
let currentPalette = 0;
function applyPalette(index: number) {
  currentPalette = index;
  const [a, b, c] = PALETTES[index].colors;
  const root = document.documentElement.style;
  root.setProperty("--accent-1", a);
  root.setProperty("--accent-2", b);
  root.setProperty("--accent-3", c);
}
const hexRgba = (hex: string, alpha: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};

type Fx = "glitch" | "slice" | "scramble" | "palette" | "static" | "surge" | "flicker";
const FX_POOL: Array<[Fx, number]> = [
  ["glitch", 4],
  ["slice", 3],
  ["scramble", 3],
  ["palette", 3],
  ["static", 2],
  ["surge", 2],
  ["flicker", 2],
];

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];
function pickFx(): Fx {
  const total = FX_POOL.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [fx, w] of FX_POOL) {
    r -= w;
    if (r <= 0) return fx;
  }
  return "glitch";
}

const prefersReducedMotion = () =>
  typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Falling hex characters behind the banner. */
function DataRain() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || prefersReducedMotion()) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
    };
    resize();
    const size = 9 * dpr;
    let drops: number[] = [];
    const init = () => {
      drops = Array.from({ length: Math.ceil(canvas.width / size) }, () => rand(-20, 0));
    };
    init();
    const timer = window.setInterval(() => {
      ctx.fillStyle = "rgba(7, 11, 24, 0.22)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = `${size}px "SF Mono", Menlo, monospace`;
      drops.forEach((y, i) => {
        if (y >= 0) {
          const [a, b, c] = PALETTES[currentPalette].colors;
          ctx.fillStyle = Math.random() < 0.08 ? hexRgba(c, 0.6) : i % 3 ? hexRgba(b, 0.32) : hexRgba(a, 0.32);
          ctx.fillText(pick(RAIN_GLYPHS.split("")), i * size, y * size);
        }
        drops[i] = y * size > canvas.height && Math.random() > 0.96 ? rand(-8, 0) : y + 1;
      });
    }, 90);
    window.addEventListener("resize", resize);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("resize", resize);
    };
  }, []);
  return <canvas ref={ref} className="rain" aria-hidden="true" />;
}

/** Short bursts of TV static drawn on a tiny canvas scaled up. */
function Static({ on }: { on: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!on) return;
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const draw = () => {
      const img = ctx.createImageData(canvas.width, canvas.height);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.random() * 255;
        img.data[i] = v * 0.7;
        img.data[i + 1] = v * 0.85;
        img.data[i + 2] = v;
        img.data[i + 3] = Math.random() < 0.5 ? 70 : 0;
      }
      ctx.putImageData(img, 0, 0);
    };
    draw();
    const t = window.setInterval(draw, 45);
    return () => window.clearInterval(t);
  }, [on]);
  return <canvas ref={ref} width={96} height={40} className={`static ${on ? "on" : ""}`} aria-hidden="true" />;
}

function useTypedLine(connected: boolean, host: string) {
  const lines = useMemo(
    () =>
      connected
        ? [
            ["link " + host, "ONLINE"],
            ["handshake plugin", "OK"],
            ["watch nodechange", "LIVE"],
            ["sync selection", "OK"],
            ["tools.registry", "LOADED"],
            ["render pipeline", "READY"],
            ["tokens.cache", "WARM"],
          ]
        : [
            ["link " + host, "SEARCHING"],
            ["scan port " + (host.split(":")[1] ?? "1995"), "WAIT"],
            ["await agent", "IDLE"],
            ["retry handshake", "SEARCHING"],
          ],
    [connected, host]
  );
  const [line, setLine] = useState({ text: "", state: lines[0][1], done: true });
  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let first = true;
    const typeLine = ([text, state]: string[]) => {
      let i = 0;
      const step = () => {
        if (stopped) return;
        i++;
        setLine({ text: text.slice(0, i), state, done: i >= text.length });
        if (i < text.length) timer = window.setTimeout(step, rand(18, 45));
        else timer = window.setTimeout(next, rand(2600, 5200));
      };
      step();
    };
    const next = () => {
      if (stopped) return;
      typeLine(first ? lines[0] : pick(lines));
      first = false;
    };
    if (prefersReducedMotion()) setLine({ text: lines[0][0], state: lines[0][1], done: true });
    else next();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [lines]);
  return line;
}

export default function SciFiBanner({ connected, host, version }: { connected: boolean; host: string; version: string }) {
  const [rows, setRows] = useState(ROWS);
  const [offsets, setOffsets] = useState<number[]>(ROWS.map(() => 0));
  const [fx, setFx] = useState<Fx | null>(null);
  const line = useTypedLine(connected, host);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    let stopped = false;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => timers.push(window.setTimeout(() => !stopped && fn(), ms));

    const run = (effect: Fx) => {
      setFx(effect);
      switch (effect) {
        case "slice": {
          let n = 0;
          const tear = () => {
            setOffsets(ROWS.map(() => (Math.random() < 0.5 ? Math.round(rand(-7, 7)) : 0)));
            if (++n < 4) later(tear, 70);
            else later(() => setOffsets(ROWS.map(() => 0)), 70);
          };
          tear();
          break;
        }
        case "scramble": {
          const frames = 16;
          for (let f = 0; f <= frames; f++) {
            later(() => {
              const keep = f / frames;
              setRows(
                ROWS.map((row) =>
                  row
                    .split("")
                    .map((ch, i) => (ch === " " || i / row.length < keep - 0.05 || Math.random() < keep ? ch : pick(NOISE_GLYPHS.split(""))))
                    .join("")
                )
              );
            }, f * 45);
          }
          later(() => setRows(ROWS), frames * 45 + 60);
          break;
        }
        case "palette": {
          const options = PALETTES.map((_, i) => i).filter((i) => i !== currentPalette);
          applyPalette(pick(options));
          break;
        }
      }
      later(() => setFx(null), effect === "scramble" ? 900 : effect === "palette" ? 200 : 520);
    };

    const loop = () => {
      run(pickFx());
      later(loop, rand(1600, 4200));
    };
    // Slow drift: even without a random "palette" effect the colors move on.
    const drift = () => {
      run("palette");
      later(drift, rand(7000, 11000));
    };
    applyPalette(0);
    later(loop, 1200);
    later(drift, 6000);
    return () => {
      stopped = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  return (
    <section className={`hud ${connected ? "online" : "offline"} ${fx ? `fx-${fx}` : ""}`}>
      <DataRain />
      <Static on={fx === "static"} />
      <span className="corner tl" />
      <span className="corner bl" />
      <span className="corner br" />
      <div className="hud-top">
        <span>SYS://FIGMA-MCP</span>
        <span className="hud-ver">v{version}</span>
      </div>
      <div className="banner" aria-label="Figma">
        {[0, 1, 2].map((layer) => (
          <div key={layer} className={`banner-layer ${layer === 0 ? "main" : layer === 1 ? "ghost-a" : "ghost-b"}`} aria-hidden={layer > 0}>
            {rows.map((row, r) => (
              <div key={r} className="banner-row" style={offsets[r] ? { transform: `translateX(${offsets[r] * (layer === 2 ? -1 : 1)}px)` } : undefined}>
                {row}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="subtitle">
        <span className="rule" />
        <span>M C P · U N I F I E D</span>
        <span className="rule" />
      </div>
      <div className="terminal">
        <span className="prompt">&gt;</span>
        <span className="cmd">{line.text}</span>
        <span className="dots" />
        <span className={`state ${line.done ? "" : "pending"}`}>[{line.done ? line.state : "…"}]</span>
        <span className="cursor" />
      </div>
      <span className="sweep" />
    </section>
  );
}
