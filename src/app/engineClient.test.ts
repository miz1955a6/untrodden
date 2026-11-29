import 'fake-indexeddb/auto';
import * as Comlink from 'comlink';
import { afterEach, describe, expect, it } from 'vitest';
import { createDb } from '../infra/db/db';
import { registerEngineErrors } from '../worker/comlinkErrors';
import { Engine } from '../worker/engine';
import { EngineError, ENGINE_API_VERSION } from '../worker/engine.api';
import { baseWorld, T0, tileData } from '../worker/testing/world';
import { connectEngine } from './engineClient';

const channels: MessageChannel[] = [];
let dbCount = 0;
afterEach(() => {
  for (const c of channels.splice(0)) {
    c.port1.close();
    c.port2.close();
  }
});

function connect() {
  registerEngineErrors();
  const ch = new MessageChannel();
  channels.push(ch);
  Comlink.expose(new Engine(createDb(`client-${++dbCount}`)), ch.port1);
  return connectEngine(ch.port2);
}

describe('engine の窓口(Comlink)', () => {
  it('版を確かめ、EngineError は code ごと届く', async () => {
    const client = connect();
    expect(await client.hello(ENGINE_API_VERSION)).toEqual({ apiVersion: ENGINE_API_VERSION });
    const err = await client.hello(1).catch((e) => e);
    expect(err).toBeInstanceOf(EngineError);
    expect(err.code).toBe('VERSION_MISMATCH');
  });

  it('道路データの本文は転送し(送った側では空になる)、進捗は関数のまま呼ばれる', async () => {
    const client = connect();
    await client.open();
    const tile = tileData(baseWorld(), T0);
    const progress: [number, number][] = [];
    const res = await client.addTiles([tile], (d, t) => progress.push([d, t]));
    expect(res.added).toEqual([T0]);
    expect(tile.osm.byteLength).toBe(0);
    expect(progress).toEqual([[1, 1]]);
    await client.recomputeAll();
    expect(await client.nearestUnwalked([0.0035, 0.0055])).toBeNull();
  });

  it('記録の関数もそのまま呼べる', async () => {
    const client = connect();
    await client.open();
    await client.setHome([0.0055, 0.0055], 500);
    const { walkId } = await client.startWalk(0);
    const r = await client.appendPoints(walkId, [
      { seq: 0, part: 0, t: 0, lngLat: [0.003, 0.0055] },
    ]);
    expect(r.painted).toBe(false);
    expect(await client.finishWalk(walkId)).toBeNull();
    expect((await client.getStats()).percent).toBeNull();
    expect((await client.importWalks([], 'add')).added).toBe(0);
    await client.updateSettings({ lastExportedAt: 1 });
    expect(await client.deleteWalk('none').catch((e) => e.code)).toBe('INVALID_INPUT');
  });
});
