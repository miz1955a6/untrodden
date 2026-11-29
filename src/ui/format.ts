// 数字の見せ方
export const formatKm = (m: number) => `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)}km`;

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** 短い距離は m(10m 単位)、1km からは km */
export const formatDistance = (m: number) =>
  m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)}m` : formatKm(m);

export const formatPercent = (p: number) => `${p.toFixed(1)}%`;

export function formatClock(t: number): string {
  const d = new Date(t);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}
