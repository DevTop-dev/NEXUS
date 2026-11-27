/** Minimal Cloudflare Workers AI REST client (server side only: the token never leaves it). */

export class AiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiError';
  }
}

export interface CloudflareCredentials {
  accountId: string | null;
  apiToken: string | null;
  baseUrl: string;
}

export class WorkersAi {
  private credentials: CloudflareCredentials;
  private timeoutMs: number;

  constructor(credentials: CloudflareCredentials, timeoutMs = 30_000) {
    this.credentials = credentials;
    this.timeoutMs = timeoutMs;
  }

  get configured(): boolean {
    return !!(this.credentials.accountId && this.credentials.apiToken);
  }

  /** Returns the raw model answer: a JSON string or an already parsed object (JSON mode). */
  async run(model: string, body: Record<string, unknown>): Promise<unknown> {
    if (!this.configured) throw new AiError('A Cloudflare-hitelesítő adatok nincsenek beállítva.');
    const { accountId, apiToken, baseUrl } = this.credentials;
    const url = `${baseUrl}/accounts/${encodeURIComponent(accountId!)}/ai/run/${model}`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new AiError((e as Error).name === 'TimeoutError' ? 'A Cloudflare AI nem válaszolt időben.' : 'A Cloudflare AI nem érhető el.');
    }
    let json: any = null;
    try { json = await response.json(); } catch { /* handled below */ }
    if (!response.ok || !json?.success) {
      const detail = String(json?.errors?.[0]?.message ?? '').slice(0, 200);
      const hint =
        response.status === 401 || response.status === 403 ? 'Hibás vagy jogosultság nélküli API-token.'
        : response.status === 429 ? 'Elérted a Cloudflare AI korlátot.'
        : response.status === 410 ? 'A kiválasztott modellt kivezették; válassz másikat.'
        : `HTTP ${response.status}`;
      throw new AiError(detail ? `${hint} (${detail})` : hint);
    }
    // Classic models return `response`; newer ones use the OpenAI chat shape.
    const answer = json.result?.response ?? json.result?.choices?.[0]?.message?.content;
    if (answer === undefined || answer === null || answer === '') throw new AiError('A modell üres választ adott.');
    return answer;
  }
}
