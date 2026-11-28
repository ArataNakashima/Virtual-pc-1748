import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Node の process を、@types/node なしで使うための型宣言
declare const process: { env: Record<string, string | undefined> };

// SharedArrayBuffer（crossOriginIsolated）を有効にするためのヘッダー（dev / preview 共通）
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

// GitHub Codespaces のポート転送（*.github.dev）からのアクセスを許可する
const allowedHosts = ['.github.dev'];

export default defineConfig({
  // GitHub Pages（https://<user>.github.io/<repo>/）では、ワークフローが BASE_PATH=/<repo>/ を渡す
  base: process.env.BASE_PATH || '/',
  plugins: [react(), tailwindcss()],
  server: {
    headers: isolation,
    port: 5173,
    host: process.env.CODESPACES ? true : undefined,
    allowedHosts,
  },
  preview: { headers: isolation, allowedHosts },
});
