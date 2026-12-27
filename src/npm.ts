import { VirtualFS } from './vfs.js';
const parse = (v: string) => v.split(/[-+]/)[0]!.split('.').map(n => /^\d+$/.test(n) ? +n : NaN);
const cmp = (a: number[], b: number[]) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
function trustedTarball(urlValue: unknown, registry: string, name: string, version: string): boolean {
  try {
    if (typeof urlValue !== 'string' || typeof name !== 'string' || typeof version !== 'string' || !version) return false;
    const base = new URL(registry.endsWith('/') ? registry : registry + '/');
    const candidate = new URL(urlValue);
    const leaf = name.split('/').at(-1)!;
    const expected = new URL(name + '/-/' + leaf + '-' + version + '.tgz', base);
    return ['http:', 'https:'].includes(base.protocol) &&
      candidate.origin === base.origin &&
      !candidate.username && !candidate.password && !candidate.search && !candidate.hash &&
      candidate.pathname === expected.pathname;
  } catch { return false; }
}
function one(v: number[], c: string): boolean {
  const [, op = '', raw = ''] = /^(\^|~|>=|<=|>|<|=)?v?(.*)$/.exec(c)!;
  if (/^([x*]|latest)?$/i.test(raw)) return true;
  const p = parse(raw), n = p.findIndex(Number.isNaN), known = n < 0 ? p.length : n;
  const lo = [0, 1, 2].map(i => i < known ? p[i]! : 0);
  const bump = (i: number) => lo.map((x, j) => j < i ? x : j === i ? x + 1 : 0);
  if (op === '>=') return cmp(v, lo) >= 0;
  if (op === '<') return cmp(v, lo) < 0;
  if (op === '>') return known < 3 ? cmp(v, bump(known - 1)) >= 0 : cmp(v, lo) > 0;
  if (op === '<=') return known < 3 ? cmp(v, bump(known - 1)) < 0 : cmp(v, lo) <= 0;
  const upper = op === '^' ? (lo[0] || known < 2 ? 0 : lo[1] || known < 3 ? 1 : 2) : op === '~' ? (known < 2 ? 0 : 1) : known < 3 ? known - 1 : -1;
  return upper < 0 ? cmp(v, lo) === 0 : cmp(v, lo) >= 0 && cmp(v, bump(upper)) < 0;
}
export function satisfies(version: string, range: string): boolean {
  if (version.includes('-')) return version === range;
  return range.split('||').some(part => part.trim().replace(/^(\S+)\s+-\s+(\S+)$/, '>=$1 <=$2').replace(/([<>=^~]+)\s+/g, '$1').split(/\s+/).every(c => one(parse(version), c)));
}
function untar(b: Uint8Array): [string, Uint8Array][] {
  const d = new TextDecoder(), str = (o: number, l: number) => d.decode(b.subarray(o, o + l)).split('\0')[0]!;
  const out: [string, Uint8Array][] = [];
  let long: string | undefined;
  for (let o = 0; o + 512 <= b.length && b[o];) {
    const size = parseInt(str(o + 124, 12).trim() || '0', 8), type = str(o + 156, 1), prefix = str(o + 345, 155);
    const data = b.subarray(o + 512, o + 512 + size);
    if (type === 'x') long = /\d+ path=([^\n]*)\n/.exec(d.decode(data))?.[1];
    else if (type === 'L') long = d.decode(data).split('\0')[0];
    else { if (type === '' || type === '0') out.push([long ?? (prefix ? prefix + '/' : '') + str(o, 100), data]); long = undefined; }
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}
/** Installs registry packages. Lifecycle scripts never run; optional and peer deps are skipped. */
export async function install(fs: VirtualFS, root: string, wanted: Record<string, string>, log: (m: string) => void, fetcher: typeof fetch, registry = 'https://registry.npmjs.org') {
  const placed = new Map<string, string>(), docs = new Map<string, any>(), top: Record<string, string> = {};
  const lockPath = root + '/runtime-lock.json', lock: any = fs.exists(lockPath) ? JSON.parse(fs.readText(lockPath)) : {}, next: any = {};
  const queue = Object.entries(wanted).map(([name, range]) => ({ name, range, from: root }));
  const get = async (url: string, accept = '*/*') => {
    const r = await fetcher(url, { headers: { accept } });
    if (!r.ok) throw new Error(`${r.status} fetching ${url}`);
    return r;
  };
  for (const { name, range, from } of queue) {
    if (/[:/]/.test(range)) throw new Error(`unsupported-capability: spec ${name}@${range}`);
    let seen: string | undefined;
    for (let d = from; d.length >= root.length && !seen; d = d.slice(0, d.lastIndexOf('/'))) seen = placed.get(`${d}/node_modules/${name}`);
    if (seen && satisfies(seen, range)) continue;
    const dest = `${seen ? from : root}/node_modules/${name}`;
    let meta = lock[dest];
    if (!meta || !trustedTarball(meta.dist?.tarball, registry, name, meta.version) || !satisfies(meta.version, range)) {
    let doc = docs.get(name);
    if (!doc) docs.set(name, doc = await (await get(`${registry}/${name.replace('/', '%2F')}`, 'application/vnd.npm.install-v1+json')).json());
    const tagged = doc['dist-tags'][range || 'latest'], latest = doc['dist-tags'].latest;
    const version: string | undefined = tagged ?? (satisfies(latest, range) ? latest : Object.keys(doc.versions).filter(v => satisfies(v, range)).sort((a, b) => cmp(parse(b), parse(a)))[0]);
    if (!version) throw new Error(`no version of ${name} matches ${range}`);
    const m = doc.versions[version];
      if (!trustedTarball(m?.dist?.tarball, registry, name, version)) throw new Error('registry returned an untrusted tarball URL for ' + name + '@' + version);
      meta = { version, dist: { tarball: m.dist.tarball, integrity: m.dist.integrity }, dependencies: m.dependencies, hasInstallScript: m.hasInstallScript };
    }
    const version: string = meta.version;
    next[dest] = meta;
    if (placed.size >= 300) throw new Error('resource-limit: more than 300 packages');
    const tgz = await (await get(meta.dist.tarball)).arrayBuffer();
    const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-512', tgz))));
    if (!meta.dist.integrity?.includes('sha512-' + hash)) throw new Error(`integrity check failed or missing: ${name}@${version}`);
    const tar = new Uint8Array(await new Response(new Blob([tgz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    if (fs.exists(dest)) fs.rm(dest, { recursive: true });
    fs.mkdir(dest, { recursive: true });
    for (const [path, data] of untar(tar)) {
      const to = VirtualFS.resolve(dest, path.slice(path.indexOf('/') + 1));
      if (!to.startsWith(dest + '/')) throw new Error('unsafe path in ' + name);
      fs.mkdir(to.slice(0, to.lastIndexOf('/')), { recursive: true });
      fs.writeFile(to, data);
    }
    if (meta.hasInstallScript || fs.exists(dest + '/binding.gyp')) log(`warning: ${name} needs install scripts or a native build; unsupported`);
    placed.set(dest, version);
    if (dest === `${root}/node_modules/${name}`) top[name] = version;
    log(`added ${name}@${version}`);
    for (const [n, r] of Object.entries<string>(meta.dependencies ?? {})) queue.push({ name: n, range: r, from: dest });
  }
  fs.writeFile(lockPath, JSON.stringify(next, null, 1));
  return top;
}
