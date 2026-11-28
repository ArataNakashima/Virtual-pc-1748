import { useEffect, useMemo, useState } from 'react';
import Icon from './Icon';

/** 同じワークスペースの CSS / JS を <style> / <script> として埋め込み、1 枚の HTML にする */
function build(files: Record<string, string>, name: string): string {
  const inline = (s: string) => s.replace(/<\/(script|style)/gi, '<\\/$1');
  return (files[name] ?? '')
    .replace(/<link\b[^>]*href=["']([\w.-]+\.css)["'][^>]*>/gi, (m, h: string) => (h in files ? `<style>${inline(files[h])}</style>` : m))
    .replace(/<script\b([^>]*)\ssrc=["']([\w.-]+\.js)["']([^>]*)>\s*<\/script>/gi, (m, a: string, s: string, b: string) =>
      s in files ? `<script${a}${b}>${inline(files[s])}</script>` : m,
    );
}

export default function HtmlPreview({ files, active }: { files: Record<string, string>; active: string }) {
  const htmls = useMemo(() => Object.keys(files).filter((f) => f.endsWith('.html')).sort(), [files]);
  const [target, setTarget] = useState('index.html');
  const [nonce, setNonce] = useState(0);

  // アクティブなファイルが HTML ならそれを追従する
  useEffect(() => {
    if (active.endsWith('.html')) setTarget(active);
  }, [active]);

  const name = target in files ? target : htmls[0];
  const doc = useMemo(() => (name ? build(files, name) : ''), [files, name]);
  const [shown, setShown] = useState(doc);
  useEffect(() => {
    const t = window.setTimeout(() => setShown(doc), 250); // 入力のたびに再描画しない
    return () => window.clearTimeout(t);
  }, [doc]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-rail bg-panel px-2 py-1">
        <span className="font-semibold">プレビュー</span>
        <select className="field" aria-label="プレビューする HTML" value={name ?? ''} onChange={(e) => setTarget(e.target.value)} disabled={!htmls.length}>
          {htmls.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
        <button className="btn btn-quiet ml-auto" onClick={() => setNonce((n) => n + 1)} aria-label="再読み込み" disabled={!name}>
          <Icon name="restart" />
          再読み込み
        </button>
      </div>
      <div className="min-h-0 flex-1 bg-white">
        {name ? (
          <iframe
            key={nonce}
            title="HTML プレビュー"
            sandbox="allow-scripts allow-forms allow-modals"
            srcDoc={shown}
            className="h-full w-full border-0 bg-white"
          />
        ) : (
          <p className="p-4 text-[#1b2231]">.html ファイルを作成すると、ここにプレビューが表示されます。</p>
        )}
      </div>
    </div>
  );
}
