import { transform, Transform } from 'sucrase';

const MAX_CACHE_ENTRIES = 512;
const cache = new Map<string, { src: string; out: string }>();
/** Compiles TS, JSX and ES modules to CommonJS. Types are stripped, not checked. */
export function compile(files: Record<string, Uint8Array>): Record<string, string> {
  const out: Record<string, string> = {}, dec = new TextDecoder();
  const active = new Set<string>();
  for (const [path, data] of Object.entries(files)) {
    const ext = /\.(tsx?|jsx|mts|cts|mjs|js)$/.exec(path)?.[1];
    if (!ext || path.endsWith('.d.ts')) continue;
    const src = dec.decode(data); active.add(path);
    if (ext === 'js' && !/^\s*(?:import[\s{*"']|export[\s{*])/m.test(src)) continue;
    let hit = cache.get(path);
    if (hit?.src !== src) {
      const transforms: Transform[] = ['imports'];
      if (ext.includes('ts')) transforms.push('typescript');
      if (ext.endsWith('x')) transforms.push('jsx');
      let code: string;
      try { code = transform(src, { transforms, jsxRuntime: 'automatic', production: true, filePath: path }).code; }
      catch (e) { code = `throw new SyntaxError(${JSON.stringify(path + ': ' + (e as Error).message)})`; }
      cache.delete(path);
      cache.set(path, hit = { src, out: code });
    } else {
      // Refresh insertion order to implement LRU.
      cache.delete(path); cache.set(path, hit);
    }
    out[path] = hit.out;
  }
  // Remove deleted paths from the current source set and cap long-lived sessions.
  for (const key of cache.keys()) if (!active.has(key)) cache.delete(key);
  while (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
  return out;
}
export function clearTransformCache() { cache.clear(); }
export function transformCacheSize() { return cache.size; }
