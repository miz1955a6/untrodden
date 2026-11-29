// S-06 初回設定(最初の 1 回だけ)。位置情報の許可 → 自宅の位置 → 近所の範囲 → 道路データの取得
import { useEffect, useState } from 'react';
import type { LngLat } from '../../core/geo/haversine';
import type { Settings } from '../../core/model';
import { circleBounds } from '../map/data';
import { homeBoundary, setSource } from '../map/geojson';
import { useMap } from '../map/MapContext';
import { Banner } from '../parts/Banner';
import { useSession, useSessionState } from '../session';
import { formatKm } from '../format';
import { isStandalone } from '../standalone';
import styles from './screens.module.css';

type Step = 'install' | 'permission' | 'pin' | 'radius' | 'fetch';
const ORDER: Step[] = ['permission', 'pin', 'radius', 'fetch'];
const RADII: { value: Settings['radiusM']; label: string }[] = [
  { value: 500, label: '500m' },
  { value: 1000, label: '1km' },
  { value: 2000, label: '2km' },
];

export function SetupScreen() {
  const session = useSession();
  const map = useMap();
  const [step, setStep] = useState<Step>(() => (isStandalone() ? 'permission' : 'install'));
  const [denied, setDenied] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [home, setHome] = useState<LngLat | null>(null);
  /** 許可したときの現在地。地図の準備が後になっても、そこを中心にする */
  const [located, setLocated] = useState<LngLat | null>(null);

  useEffect(() => {
    if (map && located) map.jumpTo({ center: [located[0], located[1]], zoom: 16 });
  }, [map, located]);
  const [radius, setRadius] = useState<Settings['radiusM']>(1000);

  const preview = (center: LngLat, r: number) => {
    if (!map) return;
    setSource(map, 'home', homeBoundary(center, r));
    map.fitBounds(circleBounds(center, r), { padding: 48, duration: 300 });
  };

  const allow = async () => {
    setLocating(true);
    try {
      const fix = await session.locate();
      setDenied(null);
      setLocated(fix.lngLat);
      setStep('pin');
    } catch (e) {
      const code = (e as { code?: string }).code;
      setDenied(
        code === 'denied'
          ? '位置情報が許可されていません。設定アプリ →「プライバシーとセキュリティ」→「位置情報サービス」で、Safari の Web サイト(またはこのアプリ)を「使用中のみ許可」にしてください。'
          : '現在地を取れませんでした。屋外でもう一度試すか、地図を動かして自宅を探してください。',
      );
    } finally {
      setLocating(false);
    }
  };

  const decidePin = () => {
    if (!map) return;
    const c = map.getCenter();
    const at: LngLat = [c.lng, c.lat];
    setHome(at);
    preview(at, radius);
    setStep('radius');
  };

  const choose = (r: Settings['radiusM']) => {
    setRadius(r);
    if (home) preview(home, r);
  };

  const decideRadius = () => {
    if (!home) return;
    setStep('fetch');
    session.setHome(home, radius).catch((e: unknown) => {
      session.toast(`自宅を保存できませんでした(${e instanceof Error ? e.message : String(e)})`);
      setStep('radius');
    });
  };

  const back = () => {
    const i = ORDER.indexOf(step);
    if (i > 0) setStep(ORDER[i - 1]!);
  };

  const n = ORDER.indexOf(step) + 1;
  const header = n > 0 && <p className={styles.step}>{`${n} / ${ORDER.length}`}</p>;
  const backButton = n > 1 && step !== 'fetch' && (
    <button type="button" className={styles.secondary} onClick={back}>
      戻る
    </button>
  );

  return (
    <div className={styles.layer} data-testid="setup">
      <div />
      {step === 'pin' && (
        <div className={styles.pin} aria-hidden="true">
          📍
        </div>
      )}
      <section className={styles.sheet} aria-labelledby="setup-title">
        {header}
        {step === 'install' && (
          <>
            <h2 id="setup-title">ホーム画面に追加してください</h2>
            <p>
              共有ボタン(□↑)→「ホーム画面に追加」の 2
              手順です。ホーム画面から開くと全画面で使え、記録が消えにくくなります。
            </p>
            <p className={styles.sub}>
              ホーム画面版は Safari と保存領域が別で、ここで設定した内容は引き継がれません。
            </p>
            <div className={styles.sheetActions}>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => setStep('permission')}
              >
                Safari のまま使う
              </button>
            </div>
          </>
        )}
        {step === 'permission' && (
          <>
            <h2 id="setup-title">位置情報を使います</h2>
            <p>
              歩いた道を塗るために使います。歩いた記録は iPhone
              の外に出ません。道路データと背景地図を取りに行くときだけ、歩いた場所のおおよその範囲(約
              1km 四方)が配信元に伝わります。
            </p>
            {denied && <Banner tone="warn">{denied}</Banner>}
            <div className={styles.sheetActions}>
              {denied && (
                <button type="button" className={styles.secondary} onClick={() => setStep('pin')}>
                  地図で探す
                </button>
              )}
              <button
                type="button"
                className={styles.primary}
                disabled={locating}
                onClick={() => void allow()}
              >
                {locating ? '現在地を探しています…' : '許可する'}
              </button>
            </div>
          </>
        )}
        {step === 'pin' && (
          <>
            <h2 id="setup-title">自宅の位置</h2>
            <p>地図を動かして、ピンを自宅に合わせてください。</p>
            <div className={styles.sheetActions}>
              {backButton}
              <button type="button" className={styles.primary} disabled={!map} onClick={decidePin}>
                ここにする
              </button>
            </div>
          </>
        )}
        {step === 'radius' && (
          <>
            <h2 id="setup-title">近所の範囲</h2>
            <p>踏破率を数える範囲です。あとで設定から変えられます。</p>
            <div className={styles.choices} role="group" aria-label="近所の範囲">
              {RADII.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  className={styles.choice}
                  aria-pressed={radius === r.value}
                  onClick={() => choose(r.value)}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <div className={styles.sheetActions}>
              {backButton}
              <button type="button" className={styles.primary} onClick={decideRadius}>
                この範囲にする
              </button>
            </div>
          </>
        )}
        {step === 'fetch' && <FetchStep />}
      </section>
    </div>
  );
}

function FetchStep() {
  const session = useSession();
  const roads = useSessionState((s) => s.roads);
  const home = useSessionState((s) => s.home);
  const finished = !roads.busy && home !== null;
  return (
    <>
      <h2 id="setup-title">道路データの取得</h2>
      {!finished && (
        <p role="status">
          近所の道路データを取得しています {roads.done} / {roads.requested}
          {home !== null &&
            '。混んでいると時間がかかります。先にはじめても、残りは裏で取り続けます。'}
        </p>
      )}
      {finished && (
        <p role="status">
          近所の道 {home.segmentCount.toLocaleString()} 区間、合計 {formatKm(home.totalLengthM)}
          。近所の外も、歩いた場所は自動で塗れます。
        </p>
      )}
      {finished && roads.failed > 0 && (
        <Banner
          tone="error"
          action={{ label: 'もう一度', onClick: () => void session.retryFailed() }}
        >
          道路データを取得できませんでした({roads.failed} 枚)
        </Banner>
      )}
      {finished && roads.deferred > 0 && (
        <Banner tone="info">1 日に取れる量を超えたので、残りは明日取ります</Banner>
      )}
      <div className={styles.sheetActions}>
        <button
          type="button"
          className={styles.primary}
          // 自宅が決まれば取得の途中でも始められる。残りは S-01 で進捗を出しながら取り続ける
          disabled={home === null}
          onClick={() => session.completeSetup()}
        >
          はじめる
        </button>
      </div>
    </>
  );
}
