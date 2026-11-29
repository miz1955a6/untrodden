// EngineError を Comlink の境界で code ごと受け渡す。Worker 側と、engine を呼ぶ app 側の両方で 1 度呼ぶ
import * as Comlink from 'comlink';
import type { EngineErrorCode } from './engine.api';
import { EngineError } from './engine.api';

interface WireEngineError {
  engineError: true;
  code: EngineErrorCode;
  message: string;
}

const isWire = (v: unknown): v is WireEngineError =>
  typeof v === 'object' && v !== null && (v as WireEngineError).engineError === true;

export function registerEngineErrors(): void {
  const original = Comlink.transferHandlers.get('throw')!;
  Comlink.transferHandlers.set('throw', {
    canHandle: original.canHandle,
    serialize(thrown) {
      const value = (thrown as { value: unknown }).value;
      if (value instanceof EngineError) {
        const wire: WireEngineError = {
          engineError: true,
          code: value.code,
          message: value.message,
        };
        return [wire, []];
      }
      return original.serialize(thrown);
    },
    deserialize(serialized) {
      if (isWire(serialized)) throw new EngineError(serialized.code, serialized.message);
      return original.deserialize(serialized);
    },
  });
}
