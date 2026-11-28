import { useVm, vm, type VmStatus } from '../lib/vm';
import type { VmSettings } from '../lib/settings';
import Icon from './Icon';

const LABEL: Record<VmStatus, string> = {
  off: '停止中',
  loading: '起動中',
  running: '稼働中',
  paused: '一時停止中',
  error: 'エラー',
};
const LED: Record<VmStatus, string> = {
  off: 'bg-rail',
  loading: 'bg-warn animate-pulse',
  running: 'bg-ok',
  paused: 'bg-warn',
  error: 'bg-bad',
};

export default function Header({
  settings,
  onBios,
  onSnapshot,
}: {
  settings: VmSettings;
  onBios: () => void;
  onSnapshot: () => void;
}) {
  const v = useVm();
  const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  const loading = v.status === 'loading';

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rail bg-panel px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 place-items-center rounded-[3px] bg-ega-blue text-ega-yellow" aria-hidden="true">
          <Icon name="terminal" size={16} />
        </span>
        <h1 className="text-[15px] font-semibold tracking-tight">V86 Workbench</h1>
      </div>

      <div className="flex items-center gap-2 rounded-[3px] border border-rail px-2 py-0.5" role="status" aria-live="polite">
        <span className={`h-2.5 w-2.5 rounded-full ${LED[v.status]}`} />
        <span>{LABEL[v.status]}</span>
        {v.dirty && <span className="text-warn">ディスク未保存</span>}
        {v.restored && v.isOn && <span className="text-haze">スナップショットから復元</span>}
      </div>

      <span
        className={`text-[12px] ${isolated ? 'text-ok' : 'text-warn'}`}
        title="crossOriginIsolated（COOP: same-origin / COEP: require-corp）の状態"
      >
        {isolated ? 'SharedArrayBuffer 有効' : 'SharedArrayBuffer 無効（COOP/COEP ヘッダーを確認）'}
      </span>

      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        {v.dirty && (
          <button
            className="btn"
            onClick={() =>
              void vm
                .commitDisks()
                .catch((e) => window.alert(`ディスクを保存できませんでした: ${e instanceof Error ? e.message : String(e)}`))
            }
          >
            ディスクを保存
          </button>
        )}
        {!v.isOn ? (
          <button className="btn btn-primary" disabled={loading} onClick={() => void vm.start(settings)}>
            <Icon name="play" />
            起動
          </button>
        ) : (
          <>
            <button className="btn" onClick={() => void (v.status === 'paused' ? vm.resume() : vm.pause())}>
              <Icon name={v.status === 'paused' ? 'play' : 'pause'} />
              {v.status === 'paused' ? '再開' : '一時停止'}
            </button>
            <button className="btn" onClick={() => void vm.start(settings)}>
              <Icon name="restart" />
              再起動
            </button>
            <button className="btn" onClick={() => void vm.stop()}>
              <Icon name="stop" />
              停止
            </button>
            <button className="btn" onClick={onSnapshot}>
              <Icon name="camera" />
              スナップショット
            </button>
          </>
        )}
        <button className="btn" onClick={onBios}>
          <Icon name="chip" />
          BIOS 設定
        </button>
      </div>
    </header>
  );
}
