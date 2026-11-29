// 地図の吹き出しを画面の側から閉じるための口。地図は 1 枚だけなので、出ている吹き出しも 1 つだけ
let closeCurrent: (() => void) | null = null;

/** MapView が吹き出しの閉じ方を登録する。外すときは null */
export function registerPopupCloser(close: (() => void) | null): void {
  closeCurrent = close;
}

/** いま出ている吹き出しを閉じる(画面の切り替えや、ボタンで地図を動かしたとき) */
export function closeMapPopup(): void {
  closeCurrent?.();
}
