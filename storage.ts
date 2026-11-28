import type { Backend, VmSettings } from './settings';

/* ------------------------------------------------------------------ *
 *  BlobStore: IndexedDB と OPFS の共通インターフェース
 * ------------------------------------------------------------------ */
export interface BlobStore {
  readonly kind: Backend;
  put(key: string, data: ArrayBuffer | Uint8Array): Promise<void>;
  get(key: string): Promise<ArrayBuffer | undefined>;
  remove(key: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
}

const toBuf = (d: ArrayBuffer | Uint8Array): ArrayBuffer => {
  if (d instanceof ArrayBuffer) return d;
  return (d.byteOffset === 0 && d.byteLength === d.buffer.byteLength ? d.buffer : d.slice().buffer) as ArrayBuffer;
};

/* ---- IndexedDB ---- */
const DB_NAME = 'v86-workbench';
const OS = 'blobs';
let dbp: Promise<IDBDatabase> | undefined;

const openDb = (): Promise<IDBDatabase> =>
  (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(OS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));

async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(OS, mode);
    const req = fn(tx.objectStore(OS));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const idbStore: BlobStore = {
  kind: 'indexeddb',
  put: async (k, d) => {
    await idb('readwrite', (s) => s.put(toBuf(d), k));
  },
  get: async (k) => idb<ArrayBuffer | undefined>('readonly', (s) => s.get(k)),
  remove: async (k) => {
    await idb('readwrite', (s) => s.delete(k));
  },
  keys: async (p) => (await idb<IDBValidKey[]>('readonly', (s) => s.getAllKeys(IDBKeyRange.bound(p, p + '\uffff')))).map(String),
};

/* ---- OPFS（大きなイメージ向け。createWritable が使えるブラウザのみ） ---- */
export const opfsSupported = (): boolean =>
  typeof navigator !== 'undefined' &&
  !!navigator.storage?.getDirectory &&
  typeof FileSystemFileHandle !== 'undefined' &&
  'createWritable' in FileSystemFileHandle.prototype;

const opfsDir = () => navigator.storage.getDirectory().then((r) => r.getDirectoryHandle('v86-workbench', { create: true }));
const enc = encodeURIComponent; // '/' を含むキーをファイル名にするため

const opfsStore: BlobStore = {
  kind: 'opfs',
  put: async (k, d) => {
    const dir = await opfsDir();
    const fh = await dir.getFileHandle(enc(k), { create: true });
    const w = await (fh as any).createWritable();
    await w.write(d);
    await w.close();
  },
  get: async (k) => {
    try {
      const fh = await (await opfsDir()).getFileHandle(enc(k));
      return await (await fh.getFile()).arrayBuffer();
    } catch {
      return undefined;
    }
  },
  remove: async (k) => {
    try {
      await (await opfsDir()).removeEntry(enc(k));
    } catch {
      /* 無ければ何もしない */
    }
  },
  keys: async (p) => {
    const dir = await opfsDir();
    const out: string[] = [];
    for await (const [name] of (dir as any).entries()) {
      const k = decodeURIComponent(name as string);
      if (k.startsWith(p)) out.push(k);
    }
    return out;
  },
};

export const getStore = (kind: Backend): BlobStore => (kind === 'opfs' && opfsSupported() ? opfsStore : idbStore);

/* ------------------------------------------------------------------ *
 *  ヘルパー
 * ------------------------------------------------------------------ */
const te = new TextEncoder();
const td = new TextDecoder();

export const newId = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export async function putJSON(s: BlobStore, key: string, value: unknown): Promise<void> {
  await s.put(key, te.encode(JSON.stringify(value)));
}
export async function getJSON<T>(s: BlobStore, key: string): Promise<T | undefined> {
  const b = await s.get(key);
  return b ? (JSON.parse(td.decode(b)) as T) : undefined;
}

export async function gzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  return new Response(new Blob([buf]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
}
export async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

export async function storageInfo(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage.estimate();
    return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
  } catch {
    return null;
  }
}
export async function requestPersist(): Promise<boolean> {
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ *
 *  ディスクイメージ（キー: disk/<id> と disk/<id>.json）
 * ------------------------------------------------------------------ */
export interface DiskMeta {
  id: string;
  name: string;
  kind: 'hdd' | 'iso' | 'kernel' | 'initrd';
  size: number;
  createdAt: number;
}

export async function listDisks(s: BlobStore): Promise<DiskMeta[]> {
  const keys = (await s.keys('disk/')).filter((k) => k.endsWith('.json'));
  const all = await Promise.all(keys.map((k) => getJSON<DiskMeta>(s, k)));
  return all.filter((x): x is DiskMeta => !!x).sort((a, b) => b.createdAt - a.createdAt);
}

export async function addDisk(s: BlobStore, name: string, kind: DiskMeta['kind'], data: ArrayBuffer): Promise<DiskMeta> {
  const meta: DiskMeta = { id: newId(), name, kind, size: data.byteLength, createdAt: Date.now() };
  await s.put(`disk/${meta.id}`, data);
  await putJSON(s, `disk/${meta.id}.json`, meta);
  return meta;
}

export async function duplicateDisk(s: BlobStore, src: DiskMeta): Promise<DiskMeta | undefined> {
  const data = await s.get(`disk/${src.id}`);
  return data ? addDisk(s, `${src.name} (copy)`, src.kind, data.slice(0)) : undefined;
}

export async function removeDisk(s: BlobStore, id: string): Promise<void> {
  await s.remove(`disk/${id}`);
  await s.remove(`disk/${id}.json`);
}

/* ------------------------------------------------------------------ *
 *  スナップショット（キー: snap/<id>/state と snap/<id>.json）
 *  v86 の state にはメモリ・CPU・デバイスに加えて、{buffer} で渡したディスクの内容も含まれるため
 *  state 単体で自己完結する。gzip で圧縮して保存する。
 * ------------------------------------------------------------------ */
export interface SnapMeta {
  id: string;
  name: string;
  createdAt: number;
  /** 保存時の VM 設定（復元時は同じ構成で起動する必要がある） */
  settings: VmSettings;
  /** 圧縮後のバイト数 */
  bytes: number;
}

export async function listSnapshots(s: BlobStore): Promise<SnapMeta[]> {
  const keys = (await s.keys('snap/')).filter((k) => k.endsWith('.json'));
  const all = await Promise.all(keys.map((k) => getJSON<SnapMeta>(s, k)));
  return all.filter((x): x is SnapMeta => !!x).sort((a, b) => b.createdAt - a.createdAt);
}

export async function removeSnapshot(s: BlobStore, id: string): Promise<void> {
  await s.remove(`snap/${id}/state`);
  await s.remove(`snap/${id}.json`);
}
