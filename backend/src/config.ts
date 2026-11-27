export interface Config {
  host: string;
  port: number;
  accessKey: string;
  sessionSecret: string;
  allowedOrigins: string[];
  databaseUrl: string | null;
  cloudflare: { accountId: string | null; apiToken: string | null; baseUrl: string };
  trustProxy: boolean;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const secret = (name: string, min: number): string => {
    const v = env[name] ?? '';
    if (v.length < min) throw new ConfigError(`${name} must be at least ${min} characters. Run "npm run setup".`);
    return v;
  };
  const port = Number(env['PORT'] ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ConfigError('PORT is invalid');
  const host = env['HOST'] ?? '127.0.0.1';
  const publicOrigin = env['PUBLIC_ORIGIN']?.replace(/\/+$/, '');
  const extra = (env['ALLOWED_ORIGINS'] ?? '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  return {
    host,
    port,
    accessKey: secret('NEXUS_ACCESS_KEY', 24),
    sessionSecret: secret('NEXUS_SESSION_SECRET', 32),
    allowedOrigins: [
      `http://localhost:${port}`, `http://127.0.0.1:${port}`, 'https://www.chess.com',
      ...(publicOrigin ? [publicOrigin] : []), ...extra,
    ],
    databaseUrl: env['DATABASE_URL'] || null,
    cloudflare: {
      accountId: env['CLOUDFLARE_ACCOUNT_ID'] || null,
      apiToken: env['CLOUDFLARE_API_TOKEN'] || null,
      baseUrl: (env['CLOUDFLARE_API_BASE'] || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, ''),
    },
    trustProxy: env['TRUST_PROXY'] === '1',
  };
}
