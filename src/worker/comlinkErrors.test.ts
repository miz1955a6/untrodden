import * as Comlink from 'comlink';
import { describe, expect, it } from 'vitest';
import { registerEngineErrors } from './comlinkErrors';
import { EngineError } from './engine.api';

describe('Comlink の境界でのエラー', () => {
  registerEngineErrors();
  const handler = Comlink.transferHandlers.get('throw')!;
  const roundTrip = (value: unknown) => {
    const [wire] = handler.serialize({ value });
    try {
      handler.deserialize(wire);
    } catch (e) {
      return e;
    }
    return undefined;
  };

  it('EngineError は code ごと届く', () => {
    const e = roundTrip(new EngineError('BUSY', '重い処理の最中です'));
    expect(e).toBeInstanceOf(EngineError);
    expect(e).toMatchObject({ code: 'BUSY', message: '重い処理の最中です' });
  });

  it('ほかのエラーは Comlink のやり方のまま', () => {
    const e = roundTrip(new Error('ふつうのエラー'));
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(EngineError);
    expect((e as Error).message).toBe('ふつうのエラー');
  });
});
