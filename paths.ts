/**
 * public/ 配下のファイルの URL。Vite の base（GitHub Pages の /<repo>/ など）を含めて返す。
 * 例: asset('v86/v86.wasm') → '/v86/v86.wasm'（開発時） / '/my-repo/v86/v86.wasm'（Pages）
 */
export const asset = (path: string): string => import.meta.env.BASE_URL + path.replace(/^\/+/, '');
