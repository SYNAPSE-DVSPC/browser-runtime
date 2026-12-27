import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';

const packageRequire = createRequire(import.meta.url);

export const RUNTIME_ASSET_GROUPS = Object.freeze([
  { name: 'Python / Pyodide', files: ['pyodide/pyodide.mjs', 'pyodide/pyodide-lock.json'] },
  { name: 'SQLite / SQL.js', files: ['sql.js/dist/sql-wasm.js', 'sql.js/dist/sql-wasm.wasm'] },
  { name: 'PostgreSQL / PGlite', files: ['@electric-sql/pglite/dist/index.js'] },
  { name: 'Lua / Wasmoon', files: ['wasmoon/dist/index.js', 'wasmoon/dist/glue.wasm'] },
  { name: 'Ruby WASM', files: ['@ruby/wasm-wasi/dist/browser.umd.js', '@ruby/3.4-wasm-wasi/dist/ruby+stdlib.wasm'] },
  { name: 'Prolog / SWI-Prolog WASM', files: ['swipl-wasm/dist/swipl/swipl-bundle.js'] },
  { name: 'IDE editor assets', files: ['monaco-editor/min/vs/loader.js', '@xterm/xterm/css/xterm.css', '@xterm/addon-fit/package.json'] },
  { name: 'Remote browser Node modules', packages: ['playwright', 'ws'] },
]);

export function inspectRuntimeAssets(projectRoot = process.cwd(), resolveNodePackage = name => {
  try { packageRequire.resolve(name, { paths: [resolve(projectRoot)] }); return true; }
  catch { return false; }
}) {
  const root = resolve(projectRoot);
  const nodeModules = join(root, 'node_modules');
  return {
    projectRoot: root,
    assetBase: '/node_modules/',
    groups: RUNTIME_ASSET_GROUPS.map(group => {
      const missingFiles = (group.files ?? []).filter(file => !existsSync(join(nodeModules, file)));
      const missingPackages = (group.packages ?? []).filter(name => !resolveNodePackage(name));
      const missing = [...missingFiles, ...missingPackages.map(name => `package:${name}`)];
      return { name: group.name, files: group.files ?? [], packages: group.packages ?? [], missing, ready: missing.length === 0 };
    }),
  };
}
