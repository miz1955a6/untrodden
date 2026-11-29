// 暗い画面の背景地図。明るいスタイルの色だけを入れ替える(明るさを反転し、彩度を落とす)
import type { StyleSpecification } from 'maplibre-gl';

type Hsla = [number, number, number, number];

function hexToHsla(hex: string): Hsla | null {
  let h = hex.slice(1);
  if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
  if (h.length !== 6 && h.length !== 8) return null;
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
  return rgbToHsla(n(0), n(2), n(4), h.length === 8 ? n(6) : 1);
}

function rgbToHsla(r: number, g: number, b: number, a: number): Hsla {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l, a];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const hue =
    max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, s, l, a];
}

/** 色の文字列を読む。読めなければ null(色ではない文字列はそのまま残す) */
export function parseColor(c: string): Hsla | null {
  const s = c.trim().toLowerCase();
  if (s.startsWith('#')) return hexToHsla(s);
  const m = /^(rgba?|hsla?)\(([^)]+)\)$/.exec(s);
  if (!m) return null;
  const parts = m[2]!.split(/[\s,/]+/).filter(Boolean);
  const num = (v: string | undefined, scale: number) =>
    v === undefined ? NaN : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v) / scale;
  const a = parts[3] === undefined ? 1 : num(parts[3], 1);
  if (m[1]!.startsWith('rgb')) {
    const [r, g, b] = [num(parts[0], 255), num(parts[1], 255), num(parts[2], 255)];
    return [r, g, b, a].every(Number.isFinite) ? rgbToHsla(r, g, b, a) : null;
  }
  const h = parseFloat(parts[0]!);
  const sat = num(parts[1], 100);
  const l = num(parts[2], 100);
  return [h, sat, l, a].every(Number.isFinite) ? [h, sat, l, a] : null;
}

const pct = (v: number) => `${Math.round(Math.min(1, Math.max(0, v)) * 1000) / 10}%`;

/** 明るさを反転して暗い背景寄りにし、彩度を落とす */
export function darkenColor(c: string): string {
  const hsla = parseColor(c);
  if (!hsla) return c;
  const [h, s, l, a] = hsla;
  const nl = 0.07 + (1 - l) * 0.75;
  return `hsla(${Math.round(h)}, ${pct(s * 0.6)}, ${pct(nl)}, ${a})`;
}

function mapColors(v: unknown): unknown {
  if (typeof v === 'string') return darkenColor(v);
  if (Array.isArray(v)) return v.map(mapColors);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapColors(x)]));
  }
  return v;
}

/** paint の「-color」で終わる値だけを入れ替えた写しを返す */
export function darkStyle(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((layer) => {
      const paint = (layer as { paint?: Record<string, unknown> }).paint;
      if (!paint) return layer;
      const next = Object.fromEntries(
        Object.entries(paint).map(([k, v]) => [k, k.endsWith('-color') ? mapColors(v) : v]),
      );
      return { ...layer, paint: next } as typeof layer;
    }),
  };
}
