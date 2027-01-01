import { parse as parseYaml } from 'yaml';
import { detectProject, ProjectScanSource } from './project-intelligence.js';

export type RuntimeConfigSchema = 'synapse/v1' | 'browser-runtime/v1';

export interface RuntimeConfigDocument {
  schema?: RuntimeConfigSchema;
  project?: { name?: string; framework?: string; language?: string };
  runtime?: { provider?: string; environment?: string; version?: string; packageManager?: string; capabilities?: string[] };
  commands?: { install?: string; dev?: string; build?: string; start?: string; test?: string };
  preview?: { mode?: 'development' | 'production'; port?: number; host?: string; route?: string; healthcheck?: { path?: string; timeout?: number } };
  production?: { mode?: 'build-and-start' | 'static'; build?: string; start?: string; output?: string };
  deployment?: {
    enabled?: boolean; provider?: string; target?: string; region?: string;
    build?: { command?: string; output?: string }; start?: { command?: string };
    healthcheck?: { path?: string; timeout?: number };
    scaling?: { minInstances?: number; maxInstances?: number };
  };
  environment?: { required?: string[]; secrets?: Record<string, string> };
  verification?: { build?: boolean; startup?: boolean; browserMount?: boolean; consoleErrors?: boolean; routes?: string[] };
}

export interface RuntimeConfigSource extends ProjectScanSource {
  list(): string[] | Promise<string[]>;
}

export interface RuntimeConfigOptions {
  /** Explicit configuration has highest precedence over project files. It is data, never executed. */
  config?: RuntimeConfigDocument;
  /** Explicit project-relative file path. When omitted, Browser Runtime discovers supported files. */
  configFile?: string;
  /** Optional selected values that override both explicit config and project config. */
  overrides?: RuntimeConfigDocument;
}

export interface ResolvedRuntimeConfig {
  schema: 'browser-runtime/resolved-v1';
  sourceFiles: string[];
  project: { name?: string; framework?: string; language?: string };
  runtime: { provider: string; environment: string; version?: string; packageManager?: string; capabilities: string[] };
  commands: { install?: string; dev?: string; build?: string; start?: string; test?: string };
  preview: { mode: 'development' | 'production'; port?: number; host?: string; route: string; healthcheck?: { path?: string; timeout?: number } };
  production?: { mode?: 'build-and-start' | 'static'; build?: string; start?: string; output?: string };
  deployment?: RuntimeConfigDocument['deployment'];
  environment: { required: string[]; secrets: Record<string, string> };
  verification: { build: boolean; startup: boolean; browserMount: boolean; consoleErrors: boolean; routes: string[] };
  provenance: Record<string, string>;
  warnings: string[];
}

const CONFIG_CANDIDATES = [
  '.synapse/project.yml',
  '.synapse/project.yaml',
  'browser-runtime.config.yaml',
  'browser-runtime.config.yml',
  'browser-runtime.config.json',
] as const;
const ALLOWED_TOP_LEVEL = new Set(['schema', 'project', 'runtime', 'commands', 'preview', 'production', 'deployment', 'environment', 'verification']);
const COMMAND_KEYS = ['install', 'dev', 'build', 'start', 'test'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function cleanRelativePath(value: string): string {
  if (!value || value.length > 512 || value.startsWith('/') || /^[A-Za-z]:/.test(value) || value.includes('\\') || value.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`invalid project configuration path: ${value}`);
  }
  return value;
}
function parseDocument(path: string, text: string): RuntimeConfigDocument {
  let value: unknown;
  try {
    value = path.toLowerCase().endsWith('.json')
      ? JSON.parse(text.replace(/^\uFEFF/, ''))
      : parseYaml(text, { version: '1.2', uniqueKeys: true, strict: true });
  } catch (error) {
    throw new Error(`invalid configuration in ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(value)) throw new Error(`${path} must contain a configuration object`);
  const schema = value.schema;
  if (schema !== undefined && schema !== 'synapse/v1' && schema !== 'browser-runtime/v1') {
    throw new Error(`${path} uses unsupported schema "${String(schema)}"`);
  }
  return value as RuntimeConfigDocument;
}
function merge<T>(base: T, override: unknown): T {
  if (!isRecord(base) || !isRecord(override)) return (override === undefined ? base : override) as T;
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') throw new Error(`unsafe configuration key: ${key}`);
    result[key] = isRecord(value) && isRecord(result[key]) ? merge(result[key], value) : value;
  }
  return result as T;
}
function command(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > 2048 || /[\0\r\n]/.test(value)) {
    throw new Error(`${field} must be a non-empty single-line command of at most 2048 characters`);
  }
  return value.trim();
}
function stringList(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100 || value.some(item => typeof item !== 'string' || !item.trim() || item.length > 512)) {
    throw new Error(`${field} must be an array of at most 100 non-empty strings`);
  }
  return [...new Set(value.map(item => (item as string).trim()))];
}
function optionalString(value: unknown, field: string, max = 256): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\0\r\n]/.test(value)) {
    throw new Error(`${field} must be a non-empty string of at most ${max} characters`);
  }
  return value.trim();
}
function optionalProjectPath(value: unknown, field: string): string | undefined {
  const path = optionalString(value, field, 512);
  return path === undefined ? undefined : cleanRelativePath(path);
}
function optionalPort(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 65535) throw new Error('preview.port must be an integer between 1 and 65535');
  return value as number;
}
function optionalTimeout(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || (value as number) <= 0 || (value as number) > 600_000) throw new Error(`${field} must be between 1 and 600000 milliseconds`);
  return Math.trunc(value as number);
}
function optionalBoolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new Error(`${field} must be a boolean`);
  return value;
}
function optionalCount(value: unknown, field: string, minimum = 0): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > 10_000) throw new Error(`${field} must be an integer between ${minimum} and 10000`);
  return value as number;
}
function validateDeployment(value: unknown): RuntimeConfigDocument['deployment'] {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new Error('deployment must be an object');
  const build = getRecord(value, 'build');
  const start = getRecord(value, 'start');
  const healthcheck = getRecord(value, 'healthcheck');
  const scaling = getRecord(value, 'scaling');
  const minInstances = optionalCount(scaling.minInstances, 'deployment.scaling.minInstances');
  const maxInstances = optionalCount(scaling.maxInstances, 'deployment.scaling.maxInstances', 1);
  if (minInstances !== undefined && maxInstances !== undefined && minInstances > maxInstances) throw new Error('deployment.scaling.minInstances cannot exceed maxInstances');
  return {
    ...(value.enabled !== undefined ? { enabled: optionalBoolean(value.enabled, 'deployment.enabled', false) } : {}),
    ...(optionalString(value.provider, 'deployment.provider') ? { provider: optionalString(value.provider, 'deployment.provider') } : {}),
    ...(optionalString(value.target, 'deployment.target') ? { target: optionalString(value.target, 'deployment.target') } : {}),
    ...(optionalString(value.region, 'deployment.region') ? { region: optionalString(value.region, 'deployment.region') } : {}),
    ...(Object.keys(build).length ? { build: {
      ...(command(build.command, 'deployment.build.command') ? { command: command(build.command, 'deployment.build.command') } : {}),
      ...(optionalProjectPath(build.output, 'deployment.build.output') ? { output: optionalProjectPath(build.output, 'deployment.build.output') } : {}),
    } } : {}),
    ...(Object.keys(start).length ? { start: { ...(command(start.command, 'deployment.start.command') ? { command: command(start.command, 'deployment.start.command') } : {}) } } : {}),
    ...(Object.keys(healthcheck).length ? { healthcheck: {
      ...(optionalString(healthcheck.path, 'deployment.healthcheck.path', 1024) ? { path: optionalString(healthcheck.path, 'deployment.healthcheck.path', 1024) } : {}),
      ...(optionalTimeout(healthcheck.timeout, 'deployment.healthcheck.timeout') ? { timeout: optionalTimeout(healthcheck.timeout, 'deployment.healthcheck.timeout') } : {}),
    } } : {}),
    ...(Object.keys(scaling).length ? { scaling: {
      ...(minInstances !== undefined ? { minInstances } : {}),
      ...(maxInstances !== undefined ? { maxInstances } : {}),
    } } : {}),
  };
}
function parseSecrets(value: unknown): Record<string, string> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error('environment.secrets must be an object of secret references');
  const result: Record<string, string> = {};
  for (const [name, reference] of Object.entries(value)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`invalid environment secret name: ${name}`);
    if (typeof reference !== 'string' || !/^secret:\/\/[A-Za-z0-9_./:-]{1,240}$/.test(reference) || reference.split('/').includes('..')) {
      throw new Error(`environment.secrets.${name} must be a secret:// reference; secret values must not be stored in project config`);
    }
    result[name] = reference;
  }
  return result;
}
function getRecord(parent: unknown, key: string): Record<string, unknown> {
  const value = isRecord(parent) ? parent[key] : undefined;
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error(`${key} must be an object`);
  return value;
}

/**
 * Reads project configuration as inert data and resolves it into one stable execution plan.
 * It never evaluates project config code and never runs any lifecycle command.
 */
export async function resolveRuntimeConfig(source: RuntimeConfigSource, options: RuntimeConfigOptions = {}): Promise<ResolvedRuntimeConfig> {
  const allFiles = await source.list();
  const available = new Set(allFiles);
  const explicitPath = options.configFile ? cleanRelativePath(options.configFile) : undefined;
  if (explicitPath && !available.has(explicitPath)) throw new Error(`configuration file not found: ${explicitPath}`);
  const selectedPath = explicitPath ?? CONFIG_CANDIDATES.find(path => available.has(path));
  const sourceFiles: string[] = [];
  let fileConfig: RuntimeConfigDocument = {};
  if (selectedPath) {
    fileConfig = parseDocument(selectedPath, await source.readText(selectedPath));
    sourceFiles.push(selectedPath);
  }
  const packagePath = available.has('package.json') ? 'package.json' : undefined;
  let packageScripts: Record<string, unknown> = {};
  let packageName: string | undefined;
  if (packagePath) {
    try {
      const pkg = JSON.parse(await source.readText(packagePath));
      if (isRecord(pkg)) {
        packageScripts = isRecord(pkg.scripts) ? pkg.scripts : {};
        packageName = typeof pkg.name === 'string' ? pkg.name : undefined;
        sourceFiles.push(packagePath);
      }
    } catch (error) {
      throw new Error(`invalid package.json: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (options.config !== undefined && !isRecord(options.config)) throw new Error('explicit config must be an object');
  if (options.overrides !== undefined && !isRecord(options.overrides)) throw new Error('config overrides must be an object');
  const merged = merge(merge(fileConfig, options.config), options.overrides) as RuntimeConfigDocument;
  if (merged.schema !== undefined && merged.schema !== 'synapse/v1' && merged.schema !== 'browser-runtime/v1') throw new Error(`unsupported runtime configuration schema: ${String(merged.schema)}`);
  const warnings: string[] = [];
  for (const candidate of CONFIG_CANDIDATES) if (candidate !== selectedPath && available.has(candidate)) warnings.push(`ignored lower-priority config file: ${candidate}`);
  for (const key of Object.keys(merged)) if (!ALLOWED_TOP_LEVEL.has(key)) warnings.push(`unknown top-level configuration key: ${key}`);
  const project = getRecord(merged, 'project');
  const runtime = getRecord(merged, 'runtime');
  const commandsConfig = getRecord(merged, 'commands');
  const previewConfig = getRecord(merged, 'preview');
  const previewHealth = getRecord(previewConfig, 'healthcheck');
  const productionConfig = getRecord(merged, 'production');
  const deploymentConfig = getRecord(merged, 'deployment');
  const environmentConfig = getRecord(merged, 'environment');
  const verificationConfig = getRecord(merged, 'verification');
  const secrets = parseSecrets(environmentConfig.secrets);
  const required = stringList(environmentConfig.required, 'environment.required');
  for (const name of required) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`invalid environment variable name: ${name}`);
  for (const name of Object.keys(secrets)) if (!required.includes(name)) required.push(name);

  let detectedFramework: string | undefined, detectedLanguage: string | undefined, detectedPackageManager: string | undefined;
  try {
    const analysis = await detectProject(source);
    const root = analysis.roots[0];
    detectedFramework = root?.frameworks[0]?.id;
    detectedLanguage = root?.languages[0];
    detectedPackageManager = root?.packageManager?.id;
  } catch (error) {
    warnings.push(`project auto-detection unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }

  const provenance: Record<string, string> = {};
  const readCommand = (key: typeof COMMAND_KEYS[number]): string | undefined => {
    const configured = command(commandsConfig[key], key);
    if (configured !== undefined) {
      provenance[`commands.${key}`] = options.overrides?.commands?.[key] !== undefined ? 'api-overrides'
        : options.config?.commands?.[key] !== undefined ? 'explicit-api-config' : selectedPath ?? 'project-config';
      return configured;
    }
    const scriptName = key === 'install' ? undefined : key;
    const fromPackage = scriptName && command(packageScripts[scriptName], key) ? 'npm run ' + scriptName : undefined;
    if (fromPackage) provenance[`commands.${key}`] = 'package.json';
    return fromPackage;
  };
  const commands = Object.fromEntries(COMMAND_KEYS.map(key => [key, readCommand(key)])) as ResolvedRuntimeConfig['commands'];
  const rawPreviewMode = previewConfig.mode ?? 'development';
  if (rawPreviewMode !== 'development' && rawPreviewMode !== 'production') throw new Error('preview.mode must be development or production');
  const previewMode: 'development' | 'production' = rawPreviewMode;
  const rawProductionMode = productionConfig.mode;
  if (rawProductionMode !== undefined && rawProductionMode !== 'build-and-start' && rawProductionMode !== 'static') throw new Error('production.mode must be build-and-start or static');
  const productionMode: 'build-and-start' | 'static' | undefined = rawProductionMode as 'build-and-start' | 'static' | undefined;
  const deployment = validateDeployment(merged.deployment);
  const configuredFramework = optionalString(project.framework, 'project.framework');
  const configuredLanguage = optionalString(project.language, 'project.language');
  const configuredPackageManager = optionalString(runtime.packageManager, 'runtime.packageManager');
  const framework = configuredFramework?.toLowerCase() === 'auto' ? detectedFramework : configuredFramework ?? detectedFramework;
  const language = configuredLanguage?.toLowerCase() === 'auto' ? detectedLanguage : configuredLanguage ?? detectedLanguage;
  const packageManager = configuredPackageManager?.toLowerCase() === 'auto' ? detectedPackageManager : configuredPackageManager ?? detectedPackageManager;
  const output = {
    schema: 'browser-runtime/resolved-v1' as const,
    sourceFiles,
    project: {
      ...(optionalString(project.name, 'project.name') ?? packageName ? { name: optionalString(project.name, 'project.name') ?? packageName } : {}),
      ...(framework ? { framework } : {}),
      ...(language ? { language } : {}),
    },
    runtime: {
      provider: optionalString(runtime.provider, 'runtime.provider') ?? 'auto',
      environment: optionalString(runtime.environment, 'runtime.environment') ?? detectedLanguage ?? 'auto',
      ...(optionalString(runtime.version, 'runtime.version') ? { version: optionalString(runtime.version, 'runtime.version') } : {}),
      ...(packageManager ? { packageManager } : {}),
      capabilities: stringList(runtime.capabilities, 'runtime.capabilities'),
    },
    commands,
    preview: {
      mode: previewMode,
      ...(optionalPort(previewConfig.port) !== undefined ? { port: optionalPort(previewConfig.port) } : {}),
      ...(optionalString(previewConfig.host, 'preview.host') ? { host: optionalString(previewConfig.host, 'preview.host') } : {}),
      route: optionalString(previewConfig.route, 'preview.route', 1024) ?? '/',
      ...(Object.keys(previewHealth).length ? { healthcheck: {
        ...(optionalString(previewHealth.path, 'preview.healthcheck.path', 1024) ? { path: optionalString(previewHealth.path, 'preview.healthcheck.path', 1024) } : {}),
        ...(optionalTimeout(previewHealth.timeout, 'preview.healthcheck.timeout') ? { timeout: optionalTimeout(previewHealth.timeout, 'preview.healthcheck.timeout') } : {}),
      } } : {}),
    },
    ...(Object.keys(productionConfig).length || commands.build || commands.start ? { production: {
      ...(productionMode !== undefined ? { mode: productionMode } : {}),
      ...(command(productionConfig.build, 'build') ? { build: command(productionConfig.build, 'build') } : commands.build ? { build: commands.build } : {}),
      ...(command(productionConfig.start, 'start') ? { start: command(productionConfig.start, 'start') } : commands.start ? { start: commands.start } : {}),
      ...(optionalProjectPath(productionConfig.output, 'production.output') ? { output: optionalProjectPath(productionConfig.output, 'production.output') } : {}),
    } } : {}),
    ...(Object.keys(deploymentConfig).length ? { deployment } : {}),
    environment: { required, secrets },
    verification: {
      build: optionalBoolean(verificationConfig.build, 'verification.build', true),
      startup: optionalBoolean(verificationConfig.startup, 'verification.startup', true),
      browserMount: optionalBoolean(verificationConfig.browserMount, 'verification.browserMount', true),
      consoleErrors: optionalBoolean(verificationConfig.consoleErrors, 'verification.consoleErrors', true),
      routes: stringList(verificationConfig.routes ?? ['/'], 'verification.routes'),
    },
    provenance,
    warnings,
  };
  return output;
}
