// 画面から session の状態を読む。操作は session の関数を呼ぶだけ
import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { useStore } from 'zustand';
import type { Session, SessionState } from '../app/session';
import type { UntroddenDB } from '../infra/db/db';

interface Ctx {
  session: Session;
  /** 読むだけ。書き込みは Worker の engine だけが行う */
  db: UntroddenDB;
}

const SessionContext = createContext<Ctx | null>(null);

export function SessionProvider({ value, children }: { value: Ctx; children: ReactNode }) {
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

function useCtx(): Ctx {
  const c = useContext(SessionContext);
  if (!c) throw new Error('SessionProvider の外では使えません');
  return c;
}

export const useSession = () => useCtx().session;
export const useDb = () => useCtx().db;

export function useSessionState<T>(selector: (s: SessionState) => T): T {
  return useStore(useCtx().session.store, selector);
}
