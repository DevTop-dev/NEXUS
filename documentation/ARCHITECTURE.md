# Architektúra

```
 Chess.com /analysis                        Böngésző
 ┌──────────────────────┐          ┌──────────────────────┐
 │ Tampermonkey script  │          │ Webalkalmazás (React)│
 │ adapter → tracker    │          │ 7 oldal              │
 │ fair-play őr, panel  │          └──────────┬───────────┘
 └──────────┬───────────┘                     │
            │  WebSocket (tartalék: HTTP)     │ WebSocket + REST
            ▼                                 ▼
 ┌──────────────────────────────────────────────────────────┐
 │ Backend (Node.js + TypeScript)                           │
 │  http.ts / ws.ts   hitelesítés, validálás, korlátok      │
 │  platform.ts       közös logika, fair-play zár           │
 │  analysis-service  gyorsítótár, összevonás, minősítés    │
 │  game-service      teljes PGN elemzése                   │
 │  ai/               Cloudflare kliens, ellenőrzés, tartalék│
 └───────┬─────────────────────┬──────────────────┬─────────┘
         ▼                     ▼                  ▼
   EnginePool (UCI)     Cloudflare Workers AI   PostgreSQL
   Stockfish folyamat(ok)     (HTTPS)           vagy memória
```

## Egy elemzés útja

1. A userscript `MutationObserver`-rel figyeli a táblát, 180 ms nyugalom után olvassa ki a figurákat.
2. A `PositionTracker` szabályos lépések alapján teljes FEN-t épít. A megbízhatóság látható: *pontos*, *következtetett*, *feltételezett*, *kézi*. Az olvashatatlan vagy szabálytalan állást eldobja.
3. A szerver validál, jogosultságot és fair-play zárat ellenőriz.
4. Az `AnalysisService` gyorsítótárat néz; azonos, éppen futó keresést összevon; új keresésnél a motorpool sorába teszi.
5. A részeredmények 120 ms-onként mennek vissza. Új állás ugyanazon a kapcsolaton leállítja a régi keresést; a kliens csak a legutolsó kéréshez tartozó választ jeleníti meg.
6. Ha ismert az előző lépés, az előző állás két legjobb változatából minősíti.
7. A magyarázat külön kérés: a Stockfish eredménye és a kiszámolt állásjellemzők mennek a modellnek.

## Motor és AI szétválasztása

- Az értékelés, a változatok és a minősítés **csak a motorból** származik.
- Az AI JSON-sémát kap, a válaszát a szerver validálja, és kiveszi azokat a mondatokat, amelyek az elemzésben nem ellenőrizhető figuralépést, ütést vagy sáncot említenek. Ez nem garantálja, hogy a szöveg többi állítása igaz.
- Hiba, időtúllépés vagy hiányzó beállítás esetén szabályalapú összefoglaló jelenik meg, megjelölve.

## Lépésminősítés

Az alap a nyerési esély változása (logisztikus modell centipawnból), a lépő fél szemszögéből:

| Minősítés | Feltétel |
|---|---|
| Best | a motor első lépése, matt, egyetlen szabályos lépés, vagy < 0,5 pont veszteség |
| Excellent | < 2 pont |
| Good | < 5 pont |
| Inaccuracy | < 10 pont |
| Mistake | < 20 pont |
| Blunder | 20 pont vagy több |
| Brilliant | közel legjobb lépés, legalább 2 gyalogegység áldozat, a nyerési esély ≥ 45 %, és a második legjobb változat < 90 % |

A küszöbök saját heurisztikák (`shared/analysis/evaluation.ts`), **nem** egyeznek meg a Chess.com minősítéseivel.

## Teljesítmény és erőforrások

- A motor külön folyamat, a szerver nem blokkolódik.
- A szálak és folyamatok száma a CPU-limiten belül marad (magszám × limit). Ez a motorszálak számát korlátozza, nem operációsrendszer-szintű CPU-kvóta.
- Korlátos gyorsítótárak, motorsor (200) és üzenetméret (128 KB); lassú kliensnél a részeredmények eldobhatók.
- Az interaktív kérések megelőzik a játszmaelemzést.
