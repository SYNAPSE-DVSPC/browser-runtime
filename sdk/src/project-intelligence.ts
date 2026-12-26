/**
 * Runtime Intelligence: bounded, read-only project discovery and framework qualification.
 *
 * Discovery reads bounded dependency manifests and selected source files as plain text
 * for static import-token matching. It never imports or evaluates project modules,
 * loads executable configuration, runs lifecycle scripts, or installs dependencies.
 * Execution readiness must be proven by a later adapter verification.
 */

export type ProjectEcosystem = 'javascript' | 'python' | 'php' | 'ruby' | 'go' | 'rust' | 'java' | 'dotnet' | 'elixir' | 'unknown';
export type ProjectLayer = 'frontend' | 'fullstack' | 'backend' | 'api';
export type ProjectEvidenceKind = 'dependency' | 'manifest' | 'config' | 'lockfile' | 'entrypoint' | 'source-marker';
export type FrameworkQualification = 'qualified' | 'recognized' | 'ambiguous';
export type ProjectIntegration = 'existing-starter' | 'detector-only';

export interface ProjectFileTree {
  files: string[];
  directories?: string[];
}

export interface ProjectScanStat {
  kind?: 'file' | 'dir';
  size?: number;
  isSymbolicLink?: boolean;
}

/** Minimal filesystem contract implemented by BrowserRuntime and VivariRuntime. */
export interface ProjectScanSource {
  listTree?(): ProjectFileTree | Promise<ProjectFileTree>;
  list?(directory?: string): string[] | Promise<string[]>;
  readText(path: string): string | Promise<string>;
  stat?(path: string): ProjectScanStat | Promise<ProjectScanStat>;
}

export interface ProjectScanOptions {
  /** Maximum visible file paths considered. Defaults to 5,000. */
  maxFiles?: number;
  /** Maximum path depth below each project root. Defaults to 20. */
  maxDepth?: number;
  /** Maximum bytes read from one manifest file. Defaults to 192 KiB. */
  maxFileBytes?: number;
  /** Maximum source files inspected as plain text for static import markers. Defaults to 48. */
  maxSourceFiles?: number;
  /** Maximum bytes read from one source file. Defaults to 64 KiB. */
  maxSourceFileBytes?: number;
  /** Total manifest/source read budget. Defaults to 2 MiB. */
  maxTotalBytes?: number;
}

export interface ProjectEvidence {
  path: string;
  kind: ProjectEvidenceKind;
  detail: string;
  weight: number;
}

export interface FrameworkFinding {
  id: string;
  name: string;
  ecosystem: ProjectEcosystem;
  layer: ProjectLayer;
  confidence: number;
  qualification: FrameworkQualification;
  integration: ProjectIntegration;
  evidence: ProjectEvidence[];
  reasons: string[];
  /** True means a starter exists; it does not claim this arbitrary project can run. */
  starterAvailable: boolean;
  /** Runtime execution is deliberately not inferred during static discovery. */
  executionStatus: 'not-verified';
}

export interface ToolchainFinding {
  id: string;
  name: string;
  ecosystem: ProjectEcosystem;
  confidence: number;
  evidence: ProjectEvidence[];
}

export interface ManifestFinding {
  kind: string;
  path: string;
  valid: boolean | null;
}

export interface PackageManagerFinding {
  id: string;
  ecosystem: 'javascript' | 'python';
  confidence: number;
  source: string;
  conflicts: string[];
}

export interface ProjectRootAnalysis {
  /** '.' denotes the workspace root; all other paths are workspace-relative. */
  path: string;
  files: number;
  manifests: ManifestFinding[];
  packageManager?: PackageManagerFinding;
  packageManagers: PackageManagerFinding[];
  languages: ProjectEcosystem[];
  buildTools: ToolchainFinding[];
  frameworks: FrameworkFinding[];
  workspace: { isRoot: boolean; members: string[] };
  qualification: 'qualified' | 'recognized' | 'needs-review' | 'unclassified';
  warnings: string[];
}

export interface ProjectAnalysis {
  version: 1;
  mode: 'read-only-static-analysis';
  filesDiscovered: number;
  filesInspected: number;
  sourceFilesInspected: number;
  bytesRead: number;
  truncated: boolean;
  roots: ProjectRootAnalysis[];
  warnings: string[];
}

interface FrameworkRule {
  id: string;
  name: string;
  ecosystem: ProjectEcosystem;
  layer: ProjectLayer;
  packages?: string[];
  configs?: string[];
  markers?: string[];
  starter?: boolean;
  manifestKinds?: string[];
}

interface ToolRule {
  id: string;
  name: string;
  ecosystem: ProjectEcosystem;
  packages?: string[];
  configs?: string[];
}

const IGNORED_SEGMENTS = new Set([
  'node_modules', '.git', '.vivari', '.next', '.nuxt', '.svelte-kit', '.astro', '.angular',
  'dist', 'build', 'out', 'coverage', '.cache', '.turbo', '.vercel', '.netlify',
  '__pycache__', '.venv', 'venv', 'vendor', 'target', 'bin', 'obj', '.idea', '.vscode',
]);
const ROOT_MARKERS = new Set([
  'package.json', 'pyproject.toml', 'requirements.txt', 'requirements-dev.txt', 'pipfile',
  'cargo.toml', 'go.mod', 'composer.json', 'gemfile', 'pom.xml', 'build.gradle',
  'build.gradle.kts', 'angular.json', 'deno.json', 'deno.jsonc', 'mix.exs',
  'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb',
  'uv.lock', 'poetry.lock', 'pipfile.lock', 'pnpm-workspace.yaml',
]);
const MANIFEST_NAMES = new Set([
  'package.json', 'pyproject.toml', 'requirements.txt', 'requirements-dev.txt', 'requirements.in',
  'pipfile', 'cargo.toml', 'go.mod', 'composer.json', 'gemfile', 'pom.xml', 'build.gradle',
  'build.gradle.kts', 'deno.json', 'deno.jsonc', 'mix.exs',
]);
const LOCKFILES: Record<string, { id: string; ecosystem: 'javascript' | 'python' }> = {
  'package-lock.json': { id: 'npm', ecosystem: 'javascript' },
  'npm-shrinkwrap.json': { id: 'npm', ecosystem: 'javascript' },
  'pnpm-lock.yaml': { id: 'pnpm', ecosystem: 'javascript' },
  'yarn.lock': { id: 'yarn', ecosystem: 'javascript' },
  'bun.lock': { id: 'bun', ecosystem: 'javascript' },
  'bun.lockb': { id: 'bun', ecosystem: 'javascript' },
  'uv.lock': { id: 'uv', ecosystem: 'python' },
  'poetry.lock': { id: 'poetry', ecosystem: 'python' },
  'pipfile.lock': { id: 'pipenv', ecosystem: 'python' },
};

const FRAMEWORKS: FrameworkRule[] = [
  { id: 'react', name: 'React', ecosystem: 'javascript', layer: 'frontend', packages: ['react', 'react-dom', '@vitejs/plugin-react', '@vitejs/plugin-react-swc'], starter: true },
  { id: 'vue', name: 'Vue', ecosystem: 'javascript', layer: 'frontend', packages: ['vue', '@vitejs/plugin-vue'], starter: true },
  { id: 'svelte', name: 'Svelte', ecosystem: 'javascript', layer: 'frontend', packages: ['svelte', '@sveltejs/vite-plugin-svelte'], markers: ['App.svelte'], starter: true },
  { id: 'solid', name: 'Solid', ecosystem: 'javascript', layer: 'frontend', packages: ['solid-js', 'vite-plugin-solid'], starter: true },
  { id: 'preact', name: 'Preact', ecosystem: 'javascript', layer: 'frontend', packages: ['preact', '@preact/preset-vite'], starter: true },
  { id: 'lit', name: 'Lit', ecosystem: 'javascript', layer: 'frontend', packages: ['lit'], starter: true },
  { id: 'next', name: 'Next.js', ecosystem: 'javascript', layer: 'fullstack', packages: ['next'], configs: ['next.config.js', 'next.config.mjs', 'next.config.ts', 'next.config.cjs'] },
  { id: 'nuxt', name: 'Nuxt', ecosystem: 'javascript', layer: 'fullstack', packages: ['nuxt'], configs: ['nuxt.config.js', 'nuxt.config.ts', 'nuxt.config.mjs'] },
  { id: 'sveltekit', name: 'SvelteKit', ecosystem: 'javascript', layer: 'fullstack', packages: ['@sveltejs/kit'], configs: ['svelte.config.js', 'svelte.config.ts', 'svelte.config.mjs'] },
  { id: 'astro', name: 'Astro', ecosystem: 'javascript', layer: 'fullstack', packages: ['astro'], configs: ['astro.config.js', 'astro.config.mjs', 'astro.config.ts'] },
  { id: 'angular', name: 'Angular', ecosystem: 'javascript', layer: 'frontend', packages: ['@angular/core'], configs: ['angular.json'] },
  { id: 'react-router', name: 'React Router Framework Mode', ecosystem: 'javascript', layer: 'fullstack', packages: ['@react-router/dev'], configs: ['react-router.config.ts', 'react-router.config.js'] },
  { id: 'express', name: 'Express', ecosystem: 'javascript', layer: 'backend', packages: ['express'], starter: true },
  { id: 'fastify', name: 'Fastify', ecosystem: 'javascript', layer: 'backend', packages: ['fastify'], starter: true },
  { id: 'koa', name: 'Koa', ecosystem: 'javascript', layer: 'backend', packages: ['koa'], starter: true },
  { id: 'hono', name: 'Hono', ecosystem: 'javascript', layer: 'backend', packages: ['hono'], starter: true },
  { id: 'nest', name: 'NestJS', ecosystem: 'javascript', layer: 'backend', packages: ['@nestjs/core'] },
  { id: 'adonis', name: 'AdonisJS', ecosystem: 'javascript', layer: 'backend', packages: ['@adonisjs/core'] },
  { id: 'hapi', name: 'Hapi', ecosystem: 'javascript', layer: 'backend', packages: ['@hapi/hapi', 'hapi'] },
  { id: 'graphql-yoga', name: 'GraphQL Yoga', ecosystem: 'javascript', layer: 'api', packages: ['graphql-yoga'], starter: true },
  { id: 'apollo', name: 'Apollo Server', ecosystem: 'javascript', layer: 'api', packages: ['@apollo/server'] },
  { id: 'mercurius', name: 'Mercurius', ecosystem: 'javascript', layer: 'api', packages: ['mercurius'] },
  { id: 'socketio', name: 'Socket.IO', ecosystem: 'javascript', layer: 'backend', packages: ['socket.io'], starter: true },
  { id: 'trpc', name: 'tRPC', ecosystem: 'javascript', layer: 'api', packages: ['@trpc/server'] },
  { id: 'flask', name: 'Flask', ecosystem: 'python', layer: 'backend', packages: ['flask'], starter: true },
  { id: 'fastapi', name: 'FastAPI', ecosystem: 'python', layer: 'api', packages: ['fastapi'], starter: true },
  { id: 'django', name: 'Django', ecosystem: 'python', layer: 'fullstack', packages: ['django'], markers: ['manage.py'], starter: true },
  { id: 'starlette', name: 'Starlette', ecosystem: 'python', layer: 'backend', packages: ['starlette'] },
  { id: 'litestar', name: 'Litestar', ecosystem: 'python', layer: 'backend', packages: ['litestar'] },
  { id: 'quart', name: 'Quart', ecosystem: 'python', layer: 'backend', packages: ['quart'] },
];

const TOOLS: ToolRule[] = [
  { id: 'vite', name: 'Vite', ecosystem: 'javascript', packages: ['vite'], configs: ['vite.config.js', 'vite.config.mjs', 'vite.config.ts', 'vite.config.mts'] },
  { id: 'webpack', name: 'Webpack', ecosystem: 'javascript', packages: ['webpack'], configs: ['webpack.config.js', 'webpack.config.cjs', 'webpack.config.mjs', 'webpack.config.ts'] },
  { id: 'rspack', name: 'Rspack', ecosystem: 'javascript', packages: ['@rspack/core'], configs: ['rspack.config.js', 'rspack.config.ts'] },
  { id: 'rsbuild', name: 'Rsbuild', ecosystem: 'javascript', packages: ['@rsbuild/core'], configs: ['rsbuild.config.js', 'rsbuild.config.ts'] },
  { id: 'esbuild', name: 'esbuild', ecosystem: 'javascript', packages: ['esbuild'] },
  { id: 'angular-cli', name: 'Angular CLI builder', ecosystem: 'javascript', packages: ['@angular/cli'], configs: ['angular.json'] },
];

const PACKAGE_FILES = new Set(['package.json', 'composer.json']);
const SOURCE_MARKERS = new Set([
  'app.vue', 'app.svelte', 'app.tsx', 'app.jsx', 'app.ts', 'app.js', 'main.tsx', 'main.jsx',
  'main.ts', 'main.js', 'index.tsx', 'index.jsx', 'index.ts', 'index.js', 'server.ts', 'server.js',
  'entry.tsx', 'entry.jsx', 'entry.ts', 'entry.js', 'manage.py', 'main.py', 'app.py', 'program.cs',
  'go.mod', 'cargo.toml',
]);

function isRequirementsManifest(name: string): boolean {
  return /^requirements(?:[-_.][a-z0-9_.-]+)?\.(?:txt|in)$/i.test(name);
}

function assertPositiveInteger(value: number | undefined, fallback: number, name: string): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved <= 0) throw new RangeError(`${name} must be a positive integer`);
  return resolved;
}

function normalizeFilePath(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw || raw.length > 1024 || raw.startsWith('/') || /^[a-z]:($|\/)/i.test(raw) || raw.includes('\\') || raw.includes('\0')) return;
  const parts = raw.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return;
  if (parts.some(part => IGNORED_SEGMENTS.has(part.toLowerCase()))) return;
  return parts.join('/');
}

function depthOf(path: string): number { return path ? path.split('/').length - 1 : 0; }
function dirname(path: string): string { const i = path.lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i); }
function basename(path: string): string { return path.slice(path.lastIndexOf('/') + 1).toLowerCase(); }
function within(path: string, root: string): boolean { return root === '' || path.startsWith(root + '/'); }

function packagePresent(text: string, name: string, parsed: Record<string, any> | undefined): boolean {
  if (parsed) {
    for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const deps = parsed[group];
      if (deps && typeof deps === 'object' && Object.hasOwn(deps, name)) return true;
    }
    return false;
  }
  // Static fallback for damaged JSON. This is intentionally a signal, not a parser.
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`["']${escaped}["']\\s*:`).test(text);
}

function stripJsonComments(text: string): string {
  let out = '', quote = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i], next = text[i + 1];
    if (quote) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') quote = false;
      continue;
    }
    if (ch === '"') { quote = true; out += ch; continue; }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n'; continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') out += '\n';
        i++;
      }
      i++; continue;
    }
    out += ch;
  }
  let clean = '', inString = false, slash = false;
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (inString) {
      clean += ch;
      if (slash) slash = false;
      else if (ch === '\\') slash = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; clean += ch; continue; }
    if (ch === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j])) j++;
      if (out[j] === '}' || out[j] === ']') continue;
    }
    clean += ch;
  }
  return clean;
}

function parseJson(text: string): Record<string, any> | undefined {
  try {
    const parsed = JSON.parse(stripJsonComments(text.replace(/^\uFEFF/, '')));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, any> : undefined;
  } catch { return undefined; }
}

function hasPythonRequirement(text: string, name: string): boolean {
  const normalized = name.toLowerCase().replace(/[-_.]+/g, '[-_.]+');
  const line = new RegExp(`(?:^|[\\s,\\[\"'])${normalized}(?=[<=>!~;\\]\"'\\s]|$)`, 'im');
  return line.test(text);
}

function uniqueEvidence(items: ProjectEvidence[]): ProjectEvidence[] {
  const seen = new Set<string>();
  return items.filter(item => {
    const key = `${item.path}\0${item.kind}\0${item.detail}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

function confidenceOf(evidence: ProjectEvidence[]): number {
  if (!evidence.length) return 0;
  const remaining = evidence.reduce((value, item) => value * (1 - Math.max(0, Math.min(0.99, item.weight))), 1);
  return Math.round(Math.min(0.99, 1 - remaining) * 100) / 100;
}

function addEvidence(map: Map<string, ProjectEvidence[]>, id: string, evidence: ProjectEvidence) {
  const list = map.get(id) ?? []; list.push(evidence); map.set(id, list);
}

function addRootMarker(roots: Set<string>, path: string) {
  roots.add(dirname(path));
}

function candidateRootForSource(path: string): string | undefined {
  const base = basename(path);
  const parts = path.split('/');
  const sourceFolders = new Set(['src', 'app', 'pages', 'components', 'routes']);
  const serviceFolders = new Set(['backend', 'server', 'client', 'frontend', 'api', 'web']);
  for (let index = 0; index < parts.length - 1; index++) {
    const segment = parts[index]!.toLowerCase();
    if (serviceFolders.has(segment)) return parts.slice(0, index + 1).join('/');
    if (sourceFolders.has(segment)) return parts.slice(0, index).join('/');
  }
  if (SOURCE_MARKERS.has(base)) return dirname(path);
  return undefined;
}

function isSourceCandidate(path: string): boolean {
  const base = basename(path);
  if (!/\.(?:[cm]?[jt]sx?|vue|svelte|astro|py)$/i.test(base)) return false;
  if (/^(?:vite|next|nuxt|astro|svelte|webpack|rspack|rsbuild|react-router)\.config\./i.test(base)) return false;
  if (/^(?:manage|settings|wsgi|asgi|conftest|setup)\.py$/i.test(base)) return false;
  const parts = path.split('/').map(part => part.toLowerCase());
  if (parts.some(part => ['config', 'configs', 'scripts', 'tests', 'test', '__tests__', 'fixtures', 'examples', 'docs'].includes(part))) return false;
  return parts.some(part => ['src', 'app', 'pages', 'components', 'routes', 'server', 'backend'].includes(part))
    || /^(?:app|main|index|server|entry|client|middleware)\.(?:[cm]?[jt]sx?|py)$/i.test(base)
    || /^App\.(?:[jt]sx?|vue|svelte)$/i.test(base);
}

function sourcePriority(path: string): number {
  const base = basename(path);
  if (/^(?:main|index|app|server|entry|client)\.(?:[cm]?[jt]sx?|py)$/i.test(base)) return 0;
  if (/^App\./i.test(base)) return 1;
  return 2;
}

function sourceImportPresent(text: string, packageName: string, ecosystem: ProjectEcosystem): boolean {
  const escaped = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (ecosystem === 'python') {
    const normalized = escaped.replace(/[-]/g, '[-_]');
    return new RegExp(`^\\s*(?:from|import)\\s+${normalized}(?:\\.|\\s|$)`, 'im').test(text);
  }
  return new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\bimport\\s+|\\brequire\\s*\\(\\s*)[\"']${escaped}(?:\\/[^\"']*)?[\"']`).test(text);
}

function jsPackageManager(manifest: Record<string, any> | undefined, fileNames: Set<string>, manifestPath: string): PackageManagerFinding | undefined {
  const declared = typeof manifest?.packageManager === 'string' ? manifest.packageManager.split('@')[0].toLowerCase() : '';
  const lock = [...fileNames].map(name => LOCKFILES[name]).find(item => item?.ecosystem === 'javascript');
  const marker = declared && ['npm', 'pnpm', 'yarn', 'bun'].includes(declared) ? declared : undefined;
  // A package.json alone does not identify npm: pnpm, Yarn and Bun use the same manifest.
  const id = marker ?? lock?.id;
  if (!id) return;
  const lockName = Object.keys(LOCKFILES).find(name => LOCKFILES[name]?.ecosystem === 'javascript' && LOCKFILES[name]?.id === lock?.id);
  const conflicts: string[] = [];
  if (marker && lock && marker !== lock.id) conflicts.push(`packageManager declares ${marker} but ${lockName} indicates ${lock.id}`);
  const lockIds = [...fileNames].map(name => LOCKFILES[name]).filter(item => item?.ecosystem === 'javascript').map(item => item!.id);
  for (const other of [...new Set(lockIds)].filter(value => value !== id)) conflicts.push(`multiple JavaScript lockfiles indicate ${id} and ${other}`);
  return { id, ecosystem: 'javascript', confidence: conflicts.length ? 0.72 : marker ? 0.98 : lock ? 0.9 : 0.5, source: marker ? `${manifestPath}#packageManager` : lockName ?? manifestPath, conflicts };
}

function pythonPackageManager(pyproject: string | undefined, fileNames: Set<string>): PackageManagerFinding | undefined {
  const hasPoetry = fileNames.has('poetry.lock') || Boolean(pyproject && /\[tool\.poetry(?:\.|\s*\])/i.test(pyproject));
  const hasUv = fileNames.has('uv.lock') || Boolean(pyproject && /\[tool\.uv(?:\.|\s*\])/i.test(pyproject));
  const hasPipenv = fileNames.has('pipfile.lock') || fileNames.has('pipfile');
  const requirementsSource = [...fileNames].find(name => isRequirementsManifest(name));
  const hasRequirements = Boolean(requirementsSource);
  const found = [hasUv && 'uv', hasPoetry && 'poetry', hasPipenv && 'pipenv', hasRequirements && 'pip'].filter(Boolean) as string[];
  if (!found.length) return;
  const preferred = hasUv ? 'uv' : hasPoetry ? 'poetry' : hasPipenv ? 'pipenv' : 'pip';
  const conflicts = found.filter(item => item !== preferred).map(item => `also found ${item} metadata`);
  return { id: preferred, ecosystem: 'python', confidence: conflicts.length ? 0.72 : 0.9, source: preferred === 'pip' ? requirementsSource! : preferred, conflicts };
}

function inferLanguages(paths: string[], manifests: Set<string>): ProjectEcosystem[] {
  const languages = new Set<ProjectEcosystem>();
  if (paths.some(path => /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/i.test(path)) || manifests.has('package.json') || manifests.has('deno.json') || manifests.has('deno.jsonc')) languages.add('javascript');
  if (paths.some(path => /\.py$/i.test(path)) || manifests.has('pyproject.toml') || [...manifests].some(name => isRequirementsManifest(name)) || manifests.has('pipfile')) languages.add('python');
  if (paths.some(path => /\.php$/i.test(path)) || manifests.has('composer.json')) languages.add('php');
  if (paths.some(path => /\.rb$/i.test(path)) || manifests.has('gemfile')) languages.add('ruby');
  if (paths.some(path => /\.go$/i.test(path)) || manifests.has('go.mod')) languages.add('go');
  if (paths.some(path => /\.rs$/i.test(path)) || manifests.has('cargo.toml')) languages.add('rust');
  if (paths.some(path => /\.java$/i.test(path)) || manifests.has('pom.xml') || manifests.has('build.gradle') || manifests.has('build.gradle.kts')) languages.add('java');
  if (paths.some(path => /\.(?:cs|fs|vb)$/i.test(path)) || paths.some(path => /\.(?:csproj|fsproj)$/i.test(path))) languages.add('dotnet');
  if (paths.some(path => /\.exs?$/i.test(path)) || manifests.has('mix.exs')) languages.add('elixir');
  return [...languages].sort();
}

function markerEvidence(path: string, rule: FrameworkRule): ProjectEvidence[] {
  const base = basename(path);
  if (rule.configs?.some(item => item.toLowerCase() === base)) return [{ path, kind: 'config', detail: `${rule.name} configuration file`, weight: 0.92 }];
  if (rule.markers?.some(item => item.toLowerCase() === base)) return [{ path, kind: 'source-marker', detail: `${rule.name} project marker`, weight: 0.78 }];
  if (rule.id === 'angular' && base === 'angular.json') return [{ path, kind: 'config', detail: 'Angular workspace configuration', weight: 0.95 }];
  return [];
}

function findPackageEvidence(rule: FrameworkRule, packageTexts: Array<{path: string; text: string; parsed?: Record<string, any>}>, pythonTexts: Array<{path: string; text: string}>): ProjectEvidence[] {
  const found: ProjectEvidence[] = [];
  if (rule.ecosystem === 'javascript') {
    for (const doc of packageTexts) for (const pkg of rule.packages ?? []) {
      if (packagePresent(doc.text, pkg, doc.parsed)) found.push({ path: doc.path, kind: 'dependency', detail: `declares ${pkg}`, weight: doc.parsed ? 0.9 : 0.58 });
    }
  } else if (rule.ecosystem === 'python') {
    for (const doc of pythonTexts) for (const pkg of rule.packages ?? []) {
      if (hasPythonRequirement(doc.text, pkg)) found.push({ path: doc.path, kind: 'dependency', detail: `declares ${pkg}`, weight: 0.88 });
    }
  }
  return found;
}

function analyzeRoot(root: string, rootFiles: string[], nestedRoots: string[], read: Map<string, string>, sourceRead: Map<string, string>, readErrors: Set<string>): ProjectRootAnalysis {
  const manifests: ManifestFinding[] = [];
  const manifestNames = new Set<string>();
  const packageTexts: Array<{path: string; text: string; parsed?: Record<string, any>}> = [];
  const pythonTexts: Array<{path: string; text: string}> = [];
  const rootWarnings: string[] = [];
  let packageManifest: Record<string, any> | undefined;
  let packageManifestPath = 'package.json';
  let pyproject: string | undefined;
  const relative = (path: string) => root ? path.slice(root.length + 1) : path;

  for (const path of rootFiles) {
    const rel = relative(path), name = basename(path), text = read.get(path);
    if (MANIFEST_NAMES.has(name) || isRequirementsManifest(name)) {
      manifestNames.add(name);
      const isJson = PACKAGE_FILES.has(name);
      const parsed = isJson && text !== undefined ? parseJson(text) : undefined;
      const valid = text === undefined || !isJson ? null : Boolean(parsed);
      manifests.push({ kind: name, path: rel, valid });
      if (text === undefined) {
        if (readErrors.has(path)) rootWarnings.push(`Could not read ${rel}; it was skipped.`);
        continue;
      }
      if (name === 'package.json') {
        packageManifest ??= parsed;
        if (packageManifest === parsed) packageManifestPath = rel;
        packageTexts.push({ path: rel, text, parsed });
        if (!parsed) rootWarnings.push(`${rel} is malformed; framework matching used conservative text-only signals.`);
      }
      if (name === 'pyproject.toml' || isRequirementsManifest(name) || name === 'pipfile') {
        pythonTexts.push({ path: rel, text });
        if (name === 'pyproject.toml') pyproject = text;
      }
    }
  }

  const fileNames = new Set(rootFiles.map(path => basename(path)));
  const frameworkEvidence = new Map<string, ProjectEvidence[]>();
  for (const rule of FRAMEWORKS) {
    for (const evidence of findPackageEvidence(rule, packageTexts, pythonTexts)) addEvidence(frameworkEvidence, rule.id, evidence);
    for (const path of rootFiles) for (const evidence of markerEvidence(relative(path), rule)) addEvidence(frameworkEvidence, rule.id, evidence);
    for (const path of rootFiles) {
      const sourceText = sourceRead.get(path);
      if (sourceText === undefined) continue;
      for (const pkg of rule.packages ?? []) if (sourceImportPresent(sourceText, pkg, rule.ecosystem)) {
        addEvidence(frameworkEvidence, rule.id, { path: relative(path), kind: 'source-marker', detail: `static import of ${pkg}`, weight: 0.8 });
      }
    }
  }


  const frameworkFindings: FrameworkFinding[] = [];
  for (const rule of FRAMEWORKS) {
    const evidence = uniqueEvidence(frameworkEvidence.get(rule.id) ?? []);
    if (!evidence.length) continue;
    const confidence = confidenceOf(evidence);
    const hasStrongSignal = evidence.some(item => item.weight >= 0.78);
    const qualification: FrameworkQualification = confidence >= 0.78 && hasStrongSignal ? 'qualified' : 'recognized';
    const reasons = evidence.map(item => `${item.detail} (${item.path || '.'})`);
    if (qualification !== 'qualified') reasons.push('More project evidence is needed before adapter selection.');
    frameworkFindings.push({
      id: rule.id,
      name: rule.name,
      ecosystem: rule.ecosystem,
      layer: rule.layer,
      confidence,
      qualification,
      integration: rule.starter ? 'existing-starter' : 'detector-only',
      evidence,
      reasons,
      starterAvailable: Boolean(rule.starter),
      executionStatus: 'not-verified',
    });
  }
  frameworkFindings.sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name));

  const toolFindings: ToolchainFinding[] = [];
  for (const rule of TOOLS) {
    const evidence: ProjectEvidence[] = [];
    for (const doc of packageTexts) for (const pkg of rule.packages ?? []) {
      if (packagePresent(doc.text, pkg, doc.parsed)) evidence.push({ path: doc.path, kind: 'dependency', detail: `declares ${pkg}`, weight: doc.parsed ? 0.88 : 0.56 });
    }
    for (const path of rootFiles) if (rule.configs?.includes(basename(path))) evidence.push({ path: relative(path), kind: 'config', detail: `${rule.name} configuration file`, weight: 0.9 });
    const unique = uniqueEvidence(evidence);
    if (unique.length) toolFindings.push({ id: rule.id, name: rule.name, ecosystem: rule.ecosystem, confidence: confidenceOf(unique), evidence: unique });
  }
  toolFindings.sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name));

  const lockfileFindings = rootFiles.filter(path => LOCKFILES[basename(path)]);
  const jsLockNames = new Set(lockfileFindings.map(path => basename(path)).filter(name => LOCKFILES[name]?.ecosystem === 'javascript'));
  const packageManagers = [
    jsPackageManager(packageManifest, jsLockNames, packageManifestPath),
    pythonPackageManager(pyproject, fileNames),
  ].filter(Boolean) as PackageManagerFinding[];
  const packageManager = packageManagers[0];
  for (const manager of packageManagers) if (manager.conflicts.length) rootWarnings.push(...manager.conflicts.map(item => `Package-manager conflict: ${item}.`));

  const languages = inferLanguages(rootFiles.map(relative), manifestNames);
  const packageWorkspaces = packageManifest?.workspaces;
  const isWorkspaceRoot = Array.isArray(packageWorkspaces) || Boolean(packageWorkspaces && typeof packageWorkspaces === 'object') || fileNames.has('pnpm-workspace.yaml');
  const members = nestedRoots.filter(child => child !== root && (root === '' || child.startsWith(root + '/')))
    .filter(child => nestedRoots.every(other => other === child || other === root || !child.startsWith(other + '/')))
    .map(child => child || '.').sort();
  const qualification: ProjectRootAnalysis['qualification'] = frameworkFindings.some(item => item.qualification === 'qualified')
    ? 'qualified'
    : frameworkFindings.length || toolFindings.length || manifests.length || languages.length
      ? (manifests.some(item => item.valid === false) ? 'needs-review' : 'recognized')
      : packageManagers.length ? 'recognized' : 'unclassified';
  if (manifests.some(item => item.valid === false) && !rootWarnings.some(item => item.includes('malformed'))) rootWarnings.push('One or more JSON manifests could not be parsed; review is required.');

  return {
    path: root || '.',
    files: rootFiles.length,
    manifests: manifests.sort((a, b) => a.path.localeCompare(b.path)),
    ...(packageManager ? { packageManager } : {}),
    packageManagers,
    languages,
    buildTools: toolFindings,
    frameworks: frameworkFindings,
    workspace: { isRoot: isWorkspaceRoot, members },
    qualification,
    warnings: [...new Set(rootWarnings)],
  };
}

/**
 * Inspects a workspace without executing any project code.
 * Pass a BrowserRuntime/VivariRuntime instance, or any object implementing ProjectScanSource.
 */
export async function detectProject(source: ProjectScanSource, options: ProjectScanOptions = {}): Promise<ProjectAnalysis> {
  if (!source || typeof source.readText !== 'function' || (typeof source.listTree !== 'function' && typeof source.list !== 'function')) {
    throw new TypeError('detectProject requires readText() and listTree() or list()');
  }
  const maxFiles = assertPositiveInteger(options.maxFiles, 5_000, 'maxFiles');
  const maxDepth = assertPositiveInteger(options.maxDepth, 20, 'maxDepth');
  const maxFileBytes = assertPositiveInteger(options.maxFileBytes, 192 * 1024, 'maxFileBytes');
  const maxSourceFiles = assertPositiveInteger(options.maxSourceFiles, 48, 'maxSourceFiles');
  const maxSourceFileBytes = assertPositiveInteger(options.maxSourceFileBytes, 64 * 1024, 'maxSourceFileBytes');
  const maxTotalBytes = assertPositiveInteger(options.maxTotalBytes, 2 * 1024 * 1024, 'maxTotalBytes');
  const tree = source.listTree ? await source.listTree() : { files: await source.list!() };
  if (!tree || !Array.isArray(tree.files)) throw new TypeError('workspace listing must return a files array');

  const warnings: string[] = [];
  const safePaths = new Set<string>();
  for (const raw of tree.files) {
    const path = normalizeFilePath(raw);
    if (!path) { warnings.push('Unsafe or unsupported workspace paths were ignored.'); continue; }
    if (depthOf(path) > maxDepth) { warnings.push(`Paths deeper than ${maxDepth} levels were skipped.`); continue; }
    safePaths.add(path);
  }
  const discovered = [...safePaths].sort((a, b) => {
    const rank = (path: string) => {
      const name = basename(path);
      return MANIFEST_NAMES.has(name) ? 0 : ROOT_MARKERS.has(name) ? 1 : (name.endsWith('.config.js') || name.endsWith('.config.ts') || name.endsWith('.config.mjs')) ? 2 : 3;
    };
    return rank(a) - rank(b) || depthOf(a) - depthOf(b) || a.localeCompare(b);
  });
  const truncated = discovered.length > maxFiles;
  const selected = discovered.slice(0, maxFiles);
  if (truncated) warnings.push(`File scan stopped at the ${maxFiles}-file safety limit.`);
  const roots = new Set<string>();
  for (const path of selected) {
    const name = basename(path);
    if (ROOT_MARKERS.has(name) || MANIFEST_NAMES.has(name) || (name.startsWith('requirements') && name.endsWith('.txt')) || name === 'angular.json' || /^(?:vite|next|nuxt|astro|svelte|webpack|rspack|rsbuild|react-router)\.config\./i.test(name)) addRootMarker(roots, path);
    const inferred = candidateRootForSource(path);
    if (inferred !== undefined) roots.add(inferred);
  }
  if (!roots.size && selected.length) roots.add('');
  const rootList = [...roots].sort((a, b) => depthOf(a) - depthOf(b) || a.localeCompare(b));
  const childRoots = new Map<string, string[]>();
  for (const root of rootList) childRoots.set(root, rootList.filter(other => other !== root && (root === '' || other.startsWith(root + '/'))));

  // Metadata is read separately. Selected source files are later read as bounded plain text for import-token matching; no config scripts are loaded.
  const candidateMetadata = selected.filter(path => {
    const name = basename(path);
    return MANIFEST_NAMES.has(name) || isRequirementsManifest(name);
  });
  // Only dependency manifests are read. Lockfiles/config files are inferred from their names, never parsed or executed.
  const readable = candidateMetadata;
  const read = new Map<string, string>();
  const sourceRead = new Map<string, string>();
  const readErrors = new Set<string>();
  let bytesRead = 0, filesInspected = 0, sourceFilesInspected = 0;
  for (const path of readable) {
    if (filesInspected >= maxFiles || bytesRead >= maxTotalBytes) { warnings.push('Metadata read budget reached; remaining metadata files were skipped.'); break; }
    try {
      const stat = source.stat ? await source.stat(path) : undefined;
      if (stat?.isSymbolicLink) { warnings.push(`Symbolic link metadata was skipped: ${path}`); continue; }
      if (stat?.kind && stat.kind !== 'file') continue;
      if (typeof stat?.size === 'number' && stat.size > maxFileBytes) { warnings.push(`Oversized metadata file skipped: ${path}`); continue; }
      const text = await source.readText(path);
      if (typeof text !== 'string') throw new TypeError('readText() did not return text');
      const size = new TextEncoder().encode(text).byteLength;
      if (size > maxFileBytes) { warnings.push(`Oversized metadata file skipped: ${path}`); continue; }
      if (bytesRead + size > maxTotalBytes) { warnings.push('Metadata read budget reached; remaining metadata files were skipped.'); break; }
      read.set(path, text); bytesRead += size; filesInspected++;
    } catch {
      readErrors.add(path);
      warnings.push(`Metadata file could not be read: ${path}`);
    }
  }

  const sourceCandidates = selected.filter(isSourceCandidate)
    .sort((a, b) => sourcePriority(a) - sourcePriority(b) || depthOf(a) - depthOf(b) || a.localeCompare(b));
  if (sourceCandidates.length > maxSourceFiles) warnings.push(`Source scan stopped at the ${maxSourceFiles}-file safety limit.`);
  for (const path of sourceCandidates.slice(0, maxSourceFiles)) {
    if (bytesRead >= maxTotalBytes) { warnings.push('Total byte read budget reached before source scan completed.'); break; }
    try {
      const stat = source.stat ? await source.stat(path) : undefined;
      if (stat?.isSymbolicLink) { warnings.push(`Symbolic link source was skipped: ${path}`); continue; }
      if (stat?.kind && stat.kind !== 'file') continue;
      if (typeof stat?.size === 'number' && stat.size > maxSourceFileBytes) { warnings.push(`Oversized source file skipped: ${path}`); continue; }
      const text = await source.readText(path);
      if (typeof text !== 'string') throw new TypeError('readText() did not return text');
      const size = new TextEncoder().encode(text).byteLength;
      if (size > maxSourceFileBytes) { warnings.push(`Oversized source file skipped: ${path}`); continue; }
      if (bytesRead + size > maxTotalBytes) { warnings.push('Total byte read budget reached before source scan completed.'); break; }
      sourceRead.set(path, text); bytesRead += size; filesInspected++; sourceFilesInspected++;
    } catch {
      warnings.push(`Source file could not be read: ${path}`);
    }
  }

  const analyses: ProjectRootAnalysis[] = [];
  for (const root of rootList) {
    const nested = (childRoots.get(root) ?? []).sort((a, b) => depthOf(a) - depthOf(b));
    const ownFiles = selected.filter(path => within(path, root) && !nested.some(child => within(path, child)));
    const analysis = analyzeRoot(root, ownFiles, nested, read, sourceRead, readErrors);
    if (analysis.files || analysis.manifests.length || analysis.frameworks.length || analysis.buildTools.length) analyses.push(analysis);
  }

  // In a workspace, link nested package roots without merging their signals into the parent project.
  for (const analysis of analyses) {
    if (analysis.workspace.isRoot) {
      analysis.workspace.members = analyses.filter(item => item.path !== analysis.path && (analysis.path === '.' || item.path.startsWith(`${analysis.path}/`)))
        .map(item => item.path).sort();
    }
  }

  return {
    version: 1,
    mode: 'read-only-static-analysis',
    filesDiscovered: safePaths.size,
    filesInspected,
    sourceFilesInspected,
    bytesRead,
    truncated: truncated || warnings.some(item => /budget|limit/.test(item)),
    roots: analyses,
    warnings: [...new Set(warnings)],
  };
}

/** Explicit alias for callers who prefer the analysis-oriented name. */
export const analyzeProject = detectProject;
