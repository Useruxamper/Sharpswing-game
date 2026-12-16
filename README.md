# SharpSwing

Przeglądarkowy multiplayer (deathmatch na noże) w ośmiokątnym labiryncie. Serwer: Node.js + WebSocket, klient: Three.js.

## Uruchomienie
    npm install
    npm start            # http://localhost:3000   (zmień port: PORT=8080 npm start)

Wymagany Node.js 18+. Gracze łączą się przez przeglądarkę pod adresem serwera.

## Hosting
- Potrzebujesz hostingu z obsługą Node.js i WebSocketów (VPS, Railway, Render, Fly.io itp.). Zwykły hosting statyczny (GitHub Pages) nie wystarczy, bo gra wymaga serwera.
- Za HTTPS (nginx/Caddy/platforma) klient sam przełączy się na wss://.
- Ranking (wygrane/fragi) zapisuje się w `data/stats.json` – na platformach z efemerycznym dyskiem podłącz trwały wolumen.
- Three.js jest już skopiowany do `public/vendor` (po `npm install` można odświeżyć: `npm run vendor`).

## Sterowanie
WASD – ruch, SPACJA – skok (trzymana = bunnyhop, strafuj w powietrzu), LPM – cios, F – apteczka, TAB – tabela.

## Zasady
150 HP. Cios z rozpędu (>7.5 m/s): głowa 40 / tułów 25 / reszta 15. Bez rozpędu: 30 / 20 / 10.
Apteczka: +50 HP, leczenie trwa 1.2 s (maks. 3 w kieszeni), pojawiają się na nowo po 20 s.
Poczekalnia: start gdy wszyscy „Gotowi” (min. 2) albo po 2 minutach. Limit pokoju: 2–30 graczy, opcjonalne hasło.
Rozmiar labiryntu rośnie z liczbą graczy (21/25/29 komórek).

## Hosting: klient na GitHub Pages + serwer osobno
GitHub Pages hostuje tylko pliki statyczne, więc:
1. Wrzuć serwer (`server.js`, `package.json`, folder `public/` – serwer importuje z niego `shared.js`) na hosting Node.js z HTTPS (Render, Railway, Fly.io). Komenda startowa: `npm start`.
2. W `public/config.js` ustaw `SERVER_URL = 'wss://twoj-serwer.onrender.com'`.
3. Zawartość folderu `public/` wrzuć do repozytorium `sharpswing.github.io` (index.html w głównym katalogu) i włącz Pages.
