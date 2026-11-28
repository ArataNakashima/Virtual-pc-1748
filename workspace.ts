import { useCallback, useEffect, useRef, useState } from 'react';
import { getStore } from './storage';
import type { VmController } from './vm';

/**
 * エディタが編集するファイル群。
 *  - 正本はブラウザ側（IndexedDB）。保存のたびに v86 の 9p 共有フォルダ（ゲストの /mnt）へも書き込む。
 *  - ext4 などのディスクイメージの中身はブラウザから直接読めないため、
 *    「仮想ストレージ内のファイル」は 9p 共有フォルダ経由で扱う。
 *  - ディレクトリは扱わない（フラットなファイル名のみ）。
 */
const PREFIX = 'ws/';
const te = new TextEncoder();
const td = new TextDecoder();

const SAMPLE: Record<string, string> = {
  'main.py': `import platform
import time

print("Hello from the v86 guest!")
print(platform.platform())

t = time.time()
total = sum(i * i for i in range(2_000_000))
print("sum of squares:", total, "in", round(time.time() - t, 2), "s")
`,
  'index.html': `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <title>preview</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <h1>HTML プレビュー</h1>
  <p>編集するとリアルタイムで更新されます。</p>
  <button id="b">クリック</button>
  <script src="app.js"></script>
</body>
</html>
`,
  'style.css': `body { font-family: system-ui, sans-serif; margin: 2rem; color: #1b2231; }
h1 { border-bottom: 3px solid #3da3ea; padding-bottom: .3rem; }
button { padding: .4rem 1rem; }
`,
  'app.js': `let n = 0;
document.getElementById('b').addEventListener('click', (e) => {
  e.target.textContent = 'クリック回数: ' + ++n;
});
`,
};

export const FILE_NAME = /^[\w.-]+$/;

export function useWorkspace(vm: VmController, notify: (msg: string) => void) {
  const [files, setFiles] = useState<Record<string, string>>({});
  const [active, setActive] = useState('main.py');
  const [ready, setReady] = useState(false);
  const ref = useRef(files);
  const timers = useRef(new Map<string, number>());

  const update = (next: Record<string, string>) => {
    ref.current = next;
    setFiles(next);
  };

  const persist = useCallback(
    async (name: string, text: string) => {
      await getStore('indexeddb').put(PREFIX + name, te.encode(text));
      await vm.pushFile(name, text);
    },
    [vm],
  );

  // 初回読み込み
  useEffect(() => {
    let alive = true;
    (async () => {
      const store = getStore('indexeddb');
      const loaded: Record<string, string> = {};
      for (const k of await store.keys(PREFIX)) {
        const b = await store.get(k);
        if (b) loaded[k.slice(PREFIX.length)] = td.decode(b);
      }
      if (!Object.keys(loaded).length) {
        for (const [k, v] of Object.entries(SAMPLE)) {
          loaded[k] = v;
          await store.put(PREFIX + k, te.encode(v));
        }
      }
      if (!alive) return;
      update(loaded);
      setActive('main.py' in loaded ? 'main.py' : Object.keys(loaded).sort()[0]);
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // VM 起動のたびに全ファイルを 9p 共有フォルダへ流し込む
  useEffect(
    () =>
      vm.started.on(() => {
        for (const [k, v] of Object.entries(ref.current)) void vm.pushFile(k, v);
      }),
    [vm],
  );

  const edit = useCallback(
    (name: string, text: string) => {
      update({ ...ref.current, [name]: text });
      const t = timers.current.get(name);
      if (t) window.clearTimeout(t);
      timers.current.set(
        name,
        window.setTimeout(() => {
          timers.current.delete(name);
          void persist(name, text);
        }, 500),
      );
    },
    [persist],
  );

  const flush = useCallback(
    async (name: string) => {
      const t = timers.current.get(name);
      if (t) {
        window.clearTimeout(t);
        timers.current.delete(name);
      }
      if (name in ref.current) await persist(name, ref.current[name]);
    },
    [persist],
  );

  const create = useCallback(
    (name: string) => {
      if (!FILE_NAME.test(name)) return notify('ファイル名は英数字・_・.・- のみ使えます');
      if (name in ref.current) return notify(`${name} は既に存在します`);
      update({ ...ref.current, [name]: '' });
      setActive(name);
      void persist(name, '');
    },
    [notify, persist],
  );

  const remove = useCallback(async (name: string) => {
    const next = { ...ref.current };
    delete next[name];
    update(next);
    await getStore('indexeddb').remove(PREFIX + name);
    setActive((a) => (a === name ? (Object.keys(next).sort()[0] ?? '') : a));
  }, []);

  /** ゲスト側で変更・作成されたファイルを取り込む */
  const pull = useCallback(async () => {
    if (!vm.fsReady) return notify('VM が起動していないか、共有フォルダ(9p)が無効です');
    const names = new Set([...Object.keys(ref.current), ...vm.listGuestFiles()]);
    let changed = 0;
    const next = { ...ref.current };
    for (const n of names) {
      if (!FILE_NAME.test(n)) continue;
      const text = await vm.pullFile(n);
      if (text !== undefined && text !== next[n]) {
        next[n] = text;
        changed++;
        await getStore('indexeddb').put(PREFIX + n, te.encode(text));
      }
    }
    update(next);
    notify(changed ? `${changed} 件のファイルをゲストから取り込みました` : 'ゲスト側に変更はありません');
  }, [vm, notify]);

  return { files, active, setActive, ready, edit, flush, create, remove, pull };
}

export type Workspace = ReturnType<typeof useWorkspace>;
