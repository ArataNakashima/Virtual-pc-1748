// v86 のランタイム（libv86.js / v86.wasm / BIOS）を public/v86/ に配置する。
//   1) node_modules/v86（devDependencies）から取得
//   2) 無ければ jsDelivr / copy.sh / GitHub Releases から取得
// libv86.js と v86.wasm は必ず「同じ取得元」の組み合わせを使う（ビルド違いによる不整合を防ぐ）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'v86');
const nm = join(root, 'node_modules', 'v86');
const quiet = process.argv.includes('--quiet');
const strict = process.argv.includes('--strict'); // 取得できなければ exit 1（CI 用）
const log = (...a) => { if (!quiet) console.log('[setup:v86]', ...a); };
const warn = (...a) => console.warn('[setup:v86]', ...a);

mkdirSync(out, { recursive: true });
const has = (n) => existsSync(join(out, n));

async function http(url) {
  try {
    const r = await fetch(url, { redirect: 'follow' });
    return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
const local = async (p) => (existsSync(join(nm, p)) ? readFileSync(join(nm, p)) : null);

const sources = [
  { name: 'node_modules/v86', get: local },
  { name: 'jsDelivr', get: (p) => http(`https://cdn.jsdelivr.net/npm/v86/${p}`) },
  { name: 'copy.sh', get: (p) => http(`https://copy.sh/v86/${p}`) },
  {
    name: 'GitHub Releases',
    get: (p) => (p.startsWith('build/') ? http(`https://github.com/copy/v86/releases/latest/download/${p.slice(6)}`) : Promise.resolve(null)),
  },
];

const isWasm = (b) => !!b && b.length > 8 && b[0] === 0x00 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d;
const isScript = (b) => !!b && b.length > 1024 && b[0] !== 0x3c; // '<' で始まる = HTML のエラーページ

// --- ランタイム（libv86.js / libv86.mjs + v86.wasm）
if (!(has('v86.wasm') && (has('libv86.js') || has('libv86.mjs')))) {
  let done = false;
  for (const s of sources) {
    const wasm = await s.get('build/v86.wasm');
    if (!isWasm(wasm)) continue;
    const js = await s.get('build/libv86.js');
    const mjs = await s.get('build/libv86.mjs');
    if (!isScript(js) && !isScript(mjs)) continue;
    writeFileSync(join(out, 'v86.wasm'), wasm);
    if (isScript(js)) writeFileSync(join(out, 'libv86.js'), js);
    if (isScript(mjs)) writeFileSync(join(out, 'libv86.mjs'), mjs);
    const fb = await s.get('build/v86-fallback.wasm'); // 任意
    if (isWasm(fb)) writeFileSync(join(out, 'v86-fallback.wasm'), fb);
    log(`runtime: ${s.name}`);
    done = true;
    break;
  }
  if (!done) warn('libv86.js / v86.wasm を取得できませんでした。public/v86/ に手動で置いてください。');
}

// --- BIOS
for (const f of ['seabios.bin', 'vgabios.bin']) {
  if (has(f)) continue;
  let buf = null;
  for (const s of sources) {
    buf = await s.get(`bios/${f}`);
    if (buf && buf.length > 4096) { log(`${f}: ${s.name}`); break; }
    buf = null;
  }
  buf ??= await http(`https://raw.githubusercontent.com/copy/v86/master/bios/${f}`);
  if (buf && buf.length > 4096) writeFileSync(join(out, f), buf);
  else warn(`${f} を取得できませんでした。https://github.com/copy/v86/tree/master/bios から public/v86/ へ配置してください。`);
}

const ok = ['v86.wasm', 'seabios.bin', 'vgabios.bin'].every(has) && (has('libv86.js') || has('libv86.mjs'));
if (!quiet || !ok) log(ok ? 'OK: public/v86/ の準備ができています' : 'NG: public/v86/ に不足があります');
if (strict && !ok) process.exit(1);
