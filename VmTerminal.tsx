import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { vm } from '../lib/vm';

/** ゲストの ttyS0（シリアル）と xterm.js をつなぐ。ゲスト側に console=ttyS0 と getty が必要。 */
export default function VmTerminal() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const term = new Terminal({
      fontFamily: '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      theme: { background: '#10151f', foreground: '#e7ebf4', cursor: '#3da3ea', selectionBackground: '#3b4965' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);

    const doFit = () => {
      if (!el.clientWidth) return; // 非表示タブのときは何もしない
      try {
        fit.fit();
      } catch {
        /* 初期化前 */
      }
    };
    doFit();
    const ro = new ResizeObserver(doFit);
    ro.observe(el);

    const input = term.onData((d) => vm.sendSerial(d));
    const offOut = vm.serial.on((bytes) => term.write(bytes));
    const offReset = vm.reset.on(() => term.reset());
    term.write('\x1b[2mシリアルコンソール (ttyS0) — ゲストが起動すると出力が表示されます\x1b[0m\r\n');

    return () => {
      offOut();
      offReset();
      input.dispose();
      ro.disconnect();
      term.dispose();
    };
  }, []);

  return <div ref={host} className="h-full w-full bg-[#10151f] p-2" onFocus={() => vm.setCapture(false)} />;
}
