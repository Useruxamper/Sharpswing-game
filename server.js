// SharpSwing - serwer (statyczne pliki + WebSocket: pokoje, mecze, walka)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import * as S from './public/shared.js';

const PORT = Number(process.env.PORT) || 3000;
const DIR = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(DIR, 'public');

const LOBBY_MS = 120000;       // czas oczekiwania w poczekalni (2 min)
const COUNTDOWN_MS = 3500;     // odliczanie przed startem meczu
const MATCH_MS = S.MATCH_MS;   // długość meczu (8 minut)
const RESULTS_MS = 9000;       // ekran wyników
const SNAP_MS = 50;            // 20 Hz
const MED_RESPAWN_MS = 20000;
const FORCE_CELLS = Number(process.env.SS_CELLS) || 0; // tylko do testów

// ---------------------------------------------------------------- HTTP
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent((req.url || '/').split('?')[0]); } catch { res.writeHead(400); return res.end(); }
  if (url === '/health') { res.writeHead(200); return res.end('ok'); }
  if (url === '/') url = '/index.html';
  const fp = path.normalize(path.join(PUB, url));
  if (!fp.startsWith(PUB + path.sep) && fp !== PUB) { res.writeHead(403); return res.end(); }
  fs.readFile(fp, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('404'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

// ---------------------------------------------------------------- statystyki (trwałe)
const DATA_DIR = path.join(DIR, 'data');
const STATS_FILE = path.join(DATA_DIR, 'stats.json');
let stats = {};
try { stats = JSON.parse(fs.readFileSync(STATS_FILE, 'utf8')); } catch { /* pierwszy start */ }
let saveTimer = null;
function saveStats() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(STATS_FILE, JSON.stringify(stats)); }
    catch (e) { console.error('Nie udało się zapisać statystyk:', e.message); }
  }, 2000);
}
function statOf(uid, name) {
  let s = stats[uid];
  if (!s) s = stats[uid] = { name, wins: 0, frags: 0, deaths: 0, matches: 0 };
  s.name = name;
  return s;
}
function topList() {
  return Object.values(stats)
    .sort((a, b) => b.wins - a.wins || b.frags - a.frags)
    .slice(0, 10)
    .map(s => ({ n: s.name, w: s.wins, f: s.frags }));
}

// ---------------------------------------------------------------- stan
let nextCid = 1, nextRid = 1;
const clients = new Set();
const rooms = new Map();
let roomsDirty = false;

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const r2 = (v) => Math.round(v * 100) / 100;
function cleanName(n) {
  const s = String(n ?? '').replace(/[^\p{L}\p{N} _\-.]/gu, '').trim().slice(0, 16);
  return s || 'Gracz';
}
function send(c, m) { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(m)); }
function bcast(r, m) {
  const s = JSON.stringify(m);
  for (const p of r.players.values()) if (p.ws.readyState === 1) p.ws.send(s);
}
const livePlayers = (r) => [...r.players.values()].filter(p => !p.left);

function roomInfo(r) {
  return { id: r.id, name: r.name, n: livePlayers(r).length, max: r.max, sz: r.size, lock: !!r.pw, st: r.state === 'lobby' ? 'lobby' : 'play' };
}
function sendRooms(c) { send(c, { t: 'rooms', rooms: [...rooms.values()].map(roomInfo) }); }
function broadcastRooms() {
  const list = [...rooms.values()].map(roomInfo);
  const s = JSON.stringify({ t: 'rooms', rooms: list });
  for (const c of clients) if (c.browsing && !c.room && c.ws.readyState === 1) c.ws.send(s);
}
function roomPayload(r) {
  return {
    t: 'room', id: r.id, name: r.name, host: r.host, max: r.max, sz: r.size, lock: !!r.pw,
    ms: Math.max(0, r.deadline - Date.now()),
    players: livePlayers(r).map(p => ({ id: p.id, name: p.name, skin: p.skin, ready: p.ready, host: p.id === r.host })),
  };
}
function sendRoom(r) { bcast(r, roomPayload(r)); roomsDirty = true; }

// ---------------------------------------------------------------- pokoje
function createRoom(c, pw, max, size) {
  const r = {
    id: nextRid++, name: `Pokój ${c.name}`, host: c.id, pw, max, size,
    players: new Map(), state: 'lobby', deadline: Date.now() + LOBBY_MS,
    maze: null, meds: new Map(), medId: 1, medRespawn: [],
    liveAt: 0, endsAt: 0, endAt: 0, resultsUntil: 0, nextSnap: 0,
  };
  rooms.set(r.id, r);
  joinRoomObj(c, r);
  return r;
}

function joinRoomObj(c, r) {
  c.room = r; c.browsing = false; c.ready = false;
  c.left = false; c.alive = false; c.hp = S.MAX_HP; c.frags = 0; c.deaths = 0; c.meds = 0;
  r.players.set(c.id, c);
  sendRoom(r);
}

function leaveRoom(c) {
  const r = c.room;
  if (!r) return;
  c.room = null; c.ready = false;
  if (r.state === 'lobby' || r.state === 'results') {
    r.players.delete(c.id);
  } else {
    // w trakcie meczu: gracz zostaje na tablicy jako martwy
    if (c.alive) { c.alive = false; c.hp = 0; c.deaths++; bcast(r, { t: 'kill', k: 0, v: c.id, kn: '', vn: c.name, left: 1, kf: 0 }); }
    c.left = true;
  }
  const live = livePlayers(r);
  if (!live.length) { rooms.delete(r.id); roomsDirty = true; return; }
  if (r.host === c.id) r.host = live[0].id;
  if (r.state === 'lobby') { sendRoom(r); maybeAutoStart(r); }
  else { checkAlive(r); roomsDirty = true; }
}

function maybeAutoStart(r) {
  if (r.state !== 'lobby') return;
  const live = livePlayers(r);
  if (live.length >= 2 && live.every(p => p.ready)) startMatch(r);
}

// ---------------------------------------------------------------- mecz
function startMatch(r) {
  const list = livePlayers(r);
  const n = list.length;
  const cells = FORCE_CELLS || S.cellsFor(r.size, n);
  const seed = (Math.random() * 2147483647) | 0;
  r.maze = S.generateMaze(seed, cells);
  const rng = S.mulberry32(seed ^ 0x9e3779b9);
  const sp = S.pickSpawns(r.maze, n, rng);
  const now = Date.now();
  list.forEach((p, i) => {
    p.x = sp[i].x; p.z = sp[i].z; p.y = 0;
    p.yaw = rng() * Math.PI * 2; p.pitch = 0;
    p.hp = S.MAX_HP; p.alive = true; p.meds = 0; p.frags = 0; p.deaths = 0;
    p.nextAtk = 0; p.healUntil = 0; p.samples = []; p.lastStateT = now; p.ready = false;
  });
  r.meds.clear(); r.medRespawn = []; r.medId = 1;
  // liczba apteczek zależy od liczby graczy, ale nie większa niż ~1 na 10 komórek mapy (mała mapa = mniej apteczek)
  const medCount = Math.max(4, Math.min(40, Math.round(n * 1.2) + 6, Math.round(r.maze.cellList.length / 10)));
  r.medGap = r.size === 'S' ? 4.5 : r.size === 'M' ? 6 : 8;
  for (let i = 0; i < medCount; i++) spawnMed(r, rng, false);
  r.state = 'countdown';
  r.liveAt = now + COUNTDOWN_MS;
  r.endsAt = r.liveAt + MATCH_MS;
  r.rng = rng;
  bcast(r, {
    t: 'matchStart', seed, cells, cd: COUNTDOWN_MS, dur: MATCH_MS,
    players: list.map(p => ({ id: p.id, name: p.name, skin: p.skin, x: p.x, z: p.z, yaw: r2(p.yaw), wins: statOf(p.uid, p.name).wins })),
    meds: [...r.meds.values()],
  });
  roomsDirty = true;
}

function spawnMed(r, rng, announce) {
  for (let tries = 0; tries < 30; tries++) {
    const c = S.randomCell(r.maze, rng);
    let ok = true;
    for (const m of r.meds.values()) if (Math.hypot(m.x - c.x, m.z - c.z) < (r.medGap || 8)) { ok = false; break; }
    if (ok || tries === 29) {
      const m = { id: r.medId++, x: c.x, z: c.z };
      r.meds.set(m.id, m);
      if (announce) bcast(r, { t: 'medNew', m });
      return;
    }
  }
}

function speedOf(p) {
  const s = p.samples;
  if (s.length < 2) return 0;
  let len = 0;
  for (let i = 1; i < s.length; i++) len += Math.hypot(s[i].x - s[i - 1].x, s[i].z - s[i - 1].z);
  const span = (s[s.length - 1].t - s[0].t) / 1000;
  return span > 0.1 ? len / span : 0;
}

function doAttack(r, p) {
  const mom = speedOf(p) >= S.MOMENTUM_SPEED;
  const targets = [...r.players.values()].filter(q => q !== p && q.alive);
  let best = null;
  const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
  const ox = p.x, oy = p.y + S.EYE, oz = p.z;
  for (const off of [0, -0.12, 0.12]) {
    const yaw = p.yaw + off;
    const dx = -Math.sin(yaw) * cp, dy = sp, dz = -Math.cos(yaw) * cp;
    for (let d = 0.25; d <= S.KNIFE_RANGE; d += 0.1) {
      if (best && d >= best.d) break;
      const x = ox + dx * d, y = oy + dy * d, z = oz + dz * d;
      if (S.tileSolidAt(r.maze, x, z)) break;
      let hit = null;
      for (const q of targets) {
        const rx = x - q.x, rz = z - q.z, h2 = rx * rx + rz * rz;
        if (h2 > 0.2) continue;
        const ry = y - q.y, hy = ry - 1.65;
        if (h2 + hy * hy < 0.33 * 0.33) hit = { q, region: 'head' };
        else if (ry >= 0.85 && ry <= 1.5 && h2 < 0.42 * 0.42) hit = { q, region: 'torso' };
        else if (ry >= 0 && ry < 0.85 && h2 < 0.36 * 0.36) hit = { q, region: 'other' };
        if (hit) break;
      }
      if (hit) { best = { d, ...hit }; break; }
    }
  }
  if (!best) return;
  const q = best.q;
  const dmg = S.DAMAGE[mom ? 'momentum' : 'normal'][best.region];
  q.hp = Math.max(0, q.hp - dmg);
  bcast(r, { t: 'hit', a: p.id, v: q.id, d: dmg, r: best.region === 'head' ? 0 : best.region === 'torso' ? 1 : 2, m: mom ? 1 : 0, hp: q.hp });
  if (q.hp <= 0) {
    q.alive = false; q.deaths++; q.healUntil = 0; p.frags++;
    bcast(r, { t: 'kill', k: p.id, v: q.id, kn: p.name, vn: q.name, kf: p.frags });
    checkAlive(r);
  }
}

function checkAlive(r) {
  if (r.state !== 'playing' && r.state !== 'countdown') return;
  const alive = [...r.players.values()].filter(p => p.alive).length;
  if (alive <= 1) { r.state = 'ending'; r.endAt = Date.now() + 2200; }
}

function finalize(r, reason) {
  const list = [...r.players.values()];
  const alive = list.filter(p => p.alive);
  let winner = null;
  if (reason === 'time') winner = alive.sort((a, b) => b.hp - a.hp || b.frags - a.frags)[0] || null;
  else winner = alive[0] || null;
  for (const p of list) {
    const s = statOf(p.uid, p.name);
    s.matches++; s.frags += p.frags; s.deaths += p.deaths;
    if (p === winner) s.wins++;
  }
  const board = list.map(p => ({ id: p.id, name: p.name, frags: p.frags, deaths: p.deaths, wins: statOf(p.uid, p.name).wins, alive: p.alive }))
    .sort((a, b) => b.frags - a.frags);
  r.state = 'results';
  r.resultsUntil = Date.now() + RESULTS_MS;
  bcast(r, { t: 'end', winner: winner ? { id: winner.id, name: winner.name } : null, board, reason });
  saveStats();
  const top = JSON.stringify({ t: 'top', top: topList() });
  for (const c of clients) if (c.ws.readyState === 1) c.ws.send(top);
}

function toLobby(r) {
  for (const p of [...r.players.values()]) if (p.left) r.players.delete(p.id);
  const live = livePlayers(r);
  if (!live.length) { rooms.delete(r.id); roomsDirty = true; return; }
  if (!r.players.has(r.host)) r.host = live[0].id;
  for (const p of live) { p.ready = false; p.alive = false; p.hp = S.MAX_HP; }
  r.state = 'lobby';
  r.maze = null;
  r.deadline = Date.now() + LOBBY_MS;
  bcast(r, { t: 'toLobby' });
  sendRoom(r);
}

function matchTick(r, now) {
  // leczenie
  for (const p of r.players.values()) {
    if (p.alive && p.healUntil && now >= p.healUntil) {
      p.healUntil = 0;
      if (p.meds > 0) {
        p.meds--; p.hp = Math.min(S.MAX_HP, p.hp + S.MED_HEAL);
        bcast(r, { t: 'healed', id: p.id, hp: p.hp });
      }
    }
  }
  // apteczki: podnoszenie i odrodzenie
  for (const p of r.players.values()) {
    if (!p.alive || p.meds >= S.MED_MAX || p.y > 1.6) continue;
    for (const m of r.meds.values()) {
      if (Math.hypot(m.x - p.x, m.z - p.z) < 1.4) {
        r.meds.delete(m.id); p.meds++;
        r.medRespawn.push(now + MED_RESPAWN_MS);
        bcast(r, { t: 'medPick', id: m.id, by: p.id });
        break;
      }
    }
  }
  if (r.medRespawn.length && r.medRespawn[0] <= now) {
    r.medRespawn.shift();
    spawnMed(r, r.rng, true);
  }
  // snapshot
  if (now >= r.nextSnap) {
    r.nextSnap = now + SNAP_MS;
    const arr = [];
    for (const p of r.players.values()) {
      if (!p.alive) continue;
      arr.push([p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.pitch), p.hp, p.meds, p.healUntil ? 1 : 0]);
    }
    bcast(r, { t: 's', p: arr });
  }
  if (r.state === 'ending') { if (now >= r.endAt) finalize(r, 'last'); }
  else if (now >= r.endsAt) finalize(r, 'time');
}

setInterval(() => {
  const now = Date.now();
  for (const r of [...rooms.values()]) {
    switch (r.state) {
      case 'lobby':
        if (now >= r.deadline) {
          if (livePlayers(r).length >= 2) startMatch(r);
          else { r.deadline = now + LOBBY_MS; sendRoom(r); }
        }
        break;
      case 'countdown':
        if (now >= r.liveAt) {
          r.state = 'playing';
          for (const p of r.players.values()) p.lastStateT = now;
          bcast(r, { t: 'go' });
          checkAlive(r);
        }
        break;
      case 'playing':
      case 'ending':
        matchTick(r, now);
        break;
      case 'results':
        if (now >= r.resultsUntil) toLobby(r);
        break;
      default: break;
    }
  }
}, 25);

setInterval(() => {
  if (roomsDirty) { roomsDirty = false; broadcastRooms(); }
}, 400);

// ---------------------------------------------------------------- WebSocket
const wss = new WebSocketServer({ server, maxPayload: 2048 });

wss.on('connection', (ws) => {
  const c = {
    ws, id: nextCid++, uid: '', name: 'Gracz', skin: 0, room: null, browsing: false, ready: false,
    tokens: 200, tokenT: Date.now(), alive: false, left: false, hp: S.MAX_HP, frags: 0, deaths: 0, meds: 0,
    x: 0, y: 0, z: 0, yaw: 0, pitch: 0, nextAtk: 0, healUntil: 0, samples: [], lastStateT: 0, hello: false,
  };
  clients.add(c);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    const now = Date.now();
    c.tokens = Math.min(200, c.tokens + ((now - c.tokenT) / 1000) * 150);
    c.tokenT = now;
    if (c.tokens < 1) return;
    c.tokens--;
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    try { onMessage(c, m, now); } catch (e) { console.error('Błąd obsługi wiadomości:', e); }
  });

  ws.on('close', () => { leaveRoom(c); clients.delete(c); });
  ws.on('error', () => {});
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch { /* ignoruj */ }
  }
}, 30000);

// Waliduje i zapisuje pozycję/kąty gracza zgłoszone przez klienta.
function applyState(c, r, m, now, correct) {
  c.yaw = num(m.yaw, c.yaw);
  c.pitch = Math.max(-1.6, Math.min(1.6, num(m.pitch, c.pitch)));
  const x = num(m.x, NaN), y = num(m.y, NaN), z = num(m.z, NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
  const dt = Math.min(1, Math.max(0, (now - c.lastStateT) / 1000));
  const dist = Math.hypot(x - c.x, z - c.z);
  if (dist > 45 * dt + 1.5 || S.collides(r.maze, x, z, 0.3)) {
    if (correct) { send(c, { t: 'fix', x: c.x, y: c.y, z: c.z }); c.lastStateT = now; }
    return;
  }
  c.x = x; c.z = z; c.y = Math.max(0, Math.min(8, y));
  c.lastStateT = now;
  const last = c.samples[c.samples.length - 1];
  if (!last || now - last.t >= 15) c.samples.push({ t: now, x, z });
  while (c.samples.length && now - c.samples[0].t > 400) c.samples.shift();
}

function onMessage(c, m, now) {
  if (m.t === 'hello') {
    c.uid = String(m.uid || '').slice(0, 64) || ('anon' + c.id);
    c.name = cleanName(m.name);
    c.skin = Math.max(0, Math.min(31, Math.floor(num(m.skin))));
    const first = !c.hello;
    c.hello = true;
    if (first) send(c, { t: 'welcome', id: c.id, top: topList() });
    if (c.room && c.room.state === 'lobby') sendRoom(c.room);
    return;
  }
  if (!c.hello) return;

  switch (m.t) {
    case 'browse':
      c.browsing = !!m.on;
      if (c.browsing && !c.room) sendRooms(c);
      break;

    case 'createRoom': {
      if (c.room) return;
      const size = Object.prototype.hasOwnProperty.call(S.MAP_SIZES, m.size) ? m.size : 'L';
      // mała mapa nie pomieści 30 graczy bez ciągłego wpadania na siebie, więc limit zależy od rozmiaru
      const max = Math.max(2, Math.min(S.MAP_SIZES[size].maxPlayers, Math.floor(num(m.max, 8))));
      const pw = String(m.pw || '').slice(0, 24);
      createRoom(c, pw, max, size);
      break;
    }

    case 'joinRoom': {
      if (c.room) return;
      const r = rooms.get(Math.floor(num(m.id)));
      if (!r) return send(c, { t: 'err', msg: 'Ten pokój już nie istnieje.' });
      if (r.state !== 'lobby') return send(c, { t: 'err', msg: 'Mecz w tym pokoju już trwa.' });
      if (livePlayers(r).length >= r.max) return send(c, { t: 'err', msg: 'Pokój jest pełny.' });
      if (r.pw && r.pw !== String(m.pw || '')) return send(c, { t: 'err', msg: 'Błędne hasło.' });
      joinRoomObj(c, r);
      break;
    }

    case 'leaveRoom':
      leaveRoom(c);
      send(c, { t: 'left' });
      break;

    case 'ready': {
      const r = c.room;
      if (!r || r.state !== 'lobby') return;
      c.ready = !!m.on;
      sendRoom(r);
      maybeAutoStart(r);
      break;
    }

    case 'startNow': {
      const r = c.room;
      if (!r || r.state !== 'lobby' || r.host !== c.id) return;
      if (livePlayers(r).length >= 2) startMatch(r);
      break;
    }

    case 's': { // stan gracza (pozycja i kąty)
      const r = c.room;
      if (!r || r.state !== 'playing' && r.state !== 'ending') return;
      if (!c.alive) return;
      applyState(c, r, m, now, true);
      break;
    }

    case 'atk': {
      const r = c.room;
      if (!r || r.state !== 'playing' || !c.alive) return;
      if (now < c.nextAtk || c.healUntil) return;
      // cios niesie aktualny stan widoku, żeby trafienie nie zależało od 50 ms starego pakietu
      if (m.x !== undefined) applyState(c, r, m, now, false);
      else { c.yaw = num(m.yaw, c.yaw); c.pitch = Math.max(-1.6, Math.min(1.6, num(m.pitch, c.pitch))); }
      c.nextAtk = now + S.KNIFE_COOLDOWN * 1000 - 70;
      bcast(r, { t: 'atk', id: c.id });
      doAttack(r, c);
      break;
    }

    case 'med': {
      const r = c.room;
      if (!r || r.state !== 'playing' || !c.alive) return;
      if (c.meds <= 0 || c.healUntil || c.hp >= S.MAX_HP) return;
      c.healUntil = now + S.MED_TIME * 1000;
      bcast(r, { t: 'healStart', id: c.id });
      break;
    }

    default: break;
  }
}

server.listen(PORT, () => {
  console.log(`SharpSwing działa na http://localhost:${PORT}`);
});
