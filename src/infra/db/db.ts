// IndexedDB のテーブル定義(機能設計書「データ設計」)。書き込むのは Worker の engine だけで、メイン側は読むだけ
import Dexie from 'dexie';
import type { EntityTable } from 'dexie';
import type { Segment, SegmentProgress, Settings, Tile, TrackPoint, Walk } from '../../core/model';

/** テーブルの形の版。形を変えたら上げて、version(n).upgrade() に移行を書く */
export const SCHEMA_VERSION = 1;

export const DB_NAME = 'untrodden';

/** settings は key-value で保存する */
export type SettingKey = keyof Settings;
export interface SettingRow {
  key: SettingKey;
  value: unknown;
}

export type UntroddenDB = Dexie & {
  walks: EntityTable<Walk, 'id'>;
  trackPoints: Dexie.Table<TrackPoint, [string, number]>;
  settings: EntityTable<SettingRow, 'key'>;
  tiles: EntityTable<Tile, 'id'>;
  segments: EntityTable<Segment, 'id'>;
  segmentProgress: EntityTable<SegmentProgress, 'segmentId'>;
};

export interface OpenDbOptions {
  /** テストで fake-indexeddb を渡す */
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
}

/**
 * データベースを用意する(開くのは最初の読み書きのとき)。
 * 真偽値は IndexedDB の索引に使えないので、inRange と walked には索引を張らない
 */
export function createDb(name = DB_NAME, opt: OpenDbOptions = {}): UntroddenDB {
  const db = new Dexie(name, opt) as UntroddenDB;
  db.version(SCHEMA_VERSION).stores({
    walks: 'id, startedAt, status',
    trackPoints: '[walkId+seq], walkId',
    settings: 'key',
    tiles: 'id, status',
    segments: 'id, wayId',
    segmentProgress: 'segmentId, firstWalkId',
  });
  return db;
}

/** 1 つの散歩の点を seq の順に読む */
export function pointsOf(db: UntroddenDB, walkId: string): Promise<TrackPoint[]> {
  return db.trackPoints
    .where('[walkId+seq]')
    .between([walkId, Dexie.minKey], [walkId, Dexie.maxKey])
    .toArray();
}
