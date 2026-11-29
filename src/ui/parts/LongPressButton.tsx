// 長押しで決まるボタン(S-02 の終了)。押している間は縁が満ちていき、短く押しただけなら案内を出す
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import styles from './parts.module.css';

export const LONG_PRESS_MS = 1_000;
const HINT_MS = 1_500;

export function LongPressButton({
  onLongPress,
  label,
  hint,
  children,
  className,
}: {
  onLongPress: () => void;
  /** 読み上げ用の名前 */
  label: string;
  hint: string;
  children: ReactNode;
  className?: string;
}) {
  const [progress, setProgress] = useState(0);
  const [showHint, setShowHint] = useState(false);
  const raf = useRef<number | null>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = () => {
    if (raf.current !== null) cancelAnimationFrame(raf.current);
    raf.current = null;
  };

  useEffect(
    () => () => {
      stop();
      if (hintTimer.current) clearTimeout(hintTimer.current);
    },
    [],
  );

  const down = () => {
    stop();
    setShowHint(false);
    const t0 = performance.now();
    const tick = () => {
      const p = Math.min(1, (performance.now() - t0) / LONG_PRESS_MS);
      setProgress(p);
      if (p >= 1) {
        raf.current = null;
        setProgress(0);
        onLongPress();
        return;
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };

  const up = () => {
    if (raf.current === null) return;
    stop();
    setProgress(0);
    setShowHint(true);
    if (hintTimer.current) clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setShowHint(false), HINT_MS);
  };

  return (
    <button
      type="button"
      aria-label={label}
      className={`${styles.longPress} ${className ?? ''}`}
      onPointerDown={down}
      onPointerUp={up}
      onPointerLeave={up}
      onPointerCancel={up}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        // キーボードと読み上げでは長押しできないので、Enter / Space で決める
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onLongPress();
        }
      }}
    >
      {children}
      {progress > 0 && (
        <svg className={styles.ring} aria-hidden="true">
          <rect
            x="2"
            y="2"
            rx="30"
            style={{ width: 'calc(100% - 4px)', height: 'calc(100% - 4px)' }}
            pathLength={1}
            strokeDasharray={`${progress} 1`}
          />
        </svg>
      )}
      {showHint && <span className={styles.hint}>{hint}</span>}
    </button>
  );
}
