import { asset } from './paths';

export interface Probe {
  ok: boolean;
  size: number;
  reason?: string;
}

/**
 * HEAD で存在確認する。Vite の dev サーバーは存在しないファイルにも index.html を 200 で返すため、
 * content-type が text/html の場合は「無い」と判定する。
 */
export async function probe(url: string): Promise<Probe> {
  try {
    const r = await fetch(url, { method: 'HEAD' });
    const type = r.headers.get('content-type') ?? '';
    if (!r.ok || type.includes('text/html')) return { ok: false, size: 0, reason: `HTTP ${r.status}` };
    return { ok: true, size: Number(r.headers.get('content-length') ?? 0) };
  } catch (e) {
    return { ok: false, size: 0, reason: e instanceof Error ? e.message : String(e) };
  }
}

// 新しい v86 は V86、古いものは V86Starter という名前で公開している
const pick = (m: any): any => m?.V86 ?? m?.V86Starter ?? m?.default?.V86 ?? m?.default?.V86Starter;

let pending: Promise<any> | null = null;

/** public/v86/libv86.js（クラシックスクリプト）→ libv86.mjs の順に読み込んで V86 クラスを返す */
export function loadV86(): Promise<any> {
  const w = window as any;
  if (pick(w)) return Promise.resolve(pick(w));
  if (!pending) {
    pending = (async () => {
      const js = asset('v86/libv86.js');
      if ((await probe(js)).ok) {
        await new Promise<void>((resolve, reject) => {
          const s = document.createElement('script');
          s.src = js;
          s.onload = () => resolve();
          s.onerror = () => reject(new Error(`${js} の読み込みに失敗しました`));
          document.head.appendChild(s);
        });
        if (pick(w)) return pick(w);
      }
      const mjs = asset('v86/libv86.mjs');
      if ((await probe(mjs)).ok) {
        const ctor = pick(await import(/* @vite-ignore */ mjs));
        if (ctor) return ctor;
      }
      throw new Error('v86 のランタイムが見つかりません。`npm run setup:v86` を実行するか、public/v86/ に libv86.js と v86.wasm を置いてください。');
    })();
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}
