import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans-jp/400.css';
import '@fontsource/ibm-plex-sans-jp/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './monacoSetup';
import './index.css';
import App from './App';
import { enableCrossOriginIsolation } from './lib/coi';

// 本番ビルドで、ホスト側が COOP/COEP を付けない場合だけ Service Worker で補う（GitHub Pages 向け）
if (import.meta.env.PROD) enableCrossOriginIsolation();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
