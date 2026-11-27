# Tesztelés

```bash
npm test               # unit + integrációs
npx playwright install chromium   # egyszer
npm run test:e2e       # build + böngészős tesztek
npm run typecheck
```

| Terület | Fájl |
|---|---|
| Sakkszabályok (perft), FEN, SAN, PGN | `tests/unit/chess.test.ts` |
| Minősítés, értékelés, állásjellemzők | `tests/unit/evaluation.test.ts` |
| UCI, pool, összeomlás, megszakítás | `tests/integration/engine.test.ts` |
| REST, WebSocket, hitelesítés, hibás adat, fair play | `tests/integration/server.test.ts` |
| Cloudflare kliens, szűrés, tartalék | `tests/integration/ai.test.ts` |
| Tároló (memória; PostgreSQL, ha `NEXUS_TEST_DATABASE_URL` és `psql` van) | `tests/integration/database.test.ts` |
| Webalkalmazás: oldalak, reszponzivitás, újracsatlakozás, XSS, memória | `tests/e2e/web.test.ts` |
| Külön hosztolt (Vercel-jellegű) webfelület: szervercím, CORS, CSP, WebSocket | `tests/e2e/hosted.test.ts` |
| Userscript: felismerés, panel, stílus-elszigetelés, fair play, WebSocket/HTTP, memória | `tests/e2e/userscript.test.ts` |

Képernyőképek: `NEXUS_SHOTS=/valamelyik/mappa npm run test:e2e`.

## Mit nem fednek le
- Valódi Stockfish: az automata tesztek **teszt-motort** használnak (`tests/helpers/fake-engine.ts`). Valódi motor: `npm run check:engine`.
- Valódi Cloudflare: helyi utánzat. Valódi: `npm run check:ai`.
- Élő Chess.com: helyi mintaoldal a chess.com URL alatt, utánzott Tampermonkey API-kkal. Kézi ellenőrzés ajánlott elemzőtáblán.
- `pg` meghajtó: a PostgreSQL-teszt `psql`-en keresztül fut.
- A memóriateszt rövid (150 állás), nem többórás.
- A típusellenőrzés fejlesztéskor TypeScript 6-tal, a React és `ws` típusok helyett ideiglenes helyettesítőkkel futott; a valódi `@types` csomagokkal az `npm run typecheck` még adhat jelzéseket.
