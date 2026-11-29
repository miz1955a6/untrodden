// ホーム画面から開いているか(F-09)。iPhone は navigator.standalone、それ以外は display-mode で判定する
export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}
