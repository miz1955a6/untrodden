// 画面から地図(MapLibre)を動かすための入れ物。地図は 1 枚だけで、画面を切り替えても破棄しない
import { createContext, useContext } from 'react';
import type { Map as MlMap } from 'maplibre-gl';

export const MapContext = createContext<MlMap | null>(null);

/** 地図の準備ができるまでは null */
export const useMap = () => useContext(MapContext);
