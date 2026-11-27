import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createHandler } from './http.ts';
import { Platform, type PlatformOptions } from './platform.ts';
import { type HubOptions, attachWebSocket } from './ws.ts';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export async function startApp(options: PlatformOptions & { hub?: HubOptions }) {
  const platform = await Platform.create(options);
  const server = createServer();
  server.headersTimeout = 15_000;
  server.requestTimeout = 120_000;
  const hub = attachWebSocket(server, platform, options.hub);
  const handle = createHandler(platform, ROOT, (id) => hub.disconnect(id));
  server.on('request', (req, res) => void handle(req, res));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.config.port, options.config.host, resolve);
  });
  const port = (server.address() as AddressInfo).port;
  // With an ephemeral port (tests) the local origins are only known after listening.
  if (options.config.port === 0) platform.config.allowedOrigins.push(`http://127.0.0.1:${port}`, `http://localhost:${port}`);
  return {
    platform,
    port,
    url: `http://127.0.0.1:${port}`,
    async stop() {
      hub.close();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      await platform.close();
    },
  };
}
