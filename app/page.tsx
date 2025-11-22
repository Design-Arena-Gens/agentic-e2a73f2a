/* eslint-disable @next/next/no-img-element */
"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type RatioKey = "16:9" | "1:1" | "9:16" | "4:5" | "21:9";

type GenSettings = {
  ratio: RatioKey;
  brightness: number; // -100..100
  contrast: number; // -100..100
  saturation: number; // -100..100
  hue: number; // -180..180
  border: number; // px
  bgStyle: "gradient" | "solid" | "radial";
};

function getSizeByRatio(ratio: RatioKey) {
  switch (ratio) {
    case "16:9":
      return { w: 1600, h: 900 };
    case "1:1":
      return { w: 1200, h: 1200 };
    case "9:16":
      return { w: 1080, h: 1920 };
    case "4:5":
      return { w: 1080, h: 1350 };
    case "21:9":
      return { w: 2100, h: 900 };
  }
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function applyFilters(
  ctx: CanvasRenderingContext2D,
  { brightness, contrast, saturation, hue }: GenSettings
) {
  const b = clamp(100 + brightness, 0, 200);
  const c = clamp(100 + contrast, 0, 200);
  const s = clamp(100 + saturation, 0, 300);
  const h = clamp(hue, -180, 180);
  ctx.filter = `brightness(${b}%) contrast(${c}%) saturate(${s}%) hue-rotate(${h}deg)`;
}

async function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

function extractPalette(img: HTMLImageElement, samples = 6): string[] {
  // Simple palette: sample a grid and pick distinct colors
  const c = document.createElement("canvas");
  const w = (c.width = 120);
  const h = (c.height = 120);
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const bucket = new Map<string, number>();
  for (let y = 0; y < h; y += 6) {
    for (let x = 0; x < w; x += 6) {
      const i = (y * w + x) * 4;
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2];
      // quantize to reduce variants
      const qr = Math.round(r / 32) * 32;
      const qg = Math.round(g / 32) * 32;
      const qb = Math.round(b / 32) * 32;
      const key = `${qr},${qg},${qb}`;
      bucket.set(key, (bucket.get(key) ?? 0) + 1);
    }
  }
  const sorted = [...bucket.entries()].sort((a, b) => b[1] - a[1]);
  const out: string[] = [];
  for (const [k] of sorted) {
    const [r, g, b] = k.split(",").map((n) => parseInt(n, 10));
    // ignore too dark or too light
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luma < 20 || luma > 235) continue;
    const hex = `#${[r, g, b]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")}`;
    out.push(hex);
    if (out.length >= samples) break;
  }
  if (!out.length) out.push("#101827", "#7c3aed", "#06b6d4");
  return out;
}

function drawRoundedImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
) {
  ctx.save();
  const r = Math.min(radius, Math.min(w, h) / 2);
  const path = new Path2D();
  path.moveTo(x + r, y);
  path.arcTo(x + w, y, x + w, y + h, r);
  path.arcTo(x + w, y + h, x, y + h, r);
  path.arcTo(x, y + h, x, y, r);
  path.arcTo(x, y, x + w, y, r);
  path.closePath();
  ctx.clip(path);
  ctx.drawImage(img, x, y, w, h);
  ctx.restore();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
) {
  const words = text.split(" ");
  let line = "";
  const lines: string[] = [];
  for (let n = 0; n < words.length; n++) {
    const testLine = line + words[n] + " ";
    const metrics = ctx.measureText(testLine);
    if (metrics.width > maxWidth && n > 0) {
      lines.push(line.trim());
      line = words[n] + " ";
    } else {
      line = testLine;
    }
  }
  lines.push(line.trim());
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], x, y + i * lineHeight);
    ctx.strokeText(lines[i], x, y + i * lineHeight);
  }
}

type EditInstruction = Partial<GenSettings> & {
  textEmojis?: string[];
  addBadge?: string | null;
};

function interpretNaturalLanguage(instruction: string): EditInstruction {
  const s = instruction.toLowerCase();
  const out: EditInstruction = {};
  const toNum = (m: RegExpMatchArray | null, scale = 1) =>
    m ? Math.round(parseFloat(m[1]) * scale) : null;

  const b = toNum(s.match(/brightness\s*(?:to|at|=)?\s*(-?\d+)%?/));
  if (b !== null) out.brightness = clamp(b, -100, 100);
  const c = toNum(s.match(/contrast\s*(?:to|at|=)?\s*(-?\d+)%?/));
  if (c !== null) out.contrast = clamp(c, -100, 100);
  const sat = toNum(s.match(/saturation\s*(?:to|at|=)?\s*(-?\d+)%?/));
  if (sat !== null) out.saturation = clamp(sat, -100, 200);
  const h = toNum(s.match(/hue\s*(?:to|at|=)?\s*(-?\d+)/));
  if (h !== null) out.hue = clamp(h, -180, 180);
  const border = toNum(s.match(/border\s*(?:to|at|=)?\s*(\d+)\s*px/));
  if (border !== null) out.border = clamp(border, 0, 40);

  if (s.includes("gradient background")) out.bgStyle = "gradient";
  if (s.includes("solid background")) out.bgStyle = "solid";
  if (s.includes("radial background")) out.bgStyle = "radial";

  const emojis = Array.from(s.matchAll(/emoji\s*:\s*([^\s,;]+)/g)).map((m) => m[1]);
  if (emojis.length) out.textEmojis = emojis;

  const badge = s.match(/badge\s*:\s*([^\n]+)/);
  if (badge) out.addBadge = badge[1].trim();

  return out;
}

export default function HomePage() {
  const [idea, setIdea] = useState("");
  const [loading, setLoading] = useState(false);
  const [titles, setTitles] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);

  const [faceFile, setFaceFile] = useState<File | null>(null);
  const [styleFile, setStyleFile] = useState<File | null>(null);

  const [settings, setSettings] = useState<GenSettings>({
    ratio: "16:9",
    brightness: 0,
    contrast: 0,
    saturation: 0,
    hue: 0,
    border: 12,
    bgStyle: "gradient",
  });

  const [nlEdit, setNlEdit] = useState("");
  const [palette, setPalette] = useState<string[] | null>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);

  const size = useMemo(() => getSizeByRatio(settings.ratio), [settings.ratio]);

  useEffect(() => {
    if (!styleFile) {
      setPalette(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const img = await loadImageFromFile(styleFile);
        if (!cancelled) {
          setPalette(extractPalette(img, 6));
        }
      } catch {
        if (!cancelled) setPalette(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [styleFile]);

  async function explodeTitles() {
    setLoading(true);
    try {
      const res = await fetch("/api/titles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idea }),
      });
      const json = await res.json();
      setTitles(json.titles ?? []);
      setSelected(null);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }

  function applyStyleInstruction() {
    const change = interpretNaturalLanguage(nlEdit);
    setSettings((s) => ({ ...s, ...change }));
  }

  async function generateThumbnail() {
    if (!selected) return;
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const { w, h } = { w: size.w, h: size.h };
    canvas.width = w;
    canvas.height = h;

    // background
    ctx.save();
    if (settings.bgStyle === "solid") {
      const col = palette?.[0] ?? "#101827";
      ctx.fillStyle = col;
      ctx.fillRect(0, 0, w, h);
    } else if (settings.bgStyle === "radial") {
      const c = ctx.createRadialGradient(w * 0.7, h * 0.3, Math.min(w, h) * 0.05, w * 0.7, h * 0.3, Math.max(w, h) * 0.8);
      c.addColorStop(0, palette?.[0] ?? "#1f2937");
      c.addColorStop(1, palette?.[1] ?? "#0b1220");
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, w, h);
    } else {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, palette?.[0] ?? "#7c3aed");
      g.addColorStop(1, palette?.[1] ?? "#06b6d4");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();

    // border (outer)
    if (settings.border > 0) {
      ctx.save();
      ctx.lineWidth = settings.border;
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.strokeRect(
        settings.border / 2,
        settings.border / 2,
        w - settings.border,
        h - settings.border
      );
      ctx.restore();
    }

    // thumbnail title text
    ctx.save();
    applyFilters(ctx, settings);
    const pad = Math.round(w * 0.05);
    const maxTextWidth = Math.round(w * 0.55);
    ctx.font = `bold ${Math.round(w * 0.08)}px Anton, Impact, sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "rgba(0,0,0,0.4)";
    ctx.lineWidth = Math.max(8, Math.round(w * 0.005));
    wrapText(ctx, selected.toUpperCase(), pad, pad, maxTextWidth, Math.round(w * 0.1));
    ctx.restore();

    // user face image (rounded card on right)
    if (faceFile) {
      const img = await loadImageFromFile(faceFile);
      const faceW = Math.round(w * 0.35);
      const faceH = Math.round(h * 0.7);
      const x = w - faceW - Math.round(w * 0.05);
      const y = Math.round(h * 0.15);

      // drop shadow panel
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.5)";
      ctx.shadowBlur = Math.round(w * 0.02);
      ctx.shadowOffsetX = Math.round(w * 0.005);
      ctx.shadowOffsetY = Math.round(h * 0.01);
      drawRoundedImage(ctx, img, x, y, faceW, faceH, Math.round(w * 0.03));
      ctx.restore();

      // outline
      ctx.save();
      ctx.lineWidth = Math.max(6, Math.round(w * 0.004));
      ctx.strokeStyle = "#ffffff";
      ctx.beginPath();
      const r = Math.round(w * 0.03);
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + faceW, y, x + faceW, y + faceH, r);
      ctx.arcTo(x + faceW, y + faceH, x, y + faceH, r);
      ctx.arcTo(x, y + faceH, x, y, r);
      ctx.arcTo(x, y, x + faceW, y, r);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    // optional badge
    const instruction = interpretNaturalLanguage(nlEdit);
    if (instruction.addBadge) {
      const badgeText = instruction.addBadge;
      const bw = Math.round(w * 0.24);
      const bh = Math.round(h * 0.12);
      const bx = w - bw - Math.round(w * 0.05);
      const by = Math.round(h * 0.05);
      ctx.save();
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      ctx.strokeStyle = "rgba(0,0,0,0.3)";
      ctx.lineWidth = Math.round(w * 0.004);
      ctx.beginPath();
      const br = Math.round(w * 0.02);
      ctx.moveTo(bx + br, by);
      ctx.arcTo(bx + bw, by, bx + bw, by + bh, br);
      ctx.arcTo(bx + bw, by + bh, bx, by + bh, br);
      ctx.arcTo(bx, by + bh, bx, by, br);
      ctx.arcTo(bx, by, bx + bw, by, br);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#111827";
      ctx.font = `800 ${Math.round(w * 0.035)}px Inter, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(badgeText.toUpperCase(), bx + bw / 2, by + bh / 2);
      ctx.restore();
    }

    // export
    const url = canvas.toDataURL("image/png");
    setDataUrl(url);
  }

  function downloadPng() {
    if (!dataUrl) return;
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `thumbnail_${settings.ratio.replace(":", "x")}.png`;
    a.click();
  }

  return (
    <div className="container">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <h1 className="title" style={{ fontSize: 36, margin: 0 }}>YouTube Title Exploder + Thumbnail Studio</h1>
        <span className="pill">No API Key Required</span>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row" style={{ alignItems: "stretch" }}>
          <input
            className="input"
            placeholder="Enter a title idea (e.g. 'Learning Rust in 30 Days')"
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
          />
          <button className="btn" onClick={explodeTitles} disabled={loading || !idea.trim()}>
            {loading ? "Generating..." : "Explode 20 Titles"}
          </button>
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          Tip: Keep it specific. We'll explore hooks, power words, and variations.
        </p>
      </div>

      {!!titles.length && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Pick a Title</h3>
          <div className="grid titlesList">
            {titles.map((t) => (
              <button
                key={t}
                className={selected === t ? "selected" : ""}
                onClick={() => setSelected(t)}
              >
                <div className="title" style={{ fontSize: 20, lineHeight: 1.2 }}>{t}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Thumbnail Settings</h3>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 180 }}>
            <span className="muted">Thumbnail Ratio</span>
            <select
              className="select"
              value={settings.ratio}
              onChange={(e) => setSettings((s) => ({ ...s, ratio: e.target.value as RatioKey }))}
            >
              <option value="16:9">16:9 (YouTube)</option>
              <option value="1:1">1:1 (Square)</option>
              <option value="9:16">9:16 (Shorts)</option>
              <option value="4:5">4:5 (Portrait)</option>
              <option value="21:9">21:9 (Cinematic)</option>
            </select>
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 220 }}>
            <span className="muted">Upload Your Face</span>
            <input
              className="input"
              type="file"
              accept="image/*"
              onChange={(e) => setFaceFile(e.target.files?.[0] ?? null)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 260 }}>
            <span className="muted">Upload Style Reference</span>
            <input
              className="input"
              type="file"
              accept="image/*"
              onChange={(e) => setStyleFile(e.target.files?.[0] ?? null)}
            />
          </label>
        </div>

        <div style={{ marginTop: 12, display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span className="muted">Natural Language Edits</span>
            <textarea
              className="textarea"
              rows={3}
              placeholder="Examples: 'brightness 10%, contrast 15%, gradient background, border 16px, badge: NEW', or 'hue -20, saturation 40%'"
              value={nlEdit}
              onChange={(e) => setNlEdit(e.target.value)}
            />
            <div className="row" style={{ justifyContent: "flex-start" }}>
              <button className="btn" onClick={applyStyleInstruction}>Apply Edits</button>
            </div>
          </label>

          <div>
            <div className="muted" style={{ marginBottom: 8 }}>Current Style</div>
            <div className="row" style={{ flexWrap: "wrap" }}>
              <div className="pill">BG: {settings.bgStyle}</div>
              <div className="pill">BRT: {settings.brightness}</div>
              <div className="pill">CON: {settings.contrast}</div>
              <div className="pill">SAT: {settings.saturation}</div>
              <div className="pill">HUE: {settings.hue}</div>
              <div className="pill">Border: {settings.border}px</div>
            </div>
            <div style={{ marginTop: 10 }}>
              {palette && (
                <div className="row" style={{ gap: 8 }}>
                  {palette.map((p) => (
                    <div key={p} title={p} style={{ width: 28, height: 28, borderRadius: 8, border: "1px solid rgba(255,255,255,0.2)", background: p }} />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn" onClick={generateThumbnail} disabled={!selected}>
            Generate Thumbnail
          </button>
        </div>
      </div>

      <div className="card">
        <div className="downloadRow">
          <div className="row">
            <span className="muted">Canvas Preview</span>
          </div>
          <div className="row">
            <button className="btn" onClick={downloadPng} disabled={!dataUrl}>
              Download PNG
            </button>
          </div>
        </div>
        <div className="canvasWrap" style={{ marginTop: 12 }}>
          <canvas ref={canvasRef} style={{ width: "100%", height: "auto", display: "block" }} />
        </div>
        {!selected && (
          <p className="muted" style={{ marginTop: 8 }}>
            Pick a title and click Generate to render.
          </p>
        )}
      </div>
    </div>
  );
}

