# Telepítés és üzemeltetés

## 1. Alap
```bash
npm install
npm run setup
npm run check:engine
npm run build
npm start
```
Nyisd meg: <http://127.0.0.1:8787>, a belépési kulcs a `.env` `NEXUS_ACCESS_KEY` sora.
A `.env` fájlt ne oszd meg és ne tedd verziókezelésbe.

## 2. Sakkmotor
Alapból a `stockfish` npm csomag egyszálú „lite” WebAssembly változata indul.

| Változó | Hatás |
|---|---|
| `STOCKFISH_FLAVOR` | `lite-single` (alap), `single`, `lite`, `full`, `asm` – ami a csomagban elérhető |
| `STOCKFISH_PATH` | natív Stockfish bináris útvonala (gyorsabb, többszálú) vagy egy `stockfish*.js` fájl |

Mélység, MultiPV, időkorlát, szálak, hash és CPU-limit: webalkalmazás → **Engine Settings**.

## 3. Cloudflare Workers AI
1. Cloudflare Dashboard → Workers AI → REST API: másold ki az **Account ID**-t, és hozz létre egy **API tokent** Workers AI jogosultsággal.
2. `.env`: `CLOUDFLARE_ACCOUNT_ID=…`, `CLOUDFLARE_API_TOKEN=…`
3. `npm run check:ai` (más modell: `npm run check:ai -- @cf/google/gemma-4-26b-a4b-it`)
4. Indítsd újra a szervert. Modell és nyelv: **AI Settings**.

Az alapmodell `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. A Cloudflare időnként kivezet modelleket; ekkor a felület hibát jelez, válassz másikat. A hívások a saját fiókod keretét és díjazását használják.

## 4. PostgreSQL (tartós előzmények)
```bash
NEXUS_DB_PASSWORD=valassz-erős-jelszót docker compose -f configuration/docker-compose.yml up -d
```
`.env`: `DATABASE_URL=postgresql://nexus:<jelszó>@127.0.0.1:5432/nexus`

A táblák induláskor jönnek létre. Ha az adatbázis be van állítva, de nem érhető el, a szerver **nem indul el** (nincs néma visszaállás memóriára). `DATABASE_URL` nélkül az előzmények és a párosított eszközök újraindításkor elvesznek.

## 5. Userscript
1. Telepítsd a Tampermonkey bővítményt. Újabb Chrome-ban a bővítmény részleteinél engedélyezni kell a felhasználói szkripteket („Allow User Scripts”) vagy a fejlesztői módot.
2. Webalkalmazás → **Connection** → „Nyisd meg a NEXUS userscriptet” → telepítés.
3. Ugyanitt **Token létrehozása** (csak egyszer látható).
4. Chess.com `/analysis` → panel **Settings** fül: szervercím és token → *Mentés és csatlakozás*.
5. A panel a Tampermonkey menüből is előhozható.

### „Online” vagy „Online (HTTP)”?
A Chrome alapból tiltja, hogy egy nyilvános oldal (chess.com) a saját gépedre WebSocketet nyisson. Ha a böngésző rákérdez a helyi hálózat / helyi eszközök elérésére és engedélyezed, a kapcsolat WebSocket („Online”). Ha nem, a script automatikusan a Tampermonkey HTTP-kérésein dolgozik („Online (HTTP)”): ugyanazt tudja, de nincs menet közbeni részeredmény.

## 6. Távoli szerver
A szerver csak `127.0.0.1`-en figyel. Interneten **kizárólag HTTPS reverse proxy mögött** futtasd (a `/ws` útvonalon WebSocket-átengedéssel), és állítsd be: `PUBLIC_ORIGIN=https://…`, `TRUST_PROXY=1` (csak ha a proxy a tiéd és beállítja az `X-Forwarded-For` fejlécet). A userscript távoli címet csak `https`-sel fogad el, és a Tampermonkey rákérdez az új domainre.

## Hibaelhárítás
| Jelenség | Teendő |
|---|---|
| „Sakkmotor: Nem elérhető” | `npm run check:engine`; szükség esetén `STOCKFISH_PATH` |
| AI „Hiba” | AI Settings → Teszt futtatása; token jogosultsága, modellnév, keret |
| „Hibás token” a panelen | hozz létre új párosítási tokent |
| „Nem találok sakktáblát” | a Chess.com felépítése eltér: `tampermonkey/src/adapter.ts` |
| Zárolva marad | zárj be minden játék/feladvány lapot; elveszett jelzés esetén legfeljebb kb. 2,5 perc |
| A szerver kulcsot kér induláskor | `npm run setup` |
