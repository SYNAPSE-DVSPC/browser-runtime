export interface BrowserSessionIdentity {
  userId: string;
  workspaceId: string;
  sessionId: string;
}
export interface BrowserServerOptions {
  port?: number;
  /** Bind to loopback when running behind a TLS reverse proxy. */
  host?: string;
  /** Local-development shared token; use authenticate() in hosted deployments. */
  token?: string;
  origins?: string[];
  authenticate?: (token: unknown, request: { origin?: string; remoteAddress?: string; signal?: AbortSignal }) => Promise<BrowserSessionIdentity | null> | BrowserSessionIdentity | null;
  production?: boolean;
  /** A network-enforcing HTTP proxy. Production mode requires it. */
  egressProxy?: { server: string; bypass?: string; username?: string; password?: string };
  allowPrivate?: boolean;
  /** Per-session browser storage directory. Protect it as credential material. */
  stateDir?: string;
  maxSessions?: number;
  maxConnections?: number;
  authTimeoutMs?: number;
  maxPendingCommands?: number;
  maxPagesPerSession?: number;
  maxAuthFailuresPerAddress?: number;
  authFailureWindowMs?: number;
}
export interface BrowserServerHandle { token?: string; port: number; close(): Promise<void> }
export function startBrowserServer(options?: BrowserServerOptions): Promise<BrowserServerHandle>;
