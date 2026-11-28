import { useSyncExternalStore } from 'react';
import { loadV86, probe } from './v86Loader';
import { asset } from './paths';
import { getStore, gunzip, gzip, newId, putJSON, type BlobStore, type SnapMeta } from './storage';
import { SLOTS, effectiveCmdline, type MediaRef, type Slot, type VmSettings } from './settings';

export type VmStatus = 'off' | 'loading' | 'running' | 'paused' | 'error';

export interface Sample {
  t: number;
  /** 0〜1。実行命令数/秒を直近のピークに対する比で表した推定値 */
  cpu: number;
  mips: number;
  /** 触れられたページ数のサンプリングによる推定 (MB)。取得できなければ -1 */
  ramUsed: number;
  ramTotal: number;
  diskR: number;
  diskW: number;
}

/** ゲストで 9p 共有フォルダを /mnt にマウントする（マウント済みなら何もしない） */
export const GUEST_MOUNT_CMD =
  'grep -qs host9p /proc/mounts || { mkdir -p /mnt && mount -t 9p host9p /mnt -o trans=virtio,version=9p2000.L,cache=loose; }';

const WASM = asset('v86/v86.wasm');
const BIOS = asset('v86/seabios.bin');
const VGABIOS = asset('v86/vgabios.bin');
const MB = 1024 * 1024;
const te = new TextEncoder();
const td = new TextDecoder();

const SLOT_NAME: Record<Slot, string> = {
  bzimage: 'Kernel',
  initrd: 'Initrd',
  cdrom: 'CD-ROM',
  hda: 'Primary disk',
  hdb: 'Secondary disk',
};

type Spec = { url?: string; async?: boolean; size?: number; buffer?: ArrayBuffer };

class Emitter<A extends unknown[]> {
  private fns = new Set<(...a: A) => void>();
  on(fn: (...a: A) => void): () => void {
    this.fns.add(fn);
    return () => {
      this.fns.delete(fn);
    };
  }
  emit(...a: A): void {
    this.fns.forEach((f) => f(...a));
  }
}

/** ide-*-end は [channel, byte_count, sector_count]、9p-*-end は [filename, byte_count] */
const bytesOf = (a: unknown): number => (Array.isArray(a) ? Number(a[1]) || 0 : Number(a) || 0);

export class VmController {
  status: VmStatus = 'off';
  error = '';
  /** 仮想ディスクに未保存の変更がある */
  dirty = false;
  /** スナップショットから復元したセッションか（ディスクはライブラリへ書き戻されない） */
  restored = false;
  /** 実行中（または直近）の VM の設定 */
  settings: VmSettings | null = null;
  /** 読み込み中のファイルと進捗（起動中のみ） */
  progress = '';

  readonly sample = new Emitter<[Sample]>();
  readonly serial = new Emitter<[Uint8Array]>();
  readonly reset = new Emitter<[]>();
  readonly screen = new Emitter<[]>();
  readonly started = new Emitter<[]>();

  private emu: any = null;
  private el: HTMLElement | null = null;
  /** {buffer} で渡した書き込み可能ディスク。v86 の SyncBuffer は渡した ArrayBuffer をその場で書き換える */
  private disks: Partial<Record<Slot, { id: string; buf: ArrayBuffer }>> = {};
  private loaded = false;
  private ver = 0;
  private subs = new Set<() => void>();
  private timer = 0;
  private io = { r: 0, w: 0 };
  private sbuf: number[] = [];
  private sflush = 0;
  private watch = 0;
  private lastActive = 0;

  /* ---------- React 連携 ---------- */
  subscribe = (fn: () => void) => {
    this.subs.add(fn);
    return () => {
      this.subs.delete(fn);
    };
  };
  getVersion = () => this.ver;
  private bump() {
    this.ver++;
    this.subs.forEach((f) => f());
  }
  private setStatus(s: VmStatus) {
    this.status = s;
    this.bump();
  }
  get isOn(): boolean {
    return this.status === 'running' || this.status === 'paused';
  }
  setScreen(el: HTMLElement | null) {
    this.el = el;
  }

  /* ---------- 起動 / 停止 ---------- */
  async start(settings: VmSettings, opts: { state?: ArrayBuffer } = {}): Promise<void> {
    if (this.status === 'loading') return;
    if (this.emu) await this.stop(true);
    this.settings = structuredClone(settings);
    this.error = '';
    this.restored = !!opts.state;
    this.loaded = false;
    this.disks = {};
    this.dirty = false;
    this.progress = '';
    this.reset.emit();
    this.setStatus('loading');
    try {
      if (!this.el) throw new Error('画面コンテナが初期化されていません');
      const V86 = await loadV86();
      for (const u of [WASM, BIOS, VGABIOS]) {
        const p = await probe(u);
        if (!p.ok) throw new Error(`${u} が見つかりません (${p.reason})。\`npm run setup:v86\` を実行してください。`);
      }
      const store = getStore(settings.backend);
      const cfg: Record<string, unknown> = {
        wasm_path: WASM,
        memory_size: settings.ramMB * MB,
        vga_memory_size: settings.vgaMB * MB,
        // WebGL スケーラー使用時はテキストモードも canvas に描かせる
        screen: { container: this.el, use_graphical_text: settings.renderer === 'webgl' },
        screen_container: this.el, // 古い v86 ビルド向けの互換指定
        bios: { url: BIOS },
        vga_bios: { url: VGABIOS },
        autostart: true,
        disable_speaker: true,
      };
      let any = false;
      for (const slot of SLOTS) {
        const spec = await this.resolve(slot, settings.media[slot], store, !opts.state);
        if (spec) {
          cfg[slot] = spec;
          any = true;
        }
      }
      if (!any) throw new Error('ブートメディアが未設定です。BIOS > Storage で設定してください。');
      if (cfg.bzimage) cfg.cmdline = effectiveCmdline(settings);
      if (settings.enable9p) cfg.filesystem = {};
      if (opts.state) cfg.initial_state = { buffer: opts.state };

      const emu = new V86(cfg);
      this.emu = emu;
      this.wire(emu);
      this.startWatchdog();
    } catch (e) {
      await this.fail(e);
    }
  }

  private async resolve(slot: Slot, ref: MediaRef, store: BlobStore, track: boolean): Promise<Spec | undefined> {
    if (ref.type === 'none') return undefined;
    if (ref.type === 'url') {
      const p = await probe(ref.url);
      if (!p.ok) {
        throw new Error(`${SLOT_NAME[slot]} のイメージが見つかりません: ${ref.url} (${p.reason})。BIOS > Storage で設定してください。`);
      }
      // 大きいイメージは Range リクエストで遅延読み込み（カーネル / initrd は同期読み込み必須）
      const lazy = slot !== 'bzimage' && slot !== 'initrd' && p.size > 128 * MB;
      return lazy ? { url: ref.url, async: true, size: p.size } : { url: ref.url };
    }
    const buf = await store.get(`disk/${ref.id}`);
    if (!buf) throw new Error(`${SLOT_NAME[slot]}: 仮想ストレージにイメージがありません (${ref.id})`);
    if (track && (slot === 'hda' || slot === 'hdb')) this.disks[slot] = { id: ref.id, buf };
    return { buffer: buf };
  }

  private wire(emu: any) {
    const on = (ev: string, fn: (a: any) => void) => emu.add_listener(ev, fn);
    const alive = () => this.emu === emu;
    on('emulator-started', () => {
      if (!alive()) return;
      this.progress = '';
      this.setStatus('running');
      this.setCapture(false);
      this.beginSampling();
    });
    const loaded = () => {
      if (!alive() || this.loaded) return;
      this.loaded = true;
      this.started.emit();
    };
    on('emulator-loaded', loaded);
    on('emulator-ready', loaded);
    on('serial0-output-byte', (b: number) => {
      if (alive()) this.pushSerial(b);
    });
    on('ide-read-end', (a) => {
      this.io.r += bytesOf(a);
    });
    on('ide-write-end', (a) => {
      this.io.w += bytesOf(a);
      if (Object.keys(this.disks).length) this.markDirty();
    });
    on('9p-read-end', (a) => {
      this.io.r += bytesOf(a);
    });
    on('9p-write-end', (a) => {
      this.io.w += bytesOf(a);
    });
    on('screen-set-size', () => this.screen.emit());
    let lastBump = 0;
    on('download-progress', (e) => {
      if (!alive()) return;
      this.lastActive = Date.now();
      const now = performance.now();
      if (now - lastBump < 300) return; // 再レンダリングを間引く
      lastBump = now;
      const pct = e?.lengthComputable && e.total ? ` ${Math.floor((e.loaded / e.total) * 100)}%` : '';
      this.progress = `${e?.file_name ?? 'ファイル'} を読み込み中${pct}`;
      this.bump();
    });
    on('download-error', (e) => {
      if (alive()) void this.fail(new Error(`ファイルを読み込めませんでした: ${e?.file_name ?? ''}`));
    });
  }

  /** 読み込みの進捗が 60 秒止まったら、起動失敗として扱う */
  private startWatchdog() {
    window.clearInterval(this.watch);
    this.lastActive = Date.now();
    this.watch = window.setInterval(() => {
      if (this.status !== 'loading') return window.clearInterval(this.watch);
      if (Date.now() - this.lastActive > 60_000) {
        void this.fail(new Error('起動がタイムアウトしました。ブラウザの開発者ツール（コンソール）でエラーを確認してください。'));
      }
    }, 5000);
  }

  private markDirty() {
    if (!this.dirty) {
      this.dirty = true;
      this.bump();
    }
  }

  async stop(commit = true): Promise<void> {
    this.endSampling();
    window.clearInterval(this.watch);
    const emu = this.emu;
    if (!emu) {
      if (this.status !== 'error') this.setStatus('off');
      return;
    }
    this.emu = null; // 以降のコールバックを無視
    try {
      if (commit) await this.commitDisks();
    } catch (e) {
      console.warn('ディスクの保存に失敗しました', e);
    }
    try {
      await emu.destroy();
    } catch (e) {
      console.warn(e);
    }
    this.disks = {};
    this.dirty = false;
    this.setStatus('off');
  }

  private async fail(e: unknown) {
    this.endSampling();
    window.clearInterval(this.watch);
    this.error = e instanceof Error ? e.message : String(e);
    const emu = this.emu;
    this.emu = null;
    try {
      await emu?.destroy();
    } catch {
      /* 初期化途中だと destroy できないことがある */
    }
    this.disks = {};
    this.setStatus('error');
  }

  async pause(): Promise<void> {
    if (this.status !== 'running' || !this.emu) return;
    await this.emu.stop();
    this.setStatus('paused');
  }
  async resume(): Promise<void> {
    if (this.status !== 'paused' || !this.emu) return;
    await this.emu.run();
    this.setStatus('running');
  }

  /** マウント中の仮想ディスクの内容を IndexedDB / OPFS へ書き戻す */
  async commitDisks(): Promise<void> {
    const s = this.settings;
    const entries = Object.values(this.disks);
    if (!s || !entries.length) return;
    const store = getStore(s.backend);
    for (const d of entries) if (d) await store.put(`disk/${d.id}`, d.buf);
    this.dirty = false;
    this.bump();
  }

  /* ---------- スナップショット ---------- */
  async saveSnapshot(name: string): Promise<SnapMeta> {
    const emu = this.emu;
    const s = this.settings;
    if (!emu || !s || !this.isOn) throw new Error('VM が起動していません');
    const store = getStore(s.backend);
    const wasRunning = this.status === 'running';
    if (wasRunning) await emu.stop(); // 整合性のため一時停止
    const state: ArrayBuffer = await (async () => {
      try {
        return await emu.save_state();
      } finally {
        if (wasRunning) await emu.run(); // 圧縮・保存は VM を再開してから行う
      }
    })();
    const z = await gzip(state);
    const id = newId();
    await store.put(`snap/${id}/state`, z);
    const meta: SnapMeta = { id, name, createdAt: Date.now(), settings: structuredClone(s), bytes: z.byteLength };
    await putJSON(store, `snap/${id}.json`, meta);
    return meta;
  }

  /**
   * 保存時と同じ構成で VM を作り直し、initial_state で復元する。
   * state にはディスク内容も含まれるので、復元後のディスク変更はライブラリのイメージには書き戻さない。
   */
  async restoreSnapshot(meta: SnapMeta): Promise<void> {
    await this.stop(false);
    const z = await getStore(meta.settings.backend).get(`snap/${meta.id}/state`);
    if (!z) throw new Error('スナップショットのデータが見つかりません');
    await this.start(meta.settings, { state: await gunzip(z) });
  }

  /* ---------- リソース計測 ---------- */
  private ic(): number {
    try {
      return this.emu?.get_instruction_counter?.() ?? 0;
    } catch {
      return 0;
    }
  }

  private beginSampling() {
    this.endSampling();
    let lastIc = this.ic();
    let lastT = performance.now();
    let peak = 2e7;
    this.timer = window.setInterval(() => {
      if (!this.emu || this.status !== 'running' || !this.settings) return;
      const now = performance.now();
      const dt = Math.max(0.001, (now - lastT) / 1000);
      lastT = now;
      const ic = this.ic();
      const ips = ((ic - lastIc) >>> 0) / dt; // 32bit カウンタのラップを吸収
      lastIc = ic;
      peak = Math.max(peak * 0.995, ips, 1e7);
      const r = this.io.r / dt;
      const w = this.io.w / dt;
      this.io = { r: 0, w: 0 };
      this.sample.emit({
        t: now,
        cpu: Math.min(1, ips / peak),
        mips: ips / 1e6,
        ramUsed: this.estimateRam(),
        ramTotal: this.settings.ramMB,
        diskR: r,
        diskW: w,
      });
    }, 1000);
  }

  private endSampling() {
    window.clearInterval(this.timer);
    this.timer = 0;
  }

  /** ゲストメモリからランダムに 384 ページを読み、0 以外を含むページの割合から使用量を推定する */
  private estimateRam(): number {
    const mb = this.settings?.ramMB ?? 0;
    const pages = (mb * MB) / 4096;
    const N = 384;
    let hit = 0;
    try {
      for (let i = 0; i < N; i++) {
        const mem: Uint8Array = this.emu.read_memory(Math.floor(Math.random() * pages) * 4096, 4096);
        const w = new Uint32Array(mem.buffer, mem.byteOffset, 1024);
        for (let j = 0; j < 1024; j++) {
          if (w[j] !== 0) {
            hit++;
            break;
          }
        }
      }
    } catch {
      return -1;
    }
    return (hit / N) * mb;
  }

  /* ---------- ゲストとの入出力 ---------- */
  private pushSerial(b: number) {
    this.sbuf.push(b);
    if (this.sflush) return;
    this.sflush = window.setTimeout(() => {
      this.sflush = 0;
      const chunk = new Uint8Array(this.sbuf);
      this.sbuf = [];
      this.serial.emit(chunk);
    }, 8);
  }

  /** シリアル(ttyS0)へ送る。日本語などは UTF-8 のバイト列で送る */
  sendSerial(data: string) {
    const e = this.emu;
    if (!e) return;
    const bytes = te.encode(data);
    if (typeof e.serial_send_bytes === 'function') {
      e.serial_send_bytes(0, bytes);
    } else {
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      e.serial0_send(bin);
    }
  }

  /** 'keyboard' は VGA コンソールへキー入力として送る（US 配列・ASCII のみ） */
  sendToGuest(text: string, via: 'serial' | 'keyboard') {
    if (!this.emu) return;
    if (via === 'keyboard') this.emu.keyboard_send_text?.(text);
    else this.sendSerial(text);
  }

  interrupt() {
    this.sendSerial('\x03');
  }

  ctrlAltDel() {
    this.emu?.keyboard_send_scancodes?.([0x1d, 0x38, 0xe0, 0x53, 0xe0, 0xd3, 0xb8, 0x9d]);
  }

  /** キーボード / マウスをエミュレータへ渡すかどうか（エディタやターミナル操作中は false） */
  setCapture(on: boolean) {
    const e = this.emu;
    if (!e) return;
    try {
      (e.keyboard_set_enabled ?? e.keyboard_set_status)?.call(e, on);
      (e.mouse_set_enabled ?? e.mouse_set_status)?.call(e, on);
    } catch {
      /* バージョン差は無視 */
    }
  }

  lockMouse() {
    try {
      this.emu?.lock_mouse?.();
    } catch {
      /* ignore */
    }
  }

  fullscreen() {
    try {
      this.emu?.screen_go_fullscreen?.();
    } catch {
      /* ignore */
    }
  }

  setScale(sx: number, sy: number) {
    try {
      this.emu?.screen_set_scale?.(sx, sy);
    } catch {
      /* ignore */
    }
  }

  /* ---------- 9p 共有フォルダ（エディタのワークスペース） ---------- */
  get fsReady(): boolean {
    return !!this.emu && this.loaded && !!this.settings?.enable9p;
  }

  async pushFile(name: string, content: string): Promise<boolean> {
    if (!this.fsReady) return false;
    try {
      await this.emu.create_file('/' + name, te.encode(content));
      return true;
    } catch (e) {
      console.warn('create_file に失敗しました', e);
      return false;
    }
  }

  async pullFile(name: string): Promise<string | undefined> {
    if (!this.fsReady) return undefined;
    try {
      return td.decode(await this.emu.read_file('/' + name));
    } catch {
      return undefined;
    }
  }

  /** ゲストが作ったファイルを拾うための一覧（内部 API の read_dir を使えるときだけ） */
  listGuestFiles(): string[] {
    const fs = this.emu?.fs9p;
    if (!fs?.read_dir) return [];
    try {
      const names: string[] = fs.read_dir('/') ?? [];
      return names.filter((n) => {
        try {
          const { id } = fs.SearchPath('/' + n);
          return id !== -1 && !fs.IsDirectory(id);
        } catch {
          return true;
        }
      });
    } catch {
      return [];
    }
  }
}

export const vm = new VmController();

/** VM の状態変化で再レンダリングする */
export function useVm(): VmController {
  useSyncExternalStore(vm.subscribe, vm.getVersion);
  return vm;
}
