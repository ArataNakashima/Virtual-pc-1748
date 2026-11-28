import { useCallback, useEffect, useRef, useState } from 'react';
import { GUEST_MOUNT_CMD, useVm, vm } from './lib/vm';
import { loadSettings, saveSettings, type VmSettings } from './lib/settings';
import { useWorkspace } from './lib/workspace';
import type { SnapMeta } from './lib/storage';
import Header from './components/Header';
import SplitPane from './components/SplitPane';
import VmScreen from './components/VmScreen';
import VmTerminal from './components/VmTerminal';
import CodeWorkspace from './components/CodeWorkspace';
import HtmlPreview from './components/HtmlPreview';
import ResourceMonitor from './components/ResourceMonitor';
import BiosSetup from './components/BiosSetup';
import Icon from './components/Icon';

type VmTab = 'display' | 'terminal';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function App() {
  const v = useVm();
  const [settings, setSettings] = useState<VmSettings>(loadSettings);
  const [bios, setBios] = useState(false);
  const [tab, setTab] = useState<VmTab>('display');
  const [dock, setDock] = useState(true);
  const [notice, setNotice] = useState('');
  const noticeTimer = useRef(0);

  const notify = useCallback((m: string) => {
    setNotice(m);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(''), 5000);
  }, []);
  const ws = useWorkspace(vm, notify);

  const patchSettings = (p: Partial<VmSettings>) =>
    setSettings((s) => {
      const next = { ...s, ...p };
      saveSettings(next);
      return next;
    });

  // BIOS で「保存」→ 設定だけ更新 / 「保存して再起動」→ 新しい構成で VM を作り直す
  const apply = (s: VmSettings, restart: boolean) => {
    setSettings(s);
    saveSettings(s);
    setBios(false);
    if (restart) void vm.start(s);
  };

  // スナップショットの復元: ハードウェア構成だけ取り込み、表示設定は今のものを保つ
  const restore = async (m: SnapMeta) => {
    const { ramMB, vgaMB, cmdline, guestRes, enable9p, media, backend } = m.settings;
    patchSettings({ ramMB, vgaMB, cmdline, guestRes, enable9p, media, backend });
    setBios(false);
    try {
      await vm.restoreSnapshot(m);
      notify(`「${m.name}」を復元しました`);
    } catch (e) {
      notify(`復元に失敗しました: ${errText(e)}`);
    }
  };

  const quickSnapshot = async () => {
    notify('スナップショットを保存しています…');
    try {
      const m = await vm.saveSnapshot(`quick ${new Date().toLocaleTimeString()}`);
      notify(`スナップショットを保存しました (${(m.bytes / 1048576).toFixed(1)} MB)`);
    } catch (e) {
      notify(`保存に失敗しました: ${errText(e)}`);
    }
  };

  // ディスクに未保存の変更があるままタブを閉じようとしたら警告する
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (vm.dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, []);

  const tools = !v.isOn;

  const vmPane = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b border-rail bg-panel px-2 py-1">
        <div role="tablist" aria-label="仮想マシンの表示" className="flex items-center gap-1">
          <button role="tab" aria-selected={tab === 'display'} className="tab" onClick={() => setTab('display')}>
            <Icon name="monitor" />
            ディスプレイ
          </button>
          <button role="tab" aria-selected={tab === 'terminal'} className="tab" onClick={() => setTab('terminal')}>
            <Icon name="terminal" />
            ターミナル
          </button>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {tab === 'display' ? (
            <>
              <select
                className="field"
                aria-label="表示倍率"
                value={settings.zoom}
                onChange={(e) => patchSettings({ zoom: e.target.value })}
              >
                <option value="fit">画面に合わせる</option>
                <option value="1">1×</option>
                <option value="2">2×</option>
                <option value="3">3×</option>
              </select>
              <button className="btn btn-quiet" disabled={tools} onClick={() => vm.ctrlAltDel()}>
                Ctrl+Alt+Del
              </button>
              <button className="btn btn-quiet" disabled={tools} onClick={() => vm.lockMouse()}>
                マウス捕捉
              </button>
              <button className="btn btn-quiet" disabled={tools} onClick={() => vm.fullscreen()} aria-label="全画面">
                <Icon name="expand" />
              </button>
            </>
          ) : (
            <>
              <button className="btn btn-quiet" disabled={tools} onClick={() => vm.interrupt()}>
                Ctrl+C
              </button>
              <button
                className="btn btn-quiet"
                disabled={tools}
                onClick={() => vm.sendToGuest(`${GUEST_MOUNT_CMD}\n`, settings.inputTarget)}
                title="9p 共有フォルダをゲストの /mnt にマウントします"
              >
                共有フォルダをマウント
              </button>
            </>
          )}
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <div className={tab === 'display' ? 'absolute inset-0' : 'hidden'}>
          <VmScreen settings={settings} />
        </div>
        <div className={tab === 'terminal' ? 'absolute inset-0' : 'hidden'}>
          <VmTerminal />
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      <Header settings={settings} onBios={() => setBios(true)} onSnapshot={() => void quickSnapshot()} />

      <main className="min-h-0 flex-1">
        <SplitPane
          initial={[36, 36, 28]}
          panes={[
            vmPane,
            <CodeWorkspace
              key="code"
              ws={ws}
              settings={settings}
              notify={notify}
              onRan={(via) => setTab(via === 'serial' ? 'terminal' : 'display')}
            />,
            <HtmlPreview key="preview" files={ws.files} active={ws.active} />,
          ]}
        />
      </main>

      <ResourceMonitor open={dock} onToggle={() => setDock((d) => !d)} />

      {bios && <BiosSetup settings={settings} onApply={apply} onRestore={(m) => void restore(m)} onClose={() => setBios(false)} />}

      {notice && (
        <div role="status" className="fixed bottom-4 left-1/2 z-40 max-w-[90vw] -translate-x-1/2 border border-haze/60 bg-plate px-4 py-2">
          {notice}
        </div>
      )}
    </div>
  );
}
