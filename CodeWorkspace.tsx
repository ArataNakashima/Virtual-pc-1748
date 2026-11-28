import { useRef } from 'react';
import Editor, { type BeforeMount, type OnMount } from '@monaco-editor/react';
import { GUEST_MOUNT_CMD, useVm, vm } from '../lib/vm';
import type { VmSettings } from '../lib/settings';
import type { Workspace } from '../lib/workspace';
import Icon from './Icon';

const LANG: Record<string, string> = { py: 'python', html: 'html', css: 'css', js: 'javascript', json: 'json', sh: 'shell', md: 'markdown' };
const RUNNER: Record<string, string> = { py: 'python3', sh: 'sh', js: 'node' };
const ext = (n: string) => n.split('.').pop() ?? '';

const beforeMount: BeforeMount = (monaco) => {
  monaco.editor.defineTheme('workbench', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#1b2231',
      'editor.lineHighlightBackground': '#232c3f',
      'editorLineNumber.foreground': '#4a5a78',
      'editorCursor.foreground': '#3da3ea',
      'editor.selectionBackground': '#3b4965',
    },
  });
};

export default function CodeWorkspace({
  ws,
  settings,
  onRan,
  notify,
}: {
  ws: Workspace;
  settings: VmSettings;
  onRan: (via: 'serial' | 'keyboard') => void;
  notify: (m: string) => void;
}) {
  const v = useVm();
  const names = Object.keys(ws.files).sort();
  const runnable = !!RUNNER[ext(ws.active)];

  /** エディタの内容を保存し、仮想 PC のターミナルへ送って実行する */
  const run = async () => {
    const name = ws.active;
    const runner = RUNNER[ext(name)];
    if (!runner) return notify('実行できるのは .py / .sh / .js ファイルです');
    if (!v.isOn) return notify('先に仮想マシンを起動してください');
    await ws.flush(name);
    // 端末経由の入力ではタブがコマンド補完になるため、インデントは空白へ変換して送る
    const code = (ws.files[name] ?? '').replace(/\r\n/g, '\n').replace(/\t/g, '    ');
    const cmd =
      settings.runMode === '9p'
        ? `${GUEST_MOUNT_CMD}\nclear\n${runner} /mnt/${name}\n`
        : `cat > /tmp/${name} <<'V86_EOF'\n${code}\nV86_EOF\nclear\n${runner} /tmp/${name}\n`;
    vm.sendToGuest(cmd, settings.inputTarget);
    onRan(settings.inputTarget);
  };

  // Monaco のショートカットから常に最新の関数を呼ぶ
  const runRef = useRef(run);
  runRef.current = run;
  const saveRef = useRef<() => void>(() => {});
  saveRef.current = () => {
    if (!ws.active) return;
    void ws.flush(ws.active);
    notify(`${ws.active} を保存しました`);
  };

  const onMount: OnMount = (editor, monaco) => {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      void runRef.current();
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current());
    editor.onDidFocusEditorText(() => vm.setCapture(false));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-rail bg-panel px-2 py-1">
        <button className="btn btn-primary" disabled={!runnable || !v.isOn} onClick={() => void run()} title="Ctrl/⌘ + Enter">
          <Icon name="play" />
          VM で実行
        </button>
        <button className="btn" disabled={!v.isOn} onClick={() => vm.interrupt()} title="ゲストへ Ctrl+C を送る">
          <Icon name="stop" />
          中断
        </button>
        <button
          className="btn btn-quiet"
          disabled={!vm.fsReady}
          onClick={() => void ws.pull()}
          title="ゲストの共有フォルダ（/mnt）で変更・作成されたファイルを取り込みます"
        >
          <Icon name="download" />
          ゲストから取得
        </button>
      </div>

      <div className="flex items-center gap-0.5 overflow-x-auto border-b border-rail px-2 py-1" role="tablist" aria-label="ファイル">
        {names.map((n) => (
          <span key={n} className="inline-flex items-center">
            <button role="tab" aria-selected={n === ws.active} className="tab" onClick={() => ws.setActive(n)}>
              {n}
            </button>
            {n === ws.active && (
              <button
                className="btn btn-quiet px-1"
                aria-label={`${n} を削除`}
                onClick={() => {
                  if (window.confirm(`${n} を削除しますか？`)) void ws.remove(n);
                }}
              >
                <Icon name="x" size={13} />
              </button>
            )}
          </span>
        ))}
        <button
          className="btn btn-quiet"
          aria-label="新しいファイル"
          onClick={() => {
            const n = window.prompt('新しいファイル名（例: test.py）');
            if (n) ws.create(n.trim());
          }}
        >
          <Icon name="plus" />
        </button>
      </div>

      <div className="min-h-0 flex-1">
        {ws.ready && ws.active ? (
          <Editor
            path={ws.active}
            language={LANG[ext(ws.active)] ?? 'plaintext'}
            value={ws.files[ws.active] ?? ''}
            theme="workbench"
            beforeMount={beforeMount}
            onMount={onMount}
            onChange={(val) => ws.edit(ws.active, val ?? '')}
            options={{
              fontFamily: '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace',
              fontSize: 13,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              automaticLayout: true,
              tabSize: 4,
              insertSpaces: true,
              padding: { top: 8 },
            }}
          />
        ) : (
          <p className="p-4 text-haze">読み込み中…</p>
        )}
      </div>
    </div>
  );
}
