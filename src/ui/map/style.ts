// 背景地図のスタイルを取る。取れなければ無地の背景にする(塗りと未踏は描ける)
import type { StyleSpecification } from 'maplibre-gl';
import { FALLBACK_STYLE, MAP_STYLE_URL, STYLE_TIMEOUT_MS } from '../../config/map';

export async function loadBaseStyle(): Promise<StyleSpecification> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), STYLE_TIMEOUT_MS);
  try {
    const res = await fetch(MAP_STYLE_URL, { signal: ctrl.signal });
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as StyleSpecification;
  } catch {
    return FALLBACK_STYLE as StyleSpecification;
  } finally {
    clearTimeout(timer);
  }
}
