// GitHub Pages など、HTTP レスポンスヘッダーを設定できないホスティング向けの Service Worker。
// 同一オリジンのレスポンスに COOP / COEP を付け足して crossOriginIsolated（SharedArrayBuffer）を有効にする。
// キャッシュはしない（素通しでヘッダーだけ追加する）。
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.status === 0) return response; // opaque なレスポンスは変更できない
        const headers = new Headers(response.headers);
        headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      })
      .catch((error) => {
        console.error('[coi-sw]', error);
        return Response.error();
      }),
  );
});
