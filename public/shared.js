// SharpSwing - kod współdzielony przez serwer i klienta:
// generator ośmiokątnego labiryntu, kolizje i fizyka ruchu (bunnyhop w stylu Source).

export const T = 3;              // rozmiar kafla (metry)
export const WALL_H = 3.6;       // wysokość ścian
export const PLAYER_R = 0.4;     // połowa szerokości gracza (kolizja kwadratowa)
export const EYE = 1.65;         // wysokość oczu
export const PLAYER_H = 1.85;

export const MAX_HP = 150;
export const MOMENTUM_SPEED = 10.5;  // powyżej tej prędkości cios jest "z rozpędu" (zwykły bieg to ~9.5)
export const KNIFE_RANGE = 2.8;
export const KNIFE_COOLDOWN = 0.55;  // s
export const MED_HEAL = 50;
export const MED_TIME = 1.2;         // s
export const MED_MAX = 3;
export const MATCH_MS = 8 * 60000;        // długość rundy

// Wielkość mapy wybierana przy tworzeniu pokoju.
// Duża = dotychczasowa (rośnie z liczbą graczy), średnia ma 2x mniejsze pole, mała 4x mniejsze (2x od średniej).
export const MAP_SIZES = {
  S: { name: 'Mała',    area: 0.25, maxPlayers: 10 },
  M: { name: 'Średnia', area: 0.5,  maxPlayers: 20 },
  L: { name: 'Duża',    area: 1,    maxPlayers: 30 },
};
function nearestOdd(x) {
  const k = Math.round(x);
  return k % 2 ? k : (x > k ? k + 1 : k - 1);
}
export function cellsFor(size, nPlayers) {
  const large = nPlayers <= 6 ? 21 : nPlayers <= 14 ? 25 : 29;
  const info = MAP_SIZES[size] || MAP_SIZES.L;
  return info.area === 1 ? large : Math.max(7, nearestOdd(large * Math.sqrt(info.area)));
}
export const RADAR_REVEAL_MS = 3 * 60000; // po tylu ms od startu minimapa podświetla graczy

export const DAMAGE = {
  momentum: { head: 40, torso: 25, other: 15 },
  normal:   { head: 30, torso: 20, other: 10 },
};

export const PHYS = {
  gravity: 30,      // ciężka grawitacja
  jump: 9.6,
  maxSpeed: 9.5,    // szybszy bieg
  accel: 5,         // wolne rozpędzanie na ziemi...
  airAccel: 40,
  lowAirAccel: 16,  // sterowanie w powietrzu poniżej ~90% prędkości biegu
  airCap: 0.75,     // limit "wishspeed" w powietrzu: air-strafe (A/D + obrót myszą) nabija prędkość
  friction: 1.1,    // ...i niskie tarcie = długi poślizg po puszczeniu klawiszy
  stopSpeed: 2.5,
  hardCap: 28,
};

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// cells musi być nieparzyste. Labirynt = siatka kafli N x N (N = 2*cells+1),
// kafle poza ośmiokątem są pełne (ściany), więc obrys całości to ośmiokąt foremny.
export function generateMaze(seed, cells) {
  const rng = mulberry32(seed);
  const N = cells * 2 + 1;
  const half = N / 2;
  const solid = new Uint8Array(N * N).fill(1);
  const inMask = (i, j) => {
    const x = Math.abs(i + 0.5 - half), z = Math.abs(j + 0.5 - half);
    return x + z <= Math.SQRT2 * half;
  };
  const inSet = (a, b) => a >= 0 && b >= 0 && a < cells && b < cells && inMask(2 * a + 1, 2 * b + 1);
  const setOpen = (i, j) => { solid[j * N + i] = 0; };
  const isOpen = (i, j) => solid[j * N + i] === 0;

  const visited = new Uint8Array(cells * cells);
  const c0 = (cells - 1) / 2;
  const stack = [[c0, c0]];
  visited[c0 * cells + c0] = 1;
  setOpen(2 * c0 + 1, 2 * c0 + 1);
  const list = [[c0, c0]];
  while (stack.length) {
    const [a, b] = stack[stack.length - 1];
    const nb = [];
    for (const [da, db] of DIRS) {
      const na = a + da, nbb = b + db;
      if (inSet(na, nbb) && !visited[nbb * cells + na]) nb.push([na, nbb]);
    }
    if (!nb.length) { stack.pop(); continue; }
    const [na, nbb] = nb[(rng() * nb.length) | 0];
    visited[nbb * cells + na] = 1;
    setOpen(2 * na + 1, 2 * nbb + 1);
    setOpen(a + na + 1, b + nbb + 1);
    stack.push([na, nbb]);
    list.push([na, nbb]);
  }

  // Likwidacja ślepych zaułków (prawie wszystkie zamieniamy w pętle)
  const openCount = (a, b) => {
    let n = 0;
    for (const [da, db] of DIRS) if (isOpen(a * 2 + 1 + da, b * 2 + 1 + db)) n++;
    return n;
  };
  for (let pass = 0; pass < 2; pass++) {
    // Fisher-Yates zamiast sort(() => rng() - 0.5): wynik sortowania z niespójnym komparatorem
    // różni się między silnikami (V8 / SpiderMonkey), przez co klient miał inny labirynt niż serwer.
    const order = list.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const k = (rng() * (i + 1)) | 0;
      const tmp = order[i]; order[i] = order[k]; order[k] = tmp;
    }
    for (const [a, b] of order) {
      if (openCount(a, b) !== 1 || rng() > 0.93) continue;
      const cand = [];
      for (const [da, db] of DIRS) {
        const na = a + da, nbb = b + db;
        if (inSet(na, nbb) && visited[nbb * cells + na] && !isOpen(a + na + 1, b + nbb + 1)) cand.push([na, nbb]);
      }
      if (cand.length) {
        const [na, nbb] = cand[(rng() * cand.length) | 0];
        setOpen(a + na + 1, b + nbb + 1);
      }
    }
  }
  // kilka dodatkowych przejść dla płynności
  for (const [a, b] of list) {
    if (rng() < 0.05) {
      const [da, db] = DIRS[(rng() * 4) | 0];
      const na = a + da, nbb = b + db;
      if (inSet(na, nbb) && visited[nbb * cells + na]) setOpen(a + na + 1, b + nbb + 1);
    }
  }

  const m = { seed, cells, N, half, solid, cellList: [] };
  for (const [a, b] of list) {
    const c = cellWorld(m, a, b);
    m.cellList.push({ a, b, x: c.x, z: c.z });
  }
  return m;
}

export function cellWorld(m, a, b) {
  return { x: (2 * a + 1 + 0.5 - m.half) * T, z: (2 * b + 1 + 0.5 - m.half) * T };
}

export function tileSolid(m, i, j) {
  if (i < 0 || j < 0 || i >= m.N || j >= m.N) return true;
  return m.solid[j * m.N + i] === 1;
}

export function tileSolidAt(m, x, z) {
  return tileSolid(m, Math.floor(x / T + m.half), Math.floor(z / T + m.half));
}

export function collides(m, x, z, r) {
  const i0 = Math.floor((x - r) / T + m.half), i1 = Math.floor((x + r) / T + m.half);
  const j0 = Math.floor((z - r) / T + m.half), j1 = Math.floor((z + r) / T + m.half);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (tileSolid(m, i, j)) return true;
  return false;
}

// Rozstawia punkty tak, by były od siebie możliwie daleko (losowo, ale z odstępem).
export function pickSpawns(m, count, rng) {
  const cells = m.cellList;
  const chosen = [cells[(rng() * cells.length) | 0]];
  while (chosen.length < count) {
    let best = null, bd = -1;
    const tries = Math.min(48, cells.length);
    for (let k = 0; k < tries; k++) {
      const c = cells[(rng() * cells.length) | 0];
      let md = Infinity;
      for (const q of chosen) { const d = Math.hypot(c.x - q.x, c.z - q.z); if (d < md) md = d; }
      if (md > bd) { bd = md; best = c; }
    }
    chosen.push(best);
  }
  return chosen.map(c => ({ x: c.x, z: c.z }));
}

export function randomCell(m, rng) {
  const c = m.cellList[(rng() * m.cellList.length) | 0];
  return { x: c.x, z: c.z };
}

function moveAxis(p, axis, d, m) {
  if (d === 0) return;
  const probe = (v) => (axis === 'x' ? collides(m, v, p.z, PLAYER_R) : collides(m, p.x, v, PLAYER_R));
  const cur = p[axis];
  if (!probe(cur + d)) { p[axis] = cur + d; return; }
  let lo = 0, hi = d;
  for (let k = 0; k < 7; k++) {
    const mid = (lo + hi) / 2;
    if (probe(cur + mid)) hi = mid; else lo = mid;
  }
  p[axis] = cur + lo;
  if (axis === 'x') p.vx = 0; else p.vz = 0;
}

function accelerate(p, wx, wz, wishspeed, accel, dt, cap) {
  if (wishspeed <= 0) return;
  const wishspd = cap ? Math.min(wishspeed, cap) : wishspeed;
  const cur = p.vx * wx + p.vz * wz;
  const add = wishspd - cur;
  if (add <= 0) return;
  let as = accel * wishspeed * dt;
  if (as > add) as = add;
  p.vx += as * wx;
  p.vz += as * wz;
}

// p: {x,y,z,vx,vy,vz,onGround}   inp: {fwd,right,jump,yaw}
export function stepPlayer(p, inp, dt, maze) {
  const sy = Math.sin(inp.yaw), cy = Math.cos(inp.yaw);
  let wx = -sy * inp.fwd + cy * inp.right;
  let wz = -cy * inp.fwd - sy * inp.right;
  const wl = Math.hypot(wx, wz);
  if (wl > 1e-6) { wx /= wl; wz /= wl; }
  const wish = wl > 1e-6 ? PHYS.maxSpeed : 0;

  // skok w klatce lądowania = brak tarcia (auto-bunnyhop przy trzymanej spacji)
  if (p.onGround && inp.jump) { p.vy = PHYS.jump; p.onGround = false; }

  if (p.onGround) {
    const sp = Math.hypot(p.vx, p.vz);
    if (sp > 0.01) {
      const control = sp < PHYS.stopSpeed ? PHYS.stopSpeed : sp;
      let ns = sp - control * PHYS.friction * dt;
      if (ns < 0) ns = 0;
      const k = ns / sp;
      p.vx *= k; p.vz *= k;
    } else { p.vx = 0; p.vz = 0; }
    accelerate(p, wx, wz, wish, PHYS.accel, dt, 0);
  } else {
    if (Math.hypot(p.vx, p.vz) < PHYS.maxSpeed * 0.9) {
      // wolno: pełna kontrola w powietrzu, żeby trzymanie spacji w miejscu nie "przyklejało" gracza
      accelerate(p, wx, wz, wish, PHYS.lowAirAccel, dt, 0);
    } else {
      // szybko: tylko air-strafe (bunnyhop)
      accelerate(p, wx, wz, wish, PHYS.airAccel, dt, PHYS.airCap);
    }
  }

  const hs = Math.hypot(p.vx, p.vz);
  if (hs > PHYS.hardCap) { const k = PHYS.hardCap / hs; p.vx *= k; p.vz *= k; }

  // ruch poziomy z podkrokami (brak tunelowania)
  let dx = p.vx * dt, dz = p.vz * dt;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / 0.2));
  dx /= steps; dz /= steps;
  for (let s = 0; s < steps; s++) { moveAxis(p, 'x', dx, maze); moveAxis(p, 'z', dz, maze); }

  // pion
  if (!p.onGround || p.vy > 0) {
    p.vy -= PHYS.gravity * dt;
    p.y += p.vy * dt;
    if (p.y <= 0) { p.y = 0; p.vy = 0; p.onGround = true; }
  } else { p.y = 0; p.vy = 0; }
}
