# Protokoll (verzió: 1)

Minden bejövő adatot a `shared/protocol.ts` zod-sémái ellenőriznek; ismeretlen mező hiba.

## Hitelesítés
| Token | Honnan | Jogosultság |
|---|---|---|
| `nxs.…` | `POST /api/auth/login {accessKey}`, 12 óra | webalkalmazás (admin) |
| `nxd_…` | Connection oldal | userscript: elemzés, magyarázat, előzmény-olvasás, állapot, fair-play jelzés |

## WebSocket (`/ws`)
Az első üzenet 5 másodpercen belül: `{"type":"auth","token":"…","protocol":1}`. A token nem kerül az URL-be.

### Kliens → szerver
| type | mezők |
|---|---|
| `ping` | `t` |
| `analyze` | `requestId, fen, depth?, multipv?, previous?{fen,move}, context{source, page?}` |
| `cancel` | `requestId` |
| `explain` | `requestId, analysisId, language?` |
| `analyze_game` | `requestId, pgn, depth?, context` |
| `history` | `requestId, limit?` |
| `status` | `requestId` |
| `fairplay` | `holder, active` |

A userscript-token csak `context: {"source":"userscript","page":"analysis"}` mellett kérhet elemzést.

### Szerver → kliens
`auth_ok`, `fairplay_state`, `pong`, `analysis_info{requestId,seq,result}`, `analysis_result`, `cancelled`, `game_progress{done,total}`, `game_result`, `history`, `status`, `explanation`, `mirror` (userscript-elemzés a webalkalmazásnak), `error{code,message,requestId?}`.

Lezárási kódok: `4001` hitelesítés hiányzik, `4002` érvénytelen első üzenet, `4003` hibás / lejárt / visszavont token, `4008` kéréskorlát.

Az értékelés (`score`) mindig **Világos szemszögéből** értendő.

## REST (`Authorization: Bearer …`)
| Végpont | Admin |
|---|---|
| `GET /health` (token nélkül) | |
| `POST /api/auth/login` (token nélkül) | |
| `GET /api/status` | |
| `POST /api/analyze`, `/api/explain`, `/api/fairplay` | |
| `GET /api/history`, `/api/analyses[/:id]`, `/api/games[/:id]` | |
| `DELETE /api/analyses/:id`, `/api/games/:id` | ✔ |
| `GET`, `PUT /api/settings` | ✔ |
| `GET`, `POST {name}`, `DELETE /:id` – `/api/devices` | ✔ |
| `POST /api/engine/restart`, `/api/ai/test` | ✔ |

Hiba: `{"error":{"code":"…","message":"…"}}`. Zárolásnál `423 FAIRPLAY_LOCK`.

## Korlátok
Üzenet / kéréstörzs 128 KB · bejelentkezés 10/perc/IP · REST 600/perc/IP · elemzés 600/perc/kliens · magyarázat 20/perc/kliens · WebSocket 200 üzenet/10 s · 50 kapcsolat · 20 párosított eszköz.
