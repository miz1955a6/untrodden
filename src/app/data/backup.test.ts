import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { tileId, tilesForCircle } from '../../core/tiles/tiles';
import { createDb } from '../../infra/db/db';
import { Engine } from '../../worker/engine';
import {
  alongFirstStreet,
  alongSecondStreet,
  baseWorld,
  CENTER,
  tileData,
} from '../../worker/testing/world';
import { BackupError, backupFileName, buildBackup, countNew, parseBackup } from './backup';

let n = 0;

async function engineWithWalks() {
  const db = createDb(`backup-${++n}`);
  const engine = new Engine(db);
  await engine.open();
  await engine.setHome(CENTER, 500);
  await engine.addTiles(tilesForCircle(CENTER, 700).map((t) => tileData(baseWorld(), tileId(t))));
  for (const pts of [alongFirstStreet(), alongSecondStreet({ t0: 3_600_000 })]) {
    const { walkId } = await engine.startWalk(pts[0]!.t);
    await engine.appendPoints(walkId, pts);
    await engine.finishWalk(walkId);
  }
  return { db, engine };
}

describe('バックアップ', () => {
  it('書き出して別の端末で読むと、同じ散歩と塗りになる', async () => {
    const a = await engineWithWalks();
    const [first] = await a.db.walks.orderBy('startedAt').toArray();
    await a.engine.deleteWalk(first!.id);
    const file = await buildBackup(a.db, Date.UTC(2026, 10, 29));
    expect(file.counts.walks).toBe(2);
    expect(file.trackPoints.every((p) => p.walkId !== first!.id)).toBe(true);
    expect(file.settings).toMatchObject({ home: CENTER, radiusM: 500 });
    expect(Object.keys(file.settings)).not.toContain('progressKey');

    const parsed = parseBackup(JSON.stringify(file));
    expect(parsed.walkCount).toBe(1);
    expect(parsed.exportedAt).toBe(Date.UTC(2026, 10, 29));

    const b = createDb(`backup-${++n}`);
    const other = new Engine(b);
    await other.open();
    expect(countNew(parsed.items, [])).toBe(1);
    const res = await other.importWalks(parsed.items, 'replace', parsed.settings);
    expect(res.added).toBe(1);
    await other.addTiles(res.missingTiles.map((id) => tileData(baseWorld(), id)));
    expect((await other.getStats()).percent).toBe((await a.engine.getStats()).percent);
    // 同じファイルをもう一度読んでも変わらない
    expect(countNew(parsed.items, await b.walks.toArray())).toBe(0);
  });

  it('形式・版・件数・型が合わなければ読まない', () => {
    const ok = {
      format: 'untrodden-backup',
      schemaVersion: 1,
      exportedAt: '2026-11-29T00:00:00Z',
      counts: { walks: 0, trackPoints: 0 },
      settings: {},
      walks: [],
      trackPoints: [],
    };
    const kind = (v: unknown) => {
      try {
        parseBackup(typeof v === 'string' ? v : JSON.stringify(v));
        return 'ok';
      } catch (e) {
        return (e as BackupError).kind;
      }
    };
    expect(kind(ok)).toBe('ok');
    expect(kind('not json')).toBe('format');
    expect(kind({ ...ok, format: 'other' })).toBe('format');
    expect(kind({ ...ok, schemaVersion: 99 })).toBe('newer');
    expect(kind({ ...ok, schemaVersion: 'x' })).toBe('broken');
    expect(kind({ ...ok, counts: { walks: 1, trackPoints: 0 } })).toBe('broken');
    expect(kind({ ...ok, exportedAt: 'x' })).toBe('broken');
    expect(kind({ ...ok, counts: { walks: 1, trackPoints: 0 }, walks: [{ id: 1 }] })).toBe(
      'broken',
    );
    expect(
      kind({ ...ok, counts: { walks: 0, trackPoints: 1 }, trackPoints: [{ walkId: 'a' }] }),
    ).toBe('broken');
  });

  it('設定はおかしな値を捨てる。ファイル名は日付', () => {
    const p = parseBackup(
      JSON.stringify({
        format: 'untrodden-backup',
        schemaVersion: 1,
        exportedAt: '2026-11-29T00:00:00Z',
        counts: { walks: 0, trackPoints: 0 },
        settings: { home: [1, 2], radiusM: 300, walkedThreshold: 0.6, lastExportedAt: 5 },
        walks: [],
        trackPoints: [],
      }),
    );
    expect(p.settings).toEqual({ home: [1, 2], walkedThreshold: 0.6, lastExportedAt: 5 });
    expect(backupFileName(new Date(2026, 10, 9).getTime())).toBe('untrodden-backup-20261109.json');
  });
});
