/** Creates .env with freshly generated secrets. Never overwrites an existing file. */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const target = fileURLToPath(new URL('../.env', import.meta.url));
const example = fileURLToPath(new URL('../.env.example', import.meta.url));

if (existsSync(target)) {
  console.log('A .env fájl már létezik, nem módosítottam.');
  process.exit(0);
}
const accessKey = randomBytes(24).toString('base64url');
const env = readFileSync(example, 'utf8')
  .replace(/^NEXUS_ACCESS_KEY=.*$/m, `NEXUS_ACCESS_KEY=${accessKey}`)
  .replace(/^NEXUS_SESSION_SECRET=.*$/m, `NEXUS_SESSION_SECRET=${randomBytes(48).toString('base64url')}`);
writeFileSync(target, env, { mode: 0o600 });
console.log(`.env létrehozva.\nBejelentkezési kulcs (NEXUS_ACCESS_KEY): ${accessKey}\nA Cloudflare AI-hoz töltsd ki a CLOUDFLARE_ACCOUNT_ID és CLOUDFLARE_API_TOKEN sort.`);
