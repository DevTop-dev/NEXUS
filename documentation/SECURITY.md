# Biztonság és fair play

## Fair play
- A userscript **nem** hajt végre lépést, nem küld egér- vagy billentyűeseményt, nem módosítja és nem rajzolja felül a táblát.
- Elemzés csak a `/analysis` útvonalakon. Az `/analysis/game/{live|daily}/…` oldalon csak akkor, ha az oldalon **látható a végeredmény**.
- `/play`, `/game`, `/live`, `/daily`, `/puzzles`, `/practice`, `/variants` oldal: ha nem bizonyítottan befejezett, **zár**. Kétes esetben a rendszer zár.
- A zár minden lapra érvényes (Tampermonkey-tár), és a szerveren is: fut-e keresés, azonnal leáll; elemzés, játszmaelemzés, magyarázat és előzmény a webalkalmazásban is tiltott.
- A zárat 5 másodpercenként frissíti a lap; ha a jelzés elmarad, 150 másodperc után lejár.

**Amit nem tud:** nem érzékeli a másik eszközön, másik böngészőben, kikapcsolt vagy nem párosított scripttel folyó játszmát, illetve a fel nem ismert útvonalon futót. Ha a böngésző a háttérlapot teljesen leállítja, a szerveroldali zár lejárhat. A szabályok betartása a felhasználó felelőssége. A Chess.com szabályzata a harmadik féltől származó szkripteket korlátozhatja; használat előtt ellenőrizd.

## Hitelesítés és titkok
- A userscript forrásában nincs kulcs. A párosítási tokent a Tampermonkey tárolja (titkosítatlanul, a böngészőprofilban); a szerver csak a SHA-256 hash-ét őrzi, és bármikor visszavonható (az élő kapcsolat is megszakad).
- A Cloudflare token csak a szerveren van, a böngésző nem kapja meg.
- A munkamenet HMAC-aláírt, 12 órás; a hozzáférési kulcs cseréje mindet érvényteleníti. Alapból a lap bezárásáig él (`sessionStorage`), az „Emlékezzen” opcióval `localStorage`-ban.
- A kijelentkezés a böngészőben törli a tokent; a szerveren a lejáratig érvényes marad.

## Hálózat
- Alapból csak `127.0.0.1`. Nincs beépített TLS: távoli eléréshez HTTPS proxy kötelező.
- WebSocket és REST: engedélyezett eredetek listája, token, méret- és kéréskorlátok, szigorú sémák.
- A userscript titkosítatlan `http`-t csak a saját gépre enged.

## Külön hosztolt webfelület (Vercel)

- A statikus oldal nem tartalmaz titkot. A szerver címét a belépő képernyőn kell megadni; az oldal URL-jéből soha nem olvassa ki, így egy preparált link nem irányíthatja idegen szerverre a kulcsot.
- Titkosítatlan `http` csak a saját gépre (`127.0.0.1`, `localhost`) engedélyezett.
- A szerver csak az `ALLOWED_ORIGINS` listában szereplő oldalaktól fogad REST- és WebSocket-kéréseket.
- A munkamenet-token a böngészőben a szerver címével együtt tárolódik; a hozzáférési kulcs nem tárolódik.
- Aki a Vercel-projektet vagy a GitHub-repót módosítani tudja, a belépő oldalt is módosíthatja: mindkét fiókot védd kétlépcsős azonosítással.

## XSS és adatkezelés
- A webalkalmazás React-szöveget renderel, a userscript csak szövegcsomópontokat hoz létre (`innerHTML` nélkül). A panel Shadow DOM-ban van.
- CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`.
- Paraméterezett SQL.
- A Cloudflare-hez csak a FEN, a motor eredménye, a minősített lépés és az állásjellemzők mennek; játékosnév nem. A PGN fejlécei (nevek) a saját adatbázisodban tárolódnak.

## A „powered by DevTop” lábléc
A webalkalmazás alján lévő sáv külső hivatkozást tartalmaz. A rejtett **Post** gomb kód megadása után a Google Firebase moduljait tölti be, és a webhely nevét és címét elküldi a DevTop projektbe; emiatt a CSP a szükséges Google-címeket engedi. Gombnyomás nélkül semmi nem töltődik le. Ha nem kell, töröld a sávot az `index.html`-ből, a `devtop.js` fájlt, és szűkítsd a CSP-t a `backend/src/http.ts`-ben.
