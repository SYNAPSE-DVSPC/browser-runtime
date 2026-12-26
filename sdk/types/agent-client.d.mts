export interface AgentClientOptions { commandTimeoutMs?: number; timeoutMs?: number }
export interface AgentBrowserClient {
  command<T = unknown>(command: string, args?: object): Promise<T>;
  close(): void;
}
export function connectAgent(url: string, token: string, options?: AgentClientOptions): Promise<AgentBrowserClient>;
