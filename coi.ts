/**
 * GitHub Pages のようにレスポンスヘッダーを設定できないホスティング向け。
 * public/coi-sw.js（Service Worker）が COOP / COEP を付け足し、crossOriginIsolated（SharedArrayBuffer）を有効にする。
 * すでに isolated（ヘッダーを設定できるホスト / dev サーバー）の場合は何もしない。
 * 初回アクセスでは Service Worker の有効化のためにページを 1 回だけ再読み込みする。
 */
export function enableCrossOriginIsolation(): void {
  if (window.crossOriginIsolated || !window.isSecureContext || !('serviceWorker' in navigator)) return;
  const KEY = 'v86wb.coi.reloaded';
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}coi-sw.js`)
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      // 再読み込みを 1 回で止める（ヘッダーが付かない環境での無限ループ防止）
      if (window.crossOriginIsolated || sessionStorage.getItem(KEY)) return;
      sessionStorage.setItem(KEY, '1');
      window.location.reload();
    })
    .catch((e) => console.warn('COOP/COEP 用 Service Worker を登録できませんでした', e));
}
