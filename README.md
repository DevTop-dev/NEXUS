# NEXUS CHESS AI

Saját gépen futtatható sakkelemző rendszer: **Stockfish** számol, a **Cloudflare Workers AI** magyaráz, egy fekete-fehér webes vezérlőpult kezeli, egy **Tampermonkey userscript** pedig a Chess.com **elemzőtáblájáról** küldi be az állásokat.

> **Fair play.** A rendszer élő játszmához nem használható. A userscript nem lép, nem kattint, a táblára nem rajzol, és folyamatban lévő játszma észlelésekor az egész rendszert zárolja. Lásd [documentation/SECURITY.md](documentation/SECURITY.md).

## Gyors indítás

Szükséges: Node.js 22 vagy újabb.

```bash
git clone https://github.com/DevTop-dev/NEXUS.git && cd NEXUS
npm install            # a Stockfish csomag nagy (kb. 200 MB kicsomagolva)
npm run setup          # .env létrehozása véletlen kulcsokkal, kiírja a belépési kulcsot
npm run check:engine   # ellenőrzi, hogy a Stockfish tényleg megoldja egy mattfeladványt
npm run build
npm start              # http://127.0.0.1:8787
```

Cloudflare AI: írd a `.env` fájlba a `CLOUDFLARE_ACCOUNT_ID` és `CLOUDFLARE_API_TOKEN` (Workers AI jogosultság) értékét, majd `npm run check:ai`. Nélküle is működik minden, csak a magyarázatok **szabályalapúak**, és a felület ezt ki is írja.

Userscript: a webalkalmazás **Connection** oldalán telepíthető és párosítható. Részletek: [documentation/SETUP.md](documentation/SETUP.md).

## Webfelület Vercelen

Cím: **https://nexus-weld-ten-90.vercel.app** (a `main` ágra küldött változásokat a Vercel automatikusan telepíti).

A `vercel.json` a **kezelőfelületet** teszi közzé statikus oldalként. A szerver, a Stockfish, az adatok és a Cloudflare-kulcs a saját gépeden (vagy szervereden) maradnak; Vercelre semmilyen titok nem kerül.

1. A saját gépeden futtasd a fenti lépéseket (`npm start`).
2. Az `npm run setup` által készített `.env` ezt a címet már engedélyezi. Régebbi `.env` esetén (vagy saját telepítésnél a saját címeddel) írd be, majd indítsd újra a szervert: `ALLOWED_ORIGINS=https://nexus-weld-ten-90.vercel.app`
3. Nyisd meg az oldalt, add meg a szerver címét (`http://127.0.0.1:8787`) és a hozzáférési kulcsot.
4. Ha a böngésző a helyi hálózati hozzáférésről kérdez, engedélyezd.

A `http://127.0.0.1` mindig azt a gépet jelenti, amelyiken a böngésző fut. Telefonról vagy más gépről csak HTTPS-en elérhető szerverrel működik ([documentation/SETUP.md](documentation/SETUP.md), Távoli szerver). Safariban a helyi `http` kapcsolat nem biztos, hogy működik; ott használd a `http://127.0.0.1:8787` címet közvetlenül.

## Mit tud

| Rész | Funkciók |
|---|---|
| Webalkalmazás | Dashboard, Chess Analysis (kattintható tábla, FEN/PGN, értéksáv, MultiPV, magyarázat), Game History (teljes játszmaelemzés, grafikon, hibák, PGN-export), Engine / AI / Connection Settings, System Status |
| Userscript | Mozgatható, átméretezhető, lekicsinyíthető panel Dashboard / Analysis / History / Settings fülekkel, állásfelismerés, FEN, lépéskövetés, WebSocket + HTTP tartalék |
| Backend | REST + WebSocket, hitelesítés, adatvalidálás, kéréskorlátok, elavult kérések leállítása, gyorsítótár, motorfolyamat-kezelés összeomlás utáni újraindítással |
| Lépésminősítés | Brilliant, Best, Excellent, Good, Inaccuracy, Mistake, Blunder, kizárólag motoradatokból |

## Mappák

```
frontend/       React webalkalmazás
backend/        Node.js szerver, AI-réteg
tampermonkey/   userscript
chess-engine/   UCI-kezelés, motorpool, Stockfish keresése
shared/         sakkszabályok, jelölések, értékelés, protokoll, típusok
database/       PostgreSQL séma, tárolók
tests/          unit, integrációs és böngészős tesztek
documentation/  architektúra, telepítés, protokoll, biztonság, tesztelés
configuration/  build, beállító és ellenőrző szkriptek, docker-compose
```

## Ismert korlátok (olvasd el)

- **Valódi Stockfish-sel még nem futott.** A fejlesztői környezetben nem volt hálózati hozzáférés, ezért a motorkapcsolatot egy egyértelműen megjelölt **teszt-motor** (`NEXUS TEST ENGINE (not Stockfish)`) ellenőrizte. Az első lépésed legyen az `npm run check:engine`.
- **Valódi Cloudflare AI hívás nem történt.** A kliens a dokumentált REST API szerint készült, helyi utánzattal tesztelve. Ellenőrzés: `npm run check:ai`.
- **A Chess.com-integráció helyi mintaoldalon tesztelt**, nem az élő oldalon. A táblaolvasás egyetlen fájlban van (`tampermonkey/src/adapter.ts`); ha a Chess.com mást használ vagy módosít, ott kell javítani.
- **A `pg` meghajtóval nem futott.** Az SQL valódi PostgreSQL 16-on tesztelt (a `psql` kliensen keresztül).
- **A fair-play zár nem csalásellenes garancia.** Más eszközön, kikapcsolt userscripttel vagy nem párosított scripttel folyó játszmáról a szerver nem tud.
- Egyfelhasználós, saját üzemeltetésű rendszer; nincs felhasználókezelés.

## Technológiai döntések (eltérések a specifikációtól)

| Javasolt | Használt | Indok |
|---|---|---|
| Fastify / Express | Node beépített `http` + `ws` | Kevés végpont, nincs szükség keretrendszerre; a csomag a fejlesztéskor nem volt elérhető |
| Vite | esbuild + Tailwind fordító | A Vite nem volt elérhető; a build egyetlen rövid szkript, fejlesztői HMR nincs |
| Vitest | `node:test` | A Vitest nem volt elérhető; a beépített futtató elegendő |
| Framer Motion | CSS-átmenetek | Nem volt elérhető, és az animációk egyszerűek; `prefers-reduced-motion` tiszteletben tartva |
| Redis | nincs | Egy szerverpéldánynál a memóriabeli gyorsítótár és sor elég |
| Kész sakk-könyvtár | saját, függőségmentes | Ugyanaz a kód fut szerveren, webappban és userscriptben; perft-tesztekkel ellenőrzött |
| Stockfish WASM a böngészőben | Stockfish WASM a szerveren | A böngésző és a Chess.com oldal nem terhelődik, egy helyen szabályozható a CPU és a memória |

## Licenc

GPL-3.0-or-later (a Stockfish is GPL-3.0). A DM Sans betűtípus licence: `frontend/public/fonts/OFL.txt`.
