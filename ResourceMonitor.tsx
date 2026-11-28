import { useEffect, useState, type ReactNode } from 'react';
import { vm, type Sample } from '../lib/vm';
import Icon from './Icon';

const N = 60; // 60 サンプル = 直近 60 秒
const rate = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB/s` : `${Math.round(b / 1024)} KB/s`);

type Line = { v: number[]; cls: string };

function Graph({ lines, max }: { lines: Line[]; max: number }) {
  return (
    <svg viewBox={`0 0 ${N} 100`} preserveAspectRatio="none" className="h-full w-full" aria-hidden="true">
      {[25, 50, 75].map((y) => (
        <line key={`h${y}`} x1="0" x2={N} y1={y} y2={y} className="stroke-rail" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      ))}
      {[10, 20, 30, 40, 50].map((x) => (
        <line key={`v${x}`} x1={x} x2={x} y1="0" y2="100" className="stroke-rail" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      ))}
      {lines.map((l, i) => {
        if (l.v.length < 2) return null;
        const pts = l.v.map((y, k) => `${N - (l.v.length - 1 - k)},${100 - Math.min(1, Math.max(0, y / max)) * 100}`);
        return (
          <g key={i} className={l.cls}>
            <polygon points={`${N - (l.v.length - 1)},100 ${pts.join(' ')} ${N},100`} fill="currentColor" fillOpacity="0.2" />
            <polyline points={pts.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          </g>
        );
      })}
    </svg>
  );
}

function Tile({ title, value, sub, accent, children }: { title: string; value: string; sub: string; accent: string; children: ReactNode }) {
  return (
    <div className={`flex min-w-0 flex-1 flex-col gap-1 border bg-bench p-2 ${accent}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold text-paper">{title}</span>
        <span className="text-[15px] text-paper">{value}</span>
      </div>
      <div className="h-20 border border-rail bg-panel">{children}</div>
      <div className="truncate text-[12px] text-haze">{sub}</div>
    </div>
  );
}

/** タスクマネージャー風のパネル。CPU・RAM は v86 が直接は公開していないため推定値。 */
export default function ResourceMonitor({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const [hist, setHist] = useState<Sample[]>([]);

  useEffect(() => {
    const a = vm.sample.on((s) => setHist((h) => [...h.slice(-(N - 1)), s]));
    const b = vm.reset.on(() => setHist([]));
    return () => {
      a();
      b();
    };
  }, []);

  const last = hist[hist.length - 1];
  const dr = hist.map((h) => h.diskR);
  const dw = hist.map((h) => h.diskW);
  const dmax = Math.max(256 * 1024, ...dr, ...dw);

  return (
    <section aria-label="リソースモニター" className="border-t border-rail bg-panel">
      <button
        className="flex w-full items-center gap-2 px-3 py-1 text-left text-haze hover:text-paper"
        onClick={onToggle}
        aria-expanded={open}
      >
        <span className={open ? '' : '-rotate-90'}>
          <Icon name="chevron" />
        </span>
        <span className="font-semibold text-paper">リソースモニター</span>
        <span>1 秒ごとに更新</span>
      </button>

      {open && (
        <div className="flex flex-col gap-2 px-3 pb-3 md:flex-row">
          <Tile
            title="仮想 CPU"
            accent="border-cpu/60"
            value={last ? `${Math.round(last.cpu * 100)}%` : '—'}
            sub={last ? `${last.mips.toFixed(1)} MIPS（直近ピーク比で推定）` : '停止中'}
          >
            <div className="h-full text-cpu">
              <Graph lines={[{ v: hist.map((h) => h.cpu), cls: 'text-cpu' }]} max={1} />
            </div>
          </Tile>

          <Tile
            title="仮想 RAM"
            accent="border-mem/60"
            value={last ? (last.ramUsed >= 0 ? `${Math.round(last.ramUsed)} / ${last.ramTotal} MB` : `— / ${last.ramTotal} MB`) : '—'}
            sub="メモリをサンプリングし、0 以外のページの割合から推定"
          >
            <Graph lines={[{ v: hist.map((h) => (h.ramUsed < 0 ? 0 : h.ramUsed / h.ramTotal)), cls: 'text-mem' }]} max={1} />
          </Tile>

          <Tile
            title="ディスク I/O"
            accent="border-disk/60"
            value={last ? `読 ${rate(last.diskR)}  書 ${rate(last.diskW)}` : '—'}
            sub="緑: 読み込み / 橙: 書き込み（IDE と 9p 共有フォルダの合計）"
          >
            <Graph
              lines={[
                { v: dr, cls: 'text-disk' },
                { v: dw, cls: 'text-write' },
              ]}
              max={dmax}
            />
          </Tile>
        </div>
      )}
    </section>
  );
}
