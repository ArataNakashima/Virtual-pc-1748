import { useCallback, useEffect, useRef, useState } from 'react';
import { useVm, vm } from '../lib/vm';
import { GlScaler, type GlOpts } from '../lib/glScaler';
import type { VmSettings } from '../lib/settings';

/**
 * v86 の screen_container（先頭の div = テキストモード、先頭の canvas = グラフィックモード）に
 * WebGL スケーラー用の canvas を 3 つ目として足している。
 */
export default function VmScreen({ settings }: { settings: VmSettings }) {
  const v = useVm();
  const wrap = useRef<HTMLDivElement>(null);
  const glEl = useRef<HTMLCanvasElement>(null);
  const [guest, setGuest] = useState({ graphical: false, w: 720, h: 400 });
  const [glOn, setGlOn] = useState(false);
  const [glFail, setGlFail] = useState(false);
  const [focused, setFocused] = useState(false);
  const setScreen = useCallback((el: HTMLDivElement | null) => {
    vm.setScreen(el);
  }, []);

  const opts = useRef<GlOpts>({ filter: 'linear', integer: false, zoom: 'fit', box: () => ({ w: 0, h: 0 }) });
  opts.current = {
    filter: settings.filter,
    integer: settings.integerScale,
    zoom: settings.zoom,
    box: () => ({ w: wrap.current?.clientWidth ?? 0, h: wrap.current?.clientHeight ?? 0 }),
  };

  // ゲストの画面モード（テキスト / グラフィック）と解像度を canvas の状態から読み取る
  useEffect(() => {
    const read = () => {
      const c = wrap.current?.querySelector<HTMLCanvasElement>('canvas[data-role="v86"]');
      const g = !!c && c.style.display !== 'none' && c.width > 0;
      const next = g && c ? { graphical: true, w: c.width, h: c.height } : { graphical: false, w: 720, h: 400 };
      setGuest((p) => (p.graphical === next.graphical && p.w === next.w && p.h === next.h ? p : next));
    };
    read();
    const id = window.setInterval(read, 400);
    const off = vm.screen.on(read);
    return () => {
      window.clearInterval(id);
      off();
    };
  }, []);

  // WebGL スケーラー
  useEffect(() => {
    const el = glEl.current;
    if (!el) return;
    if (settings.renderer !== 'webgl' || !guest.graphical) {
      el.style.display = 'none';
      setGlOn(false);
      return;
    }
    const sc = GlScaler.create(el);
    if (!sc) {
      setGlFail(true);
      setGlOn(false);
      return;
    }
    setGlFail(false);
    el.style.display = 'block';
    setGlOn(true);
    sc.start(
      () => wrap.current?.querySelector<HTMLCanvasElement>('canvas[data-role="v86"]') ?? null,
      () => opts.current,
    );
    return () => {
      sc.stop();
      el.style.display = 'none';
      setGlOn(false);
    };
  }, [settings.renderer, guest.graphical]);

  // CSS 拡大（WebGL 未使用時）。v86 の screen_set_scale で拡大する
  useEffect(() => {
    const w = wrap.current;
    if (!w) return;
    const apply = () => {
      if (!w.clientWidth) return;
      let s = 1;
      if (!glOn) {
        if (settings.zoom === 'fit') s = guest.graphical ? Math.min(w.clientWidth / guest.w, w.clientHeight / guest.h) : 1;
        else s = Number(settings.zoom) || 1;
        if (settings.integerScale) s = Math.max(1, Math.floor(s));
      }
      s = Math.max(0.25, s);
      vm.setScale(s, s);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(w);
    return () => ro.disconnect();
  }, [settings.zoom, settings.integerScale, guest, glOn, v.status]);

  const showOverlay = v.status === 'off' || v.status === 'loading' || v.status === 'error';

  return (
    <div
      ref={wrap}
      tabIndex={0}
      aria-label="仮想マシンの画面。クリックするとキーボード入力が仮想マシンへ渡ります"
      className={`relative grid h-full w-full place-items-center overflow-hidden bg-black outline-none ${glOn ? 'gl-on' : ''} ${focused ? 'ring-2 ring-inset ring-cpu' : ''}`}
      onFocus={() => {
        setFocused(true);
        vm.setCapture(true);
      }}
      onBlur={() => {
        setFocused(false);
        vm.setCapture(false);
      }}
    >
      <div ref={setScreen} className="relative">
        <div style={{ whiteSpace: 'pre', font: '14px monospace', lineHeight: '14px' }} />
        <canvas data-role="v86" style={{ display: 'none' }} />
        <canvas ref={glEl} data-role="gl" style={{ display: 'none' }} />
      </div>

      {v.isOn && !focused && (
        <p className="pointer-events-none absolute bottom-2 left-3 text-[12px] text-haze">
          画面をクリックすると、キー入力が仮想マシンへ渡ります
        </p>
      )}
      {glFail && (
        <p className="pointer-events-none absolute right-3 top-2 text-[12px] text-warn">
          WebGL を使えないため CSS 拡大で表示しています
        </p>
      )}

      {showOverlay && (
        <div className="absolute inset-0 grid place-items-center bg-black/85 p-6 text-center">
          <div className="max-w-md space-y-2">
            {v.status === 'loading' && (
              <>
                <p>起動しています…</p>
                {v.progress && <p className="text-haze">{v.progress}</p>}
              </>
            )}
            {v.status === 'off' && (
              <>
                <p>仮想マシンは停止しています</p>
                <p className="text-haze">「起動」を押すと、BIOS 設定の構成で電源が入ります。</p>
              </>
            )}
            {v.status === 'error' && (
              <>
                <p className="font-semibold text-bad">起動できませんでした</p>
                <p className="whitespace-pre-wrap break-words text-haze">{v.error}</p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
