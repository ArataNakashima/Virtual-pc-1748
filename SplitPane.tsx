import { Fragment, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

/** 横方向に並ぶリサイズ可能なペイン。幅が狭い画面では縦積みにする。 */
export default function SplitPane({ panes, initial, min = 14 }: { panes: ReactNode[]; initial: number[]; min?: number }) {
  const [sizes, setSizes] = useState(initial);
  const [drag, setDrag] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const begin = (i: number) => (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const total = box.current?.clientWidth ?? 1;
    const x0 = e.clientX;
    const a0 = sizes[i];
    const b0 = sizes[i + 1];
    setDrag(true); // iframe や canvas がポインタを奪わないようにする
    const move = (ev: PointerEvent) => {
      const dx = ((ev.clientX - x0) / total) * 100;
      const a = Math.min(Math.max(a0 + dx, min), a0 + b0 - min);
      setSizes((s) => s.map((v, k) => (k === i ? a : k === i + 1 ? a0 + b0 - a : v)));
    };
    const up = () => {
      setDrag(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div ref={box} className="flex h-full w-full flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
      {panes.map((p, i) => (
        <Fragment key={i}>
          <section
            style={{ '--grow': sizes[i] } as CSSProperties}
            className={`relative h-[70vh] min-w-0 shrink-0 lg:h-auto lg:shrink lg:[flex:var(--grow)_1_0%] ${drag ? 'pointer-events-none' : ''}`}
          >
            {p}
          </section>
          {i < panes.length - 1 && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="ペインの幅を調整"
              onPointerDown={begin(i)}
              className="hidden w-1.5 shrink-0 cursor-col-resize bg-rail/60 transition-colors hover:bg-cpu/70 lg:block"
            />
          )}
        </Fragment>
      ))}
    </div>
  );
}
