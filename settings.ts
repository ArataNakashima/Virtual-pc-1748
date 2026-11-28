import { asset } from './paths';

export type MediaRef =
  | { type: 'none' }
  | { type: 'url'; url: string }
  | { type: 'stored'; id: string };

export type Slot = 'bzimage' | 'initrd' | 'cdrom' | 'hda' | 'hdb';
export const SLOTS: Slot[] = ['bzimage', 'initrd', 'cdrom', 'hda', 'hdb'];

export type Backend = 'indexeddb' | 'opfs';
export type Renderer = 'css' | 'webgl';
export type ScaleFilter = 'nearest' | 'linear' | 'crt';

/** v86 の memory_size は 2 のべき乗が推奨なので、スライダーは 4 段階にしている */
export const RAM_STEPS = [256, 512, 1024, 2048];
export const VGA_STEPS = [8, 16, 32];

export interface VmSettings {
  ramMB: number;
  vgaMB: number;
  /** bzImage 直接起動のときだけ使われるカーネル引数 */
  cmdline: string;
  /** 'auto' か Linux の vga= 値（例: 0x318） */
  guestRes: string;
  /** 9p 共有フォルダ（エディタのファイルをゲストへ渡す） */
  enable9p: boolean;
  media: Record<Slot, MediaRef>;
  backend: Backend;
  renderer: Renderer;
  filter: ScaleFilter;
  integerScale: boolean;
  /** 'fit' | '1' | '2' | '3' */
  zoom: string;
  inputTarget: 'serial' | 'keyboard';
  runMode: 'paste' | '9p';
}

/** Linux の vga= 値（1677 万色）。VESA フレームバッファ対応カーネルのみ有効 */
export const GUEST_RES = [
  { value: 'auto', label: 'ゲストに任せる' },
  { value: '0x312', label: '640 × 480' },
  { value: '0x315', label: '800 × 600' },
  { value: '0x318', label: '1024 × 768' },
  { value: '0x31B', label: '1280 × 1024' },
];

export const DEFAULT_URLS: Record<Slot, string> = {
  bzimage: asset('images/bzImage'),
  initrd: asset('images/initrd.img'),
  cdrom: asset('images/linux.iso'),
  hda: asset('images/linux-python.img'),
  hdb: asset('images/data.img'),
};

export const DEFAULTS: VmSettings = {
  ramMB: 512,
  vgaMB: 16,
  cmdline: 'console=tty0 console=ttyS0 tsc=reliable mitigations=off random.trust_cpu=on',
  guestRes: 'auto',
  enable9p: true,
  media: {
    bzimage: { type: 'none' },
    initrd: { type: 'none' },
    cdrom: { type: 'none' },
    hda: { type: 'url', url: DEFAULT_URLS.hda },
    hdb: { type: 'none' },
  },
  backend: 'indexeddb',
  renderer: 'css',
  filter: 'linear',
  integerScale: false,
  zoom: 'fit',
  inputTarget: 'serial',
  runMode: 'paste',
};

const KEY = 'v86wb.settings.v1';

export function loadSettings(): VmSettings {
  const base = structuredClone(DEFAULTS);
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    const s = JSON.parse(raw) as Partial<VmSettings>;
    return { ...base, ...s, media: { ...base.media, ...s.media } };
  } catch {
    return base;
  }
}

export function saveSettings(s: VmSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 容量超過などは無視 */
  }
}

export const effectiveCmdline = (s: VmSettings): string =>
  s.guestRes === 'auto' ? s.cmdline : `${s.cmdline} vga=${s.guestRes}`;
