/** Typed declarations for the Tampermonkey APIs used by the script. */
export interface GmResponse { status: number; responseText: string }
export interface GmRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  data?: string;
  timeout?: number;
  onload: (r: GmResponse) => void;
  onerror: () => void;
  ontimeout: () => void;
  onabort?: () => void;
}

declare global {
  function GM_getValue<T>(key: string, fallback: T): T;
  function GM_setValue(key: string, value: unknown): void;
  function GM_deleteValue(key: string): void;
  function GM_listValues(): string[];
  function GM_xmlhttpRequest(details: GmRequest): { abort(): void };
  function GM_openInTab(url: string, options?: { active?: boolean }): void;
  function GM_registerMenuCommand(name: string, fn: () => void): void;
}
