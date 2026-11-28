import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useVm, vm } from '../lib/vm';
import {
  DEFAULT_URLS,
  GUEST_RES,
  RAM_STEPS,
  SLOTS,
  VGA_STEPS,
  type MediaRef,
  type Slot,
  type VmSettings,
} from '../lib/settings';
import {
  addDisk,
  duplicateDisk,
  getStore,
  listDisks,
  listSnapshots,
  opfsSupported,
  removeDisk,
  removeSnapshot,
  requestPersist,
  storageInfo,
  type DiskMeta,
  type SnapMeta,
} from '../lib/storage';

type Tab = 'main' | 'storage' | 'display' | 'snap';
const TABS: { id: Tab; label: string }[] = [
  { id: 'main', label: 'Main' },
  { id: 'storage', label: 'Storage' },
  { id: 'display', label: 'Display / GPU' },
  { id: 'snap', label: 'Snapshots' },
];

const SLOT_LABEL: Record<Slot, string> = {
  bzimage: 'Kernel (bzImage)',
  initrd: 'Initrd',
  cdrom: 'CD-ROM',
  hda: 'Primary disk (hda)',
  hdb: 'Secondary disk (hdb)',
};
const SLOT_KIND: Record<Slot, DiskMeta['kind']> = { bzimage: 'kernel', initrd: 'initrd', cdrom: 'iso', hda: 'hdd', hdb: 'hdd' };

const fmt = (b: number) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : `${(b / 1048576).toFixed(1)} MB`);
const guessKind = (n: string): DiskMeta['kind'] =>
  /\.iso$/i.test(n) ? 'iso' : /(bzimage|vmlinuz|kernel)/i.test(n) ? 'kernel' : /(initrd|initramfs|\.cpio)/i.test(n) ? 'initrd' : 'hdd';

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-1 border-b border-ega-gray/25 py-2.5 sm:grid-cols-[210px_1fr]">
      <div>
        <div className="text-ega-yellow">{label}</div>
        {hint && <div className="mt-0.5 text-[11.5px] leading-snug text-ega-gray/85">{hint}</div>}
      </div>
      <div className="min-w-0 text-white">{children}</div>
    </div>
  );
}

function MediaPicker({
  slot,
  value,
  disks,
  onChange,
}: {
  slot: Slot;
  value: MediaRef;
  disks: DiskMeta[];
  onChange: (r: MediaRef) => void;
}) {
  const options = disks.filter((d) => d.kind === SLOT_KIND[slot]);
  const selected = value.type === 'stored' ? value.id : value.type;
  const change = (v: string) => {
    if (v === 'none') onChange({ type: 'none' });
    else if (v === 'url') onChange({ type: 'url', url: value.type === 'url' ? value.url : DEFAULT_URLS[slot] });
    else onChange({ type: 'stored', id: v });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className="bios-in min-w-48" value={selected} onChange={(e) => change(e.target.value)} aria-label={SLOT_LABEL[slot]}>
        <option value="none">(なし)</option>
        <option value="url">URL / パスを指定</option>
        {options.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name} ({fmt(d.size)})
          </option>
        ))}
      </select>
      {value.type === 'url' && (
        <input
          className="bios-in w-72 max-w-full"
          value={value.url}
          onChange={(e) => onChange({ type: 'url', url: e.target.value })}
          aria-label={`${SLOT_LABEL[slot]} の URL`}
          spellCheck={false}
        />
      )}
    </div>
  );
}

export default function BiosSetup({
  settings,
  onApply,
  onRestore,
  onClose,
}: {
  settings: VmSettings;
  onApply: (s: VmSettings, restart: boolean) => void;
  onRestore: (m: SnapMeta) => void;
  onClose: () => void;
}) {
  const v = useVm();
  const [d, setD] = useState<VmSettings>(() => structuredClone(settings));
  const [tab, setTab] = useState<Tab>('main');
  const [disks, setDisks] = useState<DiskMeta[]>([]);
  const [snaps, setSnaps] = useState<SnapMeta[]>([]);
  const [info, setInfo] = useState<{ usage: number; quota: number } | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [newName, setNewName] = useState('data');
  const [newSize, setNewSize] = useState(256);
  const [importKind, setImportKind] = useState<'auto' | DiskMeta['kind']>('auto');
  const [snapName, setSnapName] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);

  const patch = (p: Partial<VmSettings>) => setD((x) => ({ ...x, ...p }));
  const setMedia = (slot: Slot, ref: MediaRef) => setD((x) => ({ ...x, media: { ...x.media, [slot]: ref } }));
  const store = () => getStore(d.backend);

  const refresh = async () => {
    try {
      const s = store();
      setDisks(await listDisks(s));
      setSnaps(await listSnapshots(s));
      setInfo(await storageInfo());
    } catch (e) {
      setMsg(`ストレージを読み込めません: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  useEffect(() => {
    void refresh();
  }, [d.backend]);

  const task = async (label: string, fn: () => Promise<string | void>) => {
    setBusy(label);
    setMsg('');
    try {
      const m = await fn();
      if (m) setMsg(m);
    } catch (e) {
      setMsg(`失敗しました: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy('');
      await refresh();
    }
  };

  /* ---- ディスクイメージ ---- */
  const createDisk = () =>
    task('ディスクを作成中…', async () => {
      const mb = Math.min(2000, Math.max(8, Math.floor(newSize) || 8));
      const m = await addDisk(store(), newName.trim() || 'disk', 'hdd', new ArrayBuffer(mb * 1048576));
      return `「${m.name}」(${mb} MB) を作成しました。Secondary disk (hdb) に割り当てるとゲストの /dev/sdb として見えます（mkfs が必要です）。`;
    });

  const importFile = (f: File) =>
    task('インポート中…', async () => {
      const kind = importKind === 'auto' ? guessKind(f.name) : importKind;
      await addDisk(store(), f.name, kind, await f.arrayBuffer());
      return `${f.name} を ${kind} としてインポートしました`;
    });

  const removeImage = (m: DiskMeta) =>
    task('削除中…', async () => {
      await removeDisk(store(), m.id);
      setD((x) => {
        const media = { ...x.media };
        for (const s of SLOTS) {
          const r = media[s];
          if (r.type === 'stored' && r.id === m.id) media[s] = { type: 'none' };
        }
        return { ...x, media };
      });
    });

  const exportImage = (m: DiskMeta) =>
    task('書き出し中…', async () => {
      const buf = await store().get(`disk/${m.id}`);
      if (!buf) throw new Error('データが見つかりません');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([buf]));
      a.download = m.name;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    });

  /* ---- スナップショット ---- */
  const saveSnap = () =>
    task('スナップショットを保存中…（RAM 分の圧縮に時間がかかります）', async () => {
      const m = await vm.saveSnapshot(snapName.trim() || `snapshot ${new Date().toLocaleString()}`);
      setSnapName('');
      return `「${m.name}」を保存しました (${fmt(m.bytes)})`;
    });

  /* ---- キーボード: Esc で閉じる / F10 で保存して起動 ---- */
  const live = useRef({ d, onApply, onClose });
  live.current = { d, onApply, onClose };
  useEffect(() => {
    panel.current?.focus();
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        live.current.onClose();
      } else if (e.key === 'F10') {
        e.preventDefault();
        live.current.onApply(live.current.d, true);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const tabKeys = (e: ReactKeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    if (e.key === 'ArrowRight') setTab(TABS[(i + 1) % TABS.length].id);
    if (e.key === 'ArrowLeft') setTab(TABS[(i + TABS.length - 1) % TABS.length].id);
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-3">
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="BIOS 設定"
        className="bios flex h-[min(700px,94vh)] w-[min(980px,96vw)] flex-col border-4 border-double border-ega-gray bg-ega-blue text-[13px] text-ega-gray outline-none"
      >
        <div className="border-b-2 border-double border-ega-gray px-4 py-1.5 text-center text-white">V86 BIOS Setup Utility</div>

        <div role="tablist" aria-label="設定カテゴリ" onKeyDown={tabKeys} className="flex flex-wrap gap-1 border-b border-ega-gray/60 px-2 py-1">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className="bios-tab" onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>

        <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
          {tab === 'main' && (
            <>
              <Row label="Memory size" hint="仮想 RAM。v86 は 2 のべき乗を推奨しているため 4 段階です。変更は再起動時に反映されます。2048 MB はブラウザのメモリ上限で起動に失敗することがあります。">
                <div className="max-w-md">
                  <input
                    type="range"
                    min={0}
                    max={RAM_STEPS.length - 1}
                    step={1}
                    value={Math.max(0, RAM_STEPS.indexOf(d.ramMB))}
                    onChange={(e) => patch({ ramMB: RAM_STEPS[Number(e.target.value)] })}
                    className="w-full"
                    aria-label="仮想 RAM"
                    aria-valuetext={`${d.ramMB} MB`}
                  />
                  <div className="mt-1 flex justify-between text-[12px]">
                    {RAM_STEPS.map((r) => (
                      <span key={r} className={r === d.ramMB ? 'text-ega-yellow' : ''}>
                        {r} MB
                      </span>
                    ))}
                  </div>
                </div>
              </Row>
              <Row label="Kernel command line" hint="bzImage を直接起動するときだけ使われます。ターミナル連携には console=ttyS0 が必要です。">
                <input className="bios-in w-full" value={d.cmdline} onChange={(e) => patch({ cmdline: e.target.value })} spellCheck={false} />
              </Row>
              <Row label="Shared folder (9p)" hint="エディタのファイルをゲストへ渡す共有フォルダ。ゲストカーネルが 9p / virtio に対応している必要があります。">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={d.enable9p} onChange={(e) => patch({ enable9p: e.target.checked })} />
                  有効にする
                </label>
              </Row>
              <Row label="Run: delivery" hint="「VM で実行」でコードをゲストへ渡す方法。paste はヒアドキュメントで送るため 9p 不要ですが、端末にコードが表示されます。">
                <select className="bios-in" value={d.runMode} onChange={(e) => patch({ runMode: e.target.value as VmSettings['runMode'] })}>
                  <option value="paste">paste（ヒアドキュメントで送る）</option>
                  <option value="9p">9p（共有フォルダ /mnt から実行）</option>
                </select>
              </Row>
              <Row label="Run: terminal" hint="コマンドの送り先。keyboard は VGA コンソールへのキー入力（US 配列・ASCII のみ）。">
                <select className="bios-in" value={d.inputTarget} onChange={(e) => patch({ inputTarget: e.target.value as VmSettings['inputTarget'] })}>
                  <option value="serial">serial（ttyS0 / ターミナルタブ）</option>
                  <option value="keyboard">keyboard（VGA コンソール）</option>
                </select>
              </Row>
            </>
          )}

          {tab === 'storage' && (
            <>
              <Row label="Storage backend" hint="OPFS は大きなイメージ向けで、対応ブラウザのみ。切り替えると、保存先が別のイメージ一覧になります。">
                <div className="flex flex-wrap items-center gap-2">
                  <select className="bios-in" value={d.backend} onChange={(e) => patch({ backend: e.target.value as VmSettings['backend'] })}>
                    <option value="indexeddb">IndexedDB</option>
                    <option value="opfs" disabled={!opfsSupported()}>
                      OPFS{opfsSupported() ? '' : '（非対応）'}
                    </option>
                  </select>
                  {info && (
                    <span>
                      使用 {fmt(info.usage)} / 上限 {fmt(info.quota)}
                    </span>
                  )}
                  <button
                    className="bios-btn"
                    onClick={() => void requestPersist().then((ok) => setMsg(ok ? '永続ストレージが許可されました' : '永続ストレージは許可されませんでした'))}
                  >
                    永続化を要求
                  </button>
                </div>
              </Row>

              {SLOTS.map((slot) => (
                <Row
                  key={slot}
                  label={SLOT_LABEL[slot]}
                  hint={
                    slot === 'hda' || slot === 'hdb'
                      ? '仮想ストレージのイメージは、停止・再起動・「ディスクを保存」でブラウザ内へ書き戻されます。URL 指定は保存されません。'
                      : undefined
                  }
                >
                  <MediaPicker slot={slot} value={d.media[slot]} disks={disks} onChange={(r) => setMedia(slot, r)} />
                </Row>
              ))}

              <div className="mt-4">
                <div className="mb-1 text-ega-yellow">Disk library ({disks.length})</div>
                <div className="border border-ega-gray/60">
                  {disks.length === 0 && (
                    <div className="p-3">イメージはまだありません。空のディスクを作成するか、ファイルをインポートしてください。</div>
                  )}
                  {disks.map((m) => (
                    <div
                      key={m.id}
                      className="grid grid-cols-[1fr_auto] items-center gap-2 border-b border-ega-gray/25 px-3 py-1.5 last:border-b-0 sm:grid-cols-[1fr_70px_90px_auto]"
                    >
                      <div className="truncate text-white" title={m.name}>
                        {m.name}
                      </div>
                      <div className="hidden sm:block">{m.kind}</div>
                      <div className="hidden sm:block">{fmt(m.size)}</div>
                      <div className="flex gap-1">
                        <button className="bios-btn" disabled={!!busy} onClick={() => void task('複製中…', async () => void (await duplicateDisk(store(), m)))}>
                          複製
                        </button>
                        <button className="bios-btn" disabled={!!busy} onClick={() => void exportImage(m)}>
                          書き出し
                        </button>
                        <button className="bios-btn" disabled={!!busy} onClick={() => void removeImage(m)}>
                          削除
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-ega-yellow">新規作成</span>
                  <input className="bios-in w-36" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="ディスク名" />
                  <input
                    className="bios-in w-24"
                    type="number"
                    min={8}
                    max={2000}
                    value={newSize}
                    onChange={(e) => setNewSize(Number(e.target.value))}
                    aria-label="サイズ (MB)"
                  />
                  <span>MB</span>
                  <button className="bios-btn" disabled={!!busy} onClick={() => void createDisk()}>
                    空のディスクを作成
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="text-ega-yellow">インポート</span>
                  <select className="bios-in" value={importKind} onChange={(e) => setImportKind(e.target.value as typeof importKind)} aria-label="種類">
                    <option value="auto">種類: 自動判定</option>
                    <option value="hdd">hdd</option>
                    <option value="iso">iso</option>
                    <option value="kernel">kernel</option>
                    <option value="initrd">initrd</option>
                  </select>
                  <input
                    ref={fileIn}
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void importFile(f);
                    }}
                  />
                  <button className="bios-btn" disabled={!!busy} onClick={() => fileIn.current?.click()}>
                    ファイルを選んで取り込む
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'display' && (
            <>
              <Row label="Guest resolution" hint="ゲスト側の解像度は Linux のカーネル引数 vga= で指定します（bzImage 直接起動 + VESA フレームバッファ対応カーネルのみ）。それ以外のゲストは OS 側の設定に従います。">
                <select className="bios-in" value={d.guestRes} onChange={(e) => patch({ guestRes: e.target.value })}>
                  {GUEST_RES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="Video memory" hint="高解像度・高色深のモードを使うなら大きめに。再起動時に反映されます。">
                <select className="bios-in" value={d.vgaMB} onChange={(e) => patch({ vgaMB: Number(e.target.value) })}>
                  {VGA_STEPS.map((m) => (
                    <option key={m} value={m}>
                      {m} MB
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="Scaling renderer" hint="WebGL は、ゲスト画面を GPU テクスチャとして取り込んで拡大・フィルタ処理します（v86 自体は 2D canvas に描くため、このアプリ側で重ねています）。テキストモードも canvas で描くには再起動が必要です。">
                <select className="bios-in" value={d.renderer} onChange={(e) => patch({ renderer: e.target.value as VmSettings['renderer'] })}>
                  <option value="css">CSS（標準）</option>
                  <option value="webgl">WebGL（GPU スケーリング）</option>
                </select>
              </Row>
              <Row label="Filter" hint="WebGL 使用時のみ有効。">
                <select
                  className="bios-in"
                  value={d.filter}
                  disabled={d.renderer !== 'webgl'}
                  onChange={(e) => patch({ filter: e.target.value as VmSettings['filter'] })}
                >
                  <option value="nearest">ニアレストネイバー（くっきり）</option>
                  <option value="linear">バイリニア（なめらか）</option>
                  <option value="crt">CRT（走査線 + 周辺減光）</option>
                </select>
              </Row>
              <Row label="Zoom" hint="画面に合わせるか、固定倍率にします。">
                <div className="flex flex-wrap items-center gap-3">
                  <select className="bios-in" value={d.zoom} onChange={(e) => patch({ zoom: e.target.value })}>
                    <option value="fit">画面に合わせる</option>
                    <option value="1">1×</option>
                    <option value="2">2×</option>
                    <option value="3">3×</option>
                  </select>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={d.integerScale} onChange={(e) => patch({ integerScale: e.target.checked })} />
                    整数倍に丸める
                  </label>
                </div>
              </Row>
            </>
          )}

          {tab === 'snap' && (
            <>
              <Row label="Take snapshot" hint="実行中の VM の RAM・CPU・デバイスとディスク内容をまとめて保存します（gzip 圧縮）。復元は保存時と同じ構成で VM を作り直して行います。">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    className="bios-in w-64 max-w-full"
                    placeholder="スナップショット名"
                    value={snapName}
                    onChange={(e) => setSnapName(e.target.value)}
                    aria-label="スナップショット名"
                  />
                  <button className="bios-btn" disabled={!v.isOn || !!busy} onClick={() => void saveSnap()}>
                    現在の状態を保存
                  </button>
                  {!v.isOn && <span>VM を起動すると保存できます</span>}
                </div>
              </Row>
              <div className="mt-3">
                <div className="mb-1 text-ega-yellow">Saved snapshots ({snaps.length})</div>
                <div className="border border-ega-gray/60">
                  {snaps.length === 0 && <div className="p-3">スナップショットはまだありません。</div>}
                  {snaps.map((m) => (
                    <div
                      key={m.id}
                      className="grid grid-cols-[1fr_auto] items-center gap-2 border-b border-ega-gray/25 px-3 py-1.5 last:border-b-0 sm:grid-cols-[1fr_150px_90px_auto]"
                    >
                      <div className="truncate text-white" title={m.name}>
                        {m.name}
                      </div>
                      <div className="hidden sm:block">{new Date(m.createdAt).toLocaleString()}</div>
                      <div className="hidden sm:block">{fmt(m.bytes)}</div>
                      <div className="flex gap-1">
                        <button
                          className="bios-btn"
                          disabled={!!busy}
                          onClick={() => {
                            if (window.confirm(`実行中の VM を停止して「${m.name}」を復元します。よろしいですか？`)) onRestore(m);
                          }}
                        >
                          復元
                        </button>
                        <button className="bios-btn" disabled={!!busy} onClick={() => void task('削除中…', () => removeSnapshot(store(), m.id))}>
                          削除
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[12px] leading-snug">
                  スナップショットにはディスク内容が含まれます。復元後のディスク変更はライブラリのイメージには書き戻されないので、残したい場合は新しいスナップショットを保存してください。
                </p>
              </div>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-double border-ega-gray px-4 py-2">
          <div role="status" className={`max-w-[60ch] text-[12px] ${busy ? 'text-ega-yellow' : ''}`}>
            {busy || msg || 'Esc: 破棄して閉じる   F10: 保存して起動 / 再起動   ← →: タブ切り替え'}
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="bios-btn" onClick={onClose}>
              破棄して閉じる
            </button>
            <button className="bios-btn" onClick={() => onApply(d, false)}>
              保存
            </button>
            <button className="bios-btn" onClick={() => onApply(d, true)}>
              {v.isOn ? '保存して再起動' : '保存して起動'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
