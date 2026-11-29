// バックアップの書き出しと読み込み(F-07、機能設計書「データの整合性」の 3)。
// 中身は元データ(walks・trackPoints・settings)だけ。道路データと塗りは作り直せるので含めない
import type { Settings, TrackPoint, Walk } from '../../core/model';
import type { UntroddenDB } from '../../infra/db/db';
import { SCHEMA_VERSION } from '../../infra/db/db';
import type { ImportedWalk } from '../../worker/engine.api';

export const BACKUP_FORMAT = 'untrodden-backup';

/** 書き出す設定(派生値の roadsRevision・progressKey と schemaVersion は除く) */
export type BackupSettings = Partial<
  Pick<Settings, 'home' | 'radiusM' | 'walkedThreshold' | 'lastExportedAt'>
>;
const SETTING_KEYS = ['home', 'radiusM', 'walkedThreshold', 'lastExportedAt'] as const;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  counts: { walks: number; trackPoints: number };
  settings: BackupSettings;
  walks: Walk[];
  trackPoints: TrackPoint[];
}

export interface ParsedBackup {
  exportedAt: number;
  settings: BackupSettings;
  items: ImportedWalk[];
  /** 削除の印の無い散歩の数 */
  walkCount: number;
}

export type BackupErrorKind = 'format' | 'newer' | 'broken';

export class BackupError extends Error {
  constructor(
    readonly kind: BackupErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'BackupError';
  }
}

/** 終わった散歩(削除の印のある散歩は行だけ)と設定を 1 つにまとめる */
export async function buildBackup(db: UntroddenDB, now: number): Promise<BackupFile> {
  const walks = (await db.walks.toArray()).filter((w) => w.status === 'done');
  const ids = new Set(walks.filter((w) => !w.deletedAt).map((w) => w.id));
  const trackPoints = (await db.trackPoints.toArray()).filter((p) => ids.has(p.walkId));
  const settings: BackupSettings = {};
  for (const row of await db.settings.toArray()) {
    if ((SETTING_KEYS as readonly string[]).includes(row.key)) {
      (settings as Record<string, unknown>)[row.key] = row.value;
    }
  }
  return {
    format: BACKUP_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date(now).toISOString(),
    counts: { walks: walks.length, trackPoints: trackPoints.length },
    settings,
    walks,
    trackPoints,
  };
}

/** ファイル名(例: untrodden-backup-20261129.json。日付は端末の時刻) */
export function backupFileName(now: number): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  return `untrodden-backup-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.json`;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isLngLat = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]);

function checkWalk(w: unknown): w is Walk {
  const x = w as Partial<Walk> | null;
  return (
    !!x &&
    isStr(x.id) &&
    (x.source === 'live' || x.source === 'gpx') &&
    isNum(x.startedAt) &&
    isNum(x.updatedAt) &&
    (x.endedAt === undefined || isNum(x.endedAt)) &&
    (x.gapMs === undefined || isNum(x.gapMs)) &&
    (x.deletedAt === undefined || isNum(x.deletedAt)) &&
    (x.sourceHash === undefined || isStr(x.sourceHash)) &&
    (x.gpxName === undefined || isStr(x.gpxName))
  );
}

function checkPoint(p: unknown): p is TrackPoint {
  const x = p as Partial<TrackPoint> | null;
  return (
    !!x &&
    isStr(x.walkId) &&
    isNum(x.seq) &&
    isNum(x.part) &&
    isNum(x.t) &&
    isLngLat(x.lngLat) &&
    (x.accuracyM === undefined || isNum(x.accuracyM))
  );
}

/** 形式・版・件数・各行の型を確かめる。どれかが合わなければ BackupError(何も読み込まない) */
export function parseBackup(text: string, appSchema = SCHEMA_VERSION): ParsedBackup {
  let raw: Partial<BackupFile>;
  try {
    raw = JSON.parse(text) as Partial<BackupFile>;
  } catch {
    throw new BackupError('format', 'バックアップのファイルではありません');
  }
  if (!raw || raw.format !== BACKUP_FORMAT) {
    throw new BackupError('format', 'バックアップのファイルではありません');
  }
  if (!isNum(raw.schemaVersion)) throw new BackupError('broken', '中身が壊れています');
  if (raw.schemaVersion > appSchema) {
    throw new BackupError('newer', 'アプリより新しい版のファイルです。アプリを更新してください');
  }
  const exportedAt = Date.parse(String(raw.exportedAt));
  const { walks, trackPoints, counts } = raw;
  if (
    !Number.isFinite(exportedAt) ||
    !Array.isArray(walks) ||
    !Array.isArray(trackPoints) ||
    !counts ||
    counts.walks !== walks.length ||
    counts.trackPoints !== trackPoints.length ||
    !walks.every(checkWalk) ||
    !trackPoints.every(checkPoint)
  ) {
    throw new BackupError('broken', '中身が壊れています');
  }
  const settings: BackupSettings = {};
  const s = (raw.settings ?? {}) as Record<string, unknown>;
  if (isLngLat(s.home)) settings.home = s.home;
  if (s.radiusM === 500 || s.radiusM === 1000 || s.radiusM === 2000) settings.radiusM = s.radiusM;
  if (isNum(s.walkedThreshold)) settings.walkedThreshold = s.walkedThreshold;
  if (isNum(s.lastExportedAt)) settings.lastExportedAt = s.lastExportedAt;

  const byWalk = new Map<string, TrackPoint[]>();
  for (const p of trackPoints) {
    const list = byWalk.get(p.walkId);
    if (list) list.push(p);
    else byWalk.set(p.walkId, [p]);
  }
  const items: ImportedWalk[] = walks.map((w) => ({
    id: w.id,
    source: w.source,
    startedAt: w.startedAt,
    updatedAt: w.updatedAt,
    ...(w.endedAt !== undefined ? { endedAt: w.endedAt } : {}),
    ...(w.gapMs !== undefined ? { gapMs: w.gapMs } : {}),
    ...(w.deletedAt !== undefined ? { deletedAt: w.deletedAt } : {}),
    ...(w.sourceHash !== undefined ? { sourceHash: w.sourceHash } : {}),
    ...(w.gpxName !== undefined ? { gpxName: w.gpxName } : {}),
    points: w.deletedAt
      ? []
      : (byWalk.get(w.id) ?? [])
          .sort((a, b) => a.seq - b.seq)
          .map((p) => ({
            seq: p.seq,
            part: p.part,
            t: p.t,
            lngLat: p.lngLat,
            ...(p.accuracyM !== undefined ? { accuracyM: p.accuracyM } : {}),
          })),
  }));
  return { exportedAt, settings, items, walkCount: walks.filter((w) => !w.deletedAt).length };
}

/** 「42 件中 30 件が新しい」の数(追加で入るもの = 手元に無いか、手元より新しい) */
export function countNew(items: readonly ImportedWalk[], local: readonly Walk[]): number {
  const byId = new Map(local.map((w) => [w.id, w]));
  return items.filter((it) => {
    if (it.deletedAt) return false;
    const mine = it.id ? byId.get(it.id) : undefined;
    return !mine || (it.updatedAt ?? 0) > mine.updatedAt;
  }).length;
}
