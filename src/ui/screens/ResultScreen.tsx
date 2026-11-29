// S-03 散歩の結果。散歩はこの画面を出した時点で保存済み
import { useEffect, useState } from 'react';
import { useWalkTrack } from '../map/useWalkTrack';
import { prefersReducedMotion } from '../parts/useNow';
import { useSession, useSessionState } from '../session';
import { DeleteWalkDialog } from './DeleteWalkDialog';
import { formatDuration, formatKm, formatPercent } from '../format';
import styles from './screens.module.css';

const COUNT_UP_MS = 1_500;
const MAX_STREETS = 3;
const NO_IDS: string[] = [];
const RESULT_PADDING = { top: 80, bottom: 320, left: 40, right: 40 };

/** 地図を寄せ終わるのを待ってから塗り始める */
const REVEAL_DELAY_MS = 600;
/** 新しい区間をすべて塗り終えるまでの長さの上限 */
const REVEAL_TOTAL_MS = 2_500;
/** 1 区間ずつの間隔(区間が多いときは 1 回に複数塗って全体を上限に収める) */
const REVEAL_STEP_MS = { min: 60, max: 400 };

/**
 * 新しく塗れた区間を、歩いた順に端から塗っていく(画面設計書 S-03「演出の順番」の 3)。
 * 「動きを減らす」か新しい区間が無ければ、最初から塗り終えた状態にする。画面を触ると飛ばせる
 */
function usePaintReveal(ids: readonly string[]): { done: boolean } {
  const session = useSession();
  const [done, setDone] = useState(() => ids.length === 0 || prefersReducedMotion());
  useEffect(() => {
    if (done) return;
    session.holdSegments([...ids]);
    const stepMs = Math.min(
      REVEAL_STEP_MS.max,
      Math.max(REVEAL_STEP_MS.min, REVEAL_TOTAL_MS / ids.length),
    );
    const perStep = Math.max(1, Math.ceil(ids.length / (REVEAL_TOTAL_MS / stepMs)));
    let shown = 0;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      shown += perStep;
      if (shown >= ids.length) {
        session.holdSegments(null);
        setDone(true);
        return;
      }
      session.holdSegments(ids.slice(shown));
      timer = setTimeout(step, stepMs);
    };
    timer = setTimeout(step, REVEAL_DELAY_MS);
    // 画面のどこかを触ったら演出を飛ばす
    const skipNow = () => {
      clearTimeout(timer);
      session.holdSegments(null);
      setDone(true);
    };
    window.addEventListener('pointerdown', skipNow, { once: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', skipNow);
      session.holdSegments(null);
    };
  }, [session, ids, done]);
  return { done };
}

/** 踏破率を散歩前から散歩後へ動かす(「動きを減らす」なら最後の値だけ)。start まで散歩前のまま */
function useCountUp(from: number | null, to: number | null, start: boolean): number | null {
  const [value, setValue] = useState(() => (prefersReducedMotion() ? to : from));
  useEffect(() => {
    if (!start || from === null || to === null || prefersReducedMotion()) return;
    const t0 = performance.now();
    let raf = 0;
    const tick = () => {
      const k = Math.min(1, (performance.now() - t0) / COUNT_UP_MS);
      setValue(from + (to - from) * (1 - (1 - k) ** 3));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [from, to, start]);
  return value;
}

/** 道路データが届く前に結果を出したときの添え書き。届いた分は地図と履歴に塗られる */
const PENDING_NOTE = '届いたら自動で塗ります。塗れた区間は地図と履歴で見られます';

export function ResultScreen() {
  const session = useSession();
  const result = useSessionState((s) => s.result);
  const roadsPending = useSessionState((s) => s.resultRoadsPending);
  // 今日の軌跡を地図に出し、全体が収まるように寄せる
  const { walk } = useWalkTrack(result?.walkId, RESULT_PADDING);
  const [confirming, setConfirming] = useState(false);

  const reveal = usePaintReveal(result?.newSegmentIds ?? NO_IDS);
  const percent = useCountUp(
    result?.percentBefore ?? null,
    result?.percentAfter ?? null,
    reveal.done,
  );
  if (!result) return null;

  const count = result.newSegmentIds.length;
  const before = result.percentBefore;
  const after = result.percentAfter;
  const smallGain = before === null || after === null || after - before < 0.1;
  const streets = result.firstNamedStreets;
  const summary = walk && (
    <p className={styles.sub}>
      {formatKm(walk.distanceM)}・
      {formatDuration((walk.endedAt ?? walk.startedAt) - walk.startedAt)}
      {walk.gapMs > 0 && `(途切れ ${formatDuration(walk.gapMs)})`}
    </p>
  );

  return (
    <div className={styles.layer} data-testid="result">
      <div />
      <section className={styles.result} aria-label="散歩の結果">
        {count === 0 ? (
          <>
            <div className={styles.bigNumber}>
              {roadsPending
                ? '道路データを取りに行っています'
                : walk?.source === 'gpx'
                  ? '知っている道だけの散歩でした'
                  : '今日は知っている道を歩きました'}
            </div>
            {summary}
            {roadsPending && <p className={styles.sub}>{PENDING_NOTE}</p>}
          </>
        ) : (
          <>
            {reveal.done && result.milestone !== undefined && (
              <p className={styles.milestone}>{result.milestone}% 達成</p>
            )}
            {reveal.done && result.newCells.length > 0 && (
              <p className={styles.milestone}>マスを制覇 +{result.newCells.length}</p>
            )}
            <h2>新しく塗った区間</h2>
            <div className={styles.bigNumber} style={{ fontSize: smallGain ? 48 : 34 }}>
              +{count}
            </div>
            {before !== null && after !== null && percent !== null && (
              // 塗りの演出の間は散歩前の値だけを出す。「0.0% → 0.0%」のように増えていないと読めるため、
              // 矢印は数字が動き始めてから出す(演出の順番の 4)
              <p aria-label={`踏破率 ${formatPercent(before)} から ${formatPercent(after)}`}>
                {reveal.done && <>{formatPercent(before)} → </>}
                <b style={{ fontSize: smallGain ? 20 : 32 }}>{formatPercent(percent)}</b>
              </p>
            )}
            {summary}
            {roadsPending && <p className={styles.sub}>{PENDING_NOTE}</p>}
            {reveal.done && streets.length > 0 && (
              <ul className={styles.streets}>
                {streets.slice(0, MAX_STREETS).map((s) => (
                  <li key={s}>{s} 初踏破</li>
                ))}
                {streets.length > MAX_STREETS && <li>ほか {streets.length - MAX_STREETS} 本</li>}
              </ul>
            )}
          </>
        )}
        <button type="button" className={styles.primary} onClick={() => session.closeResult()}>
          閉じる
        </button>
        <button type="button" className={styles.textButton} onClick={() => setConfirming(true)}>
          この散歩を破棄
        </button>
      </section>
      {confirming && (
        <DeleteWalkDialog walkId={result.walkId} onClose={() => setConfirming(false)} />
      )}
    </div>
  );
}
