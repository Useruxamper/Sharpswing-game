// SharpSwing - klient: menu, pokoje, poczekalnia, gra 3D
import * as THREE from 'three';
import * as S from './shared.js';
import { wallTexture, floorTexture, medkitTexture, skyTexture, makeNameSprite } from './textures.js';
import { SKINS, buildPlayer, animatePlayer, buildViewModel } from './models.js';
import { initAudio, setVolume, sfx } from './audio.js';
import { SERVER_URL } from './config.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const setText = (el, v) => { v = String(v); if (el.textContent !== v) el.textContent = v; };
function cleanName(n) {
  const s = String(n ?? '').replace(/[^\p{L}\p{N} _\-.]/gu, '').trim().slice(0, 16);
  return s || 'Gracz';
}

// ================================================================ profil
const store = {
  get(k, d) { try { const v = localStorage.getItem('ss_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ss_' + k, JSON.stringify(v)); } catch { /* brak localStorage */ } },
};
let uid = store.get('uid', null);
if (!uid) {
  uid = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  store.set('uid', uid);
}
const profile = {
  name: cleanName(store.get('name', 'Gracz' + Math.floor(100 + Math.random() * 900))),
  skin: clamp(Math.floor(store.get('skin', 0)) || 0, 0, SKINS.length - 1),
  sens: store.get('sens', 1),
  vol: store.get('vol', 0.6),
};
setVolume(profile.vol);

let toastT = 0;
function toast(msg, ms = 2800) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), ms);
}

// ================================================================ renderer / scena
let renderer = null;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xbfae84, 22, 80);
const camera = new THREE.PerspectiveCamera(78, innerWidth / innerHeight, 0.05, 300);
camera.rotation.order = 'YXZ';
scene.add(camera);
scene.add(new THREE.AmbientLight(0xffffff, 2.1));
const sun = new THREE.DirectionalLight(0xfff0d0, 1.8);
sun.position.set(0.4, 1, 0.25);
scene.add(sun);
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(150, 16, 12),
  new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false }),
);
sky.renderOrder = -1;
scene.add(sky);

try {
  renderer = new THREE.WebGLRenderer({ canvas: $('#game'), antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1) * 0.7); // celowo niższa rozdzielczość = retro
  renderer.setSize(innerWidth, innerHeight, false);
} catch (e) {
  console.error(e);
}
addEventListener('resize', () => {
  if (renderer) renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

// ================================================================ ekrany
let cur = 'menu';
function show(name) {
  cur = name;
  for (const s of ['menu', 'rooms', 'lobby']) $('#scr-' + s).classList.toggle('hidden', s !== name);
  $('#hud').classList.toggle('hidden', name !== 'game');
  document.body.dataset.screen = name;
  if (name === 'menu') { initPreview(); startPreview(); } else stopPreview();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}
const modal = (id, on) => $('#modal-' + id).classList.toggle('hidden', !on);

// ================================================================ podgląd skina
let prev = null;
function initPreview() {
  if (prev) return;
  const c = $('#preview');
  let r;
  try { r = new THREE.WebGLRenderer({ canvas: c, alpha: true, antialias: false }); } catch { return; }
  r.setPixelRatio(1); r.setSize(220, 300, false);
  const sc = new THREE.Scene();
  sc.add(new THREE.AmbientLight(0xffffff, 2.2));
  const d = new THREE.DirectionalLight(0xffffff, 1.8); d.position.set(1, 1.5, 2.5); sc.add(d);
  const cam = new THREE.PerspectiveCamera(32, 220 / 300, 0.1, 50);
  cam.position.set(0, 1.05, 5.2); cam.lookAt(0, 0.95, 0);
  prev = { r, sc, cam, model: null, t: 0, running: false };
  setPreviewSkin();
}
function setPreviewSkin() {
  if (!prev) return;
  if (prev.model) prev.sc.remove(prev.model.root);
  prev.model = buildPlayer(profile.skin);
  prev.sc.add(prev.model.root);
}
function previewLoop() {
  if (!prev || !prev.running) return;
  requestAnimationFrame(previewLoop);
  prev.t += 0.016;
  const ph = prev.t % 3.5;
  prev.model.root.rotation.y = prev.t * 0.8 + 0.5;
  animatePlayer(prev.model, { phase: 0, speed: 0, swing: ph < 0.5 ? ph / 0.5 : -1, pitch: 0, deadT: -1 });
  prev.r.render(prev.sc, prev.cam);
}
function startPreview() { if (prev && !prev.running) { prev.running = true; previewLoop(); } }
function stopPreview() { if (prev) prev.running = false; }

// ================================================================ sieć
let ws = null, myId = null, connected = false;
let roomsList = [], myRoom = null, lobbyDeadline = 0, pendingJoin = 0;

function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
function sendHello() { send({ t: 'hello', uid, name: profile.name, skin: profile.skin }); }

function setConn(ok) {
  const el = $('#conn');
  el.classList.toggle('ok', ok);
  el.querySelector('span').textContent = ok ? 'połączono z serwerem' : 'brak połączenia… próbuję ponownie';
}

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(SERVER_URL || `${proto}://${location.host}`);
  ws.onopen = () => {
    connected = true; setConn(true);
    sendHello();
    if (cur === 'rooms') send({ t: 'browse', on: true });
  };
  ws.onclose = () => {
    const was = connected;
    connected = false; setConn(false);
    if (was) {
      endGameLocal();
      myRoom = null;
      if (cur !== 'menu') show('menu');
      toast('Rozłączono z serwerem.');
    }
    setTimeout(connect, 2000);
  };
  ws.onerror = () => {};
  ws.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    handle(m);
  };
}

function handle(m) {
  switch (m.t) {
    case 'welcome': myId = m.id; renderTop(m.top); break;
    case 'top': renderTop(m.top); break;
    case 'rooms': roomsList = m.rooms; if (cur === 'rooms') renderRooms(); break;
    case 'err': toast(m.msg); break;
    case 'room':
      myRoom = m;
      lobbyDeadline = performance.now() + m.ms;
      if (!game) { show('lobby'); renderLobby(); }
      break;
    case 'left':
      myRoom = null; endGameLocal();
      show('rooms'); send({ t: 'browse', on: true }); renderRooms();
      break;
    case 'toLobby': endGameLocal(); break;
    case 'matchStart': startGame(m); break;
    case 'go': onGo(); break;
    case 's': onSnapshot(m); break;
    case 'atk': onAttack(m); break;
    case 'hit': onHit(m); break;
    case 'kill': onKill(m); break;
    case 'medPick': onMedPick(m); break;
    case 'medNew': if (game) addMed(m.m); break;
    case 'healStart': onHealStart(m); break;
    case 'healed': onHealed(m); break;
    case 'fix': if (game && game.me) { Object.assign(game.me, { x: m.x, y: m.y, z: m.z, vx: 0, vz: 0 }); } break;
    case 'end': onEnd(m); break;
    default: break;
  }
}

// ================================================================ UI: menu
function renderTop(list) {
  const tb = $('#top tbody');
  tb.innerHTML = (list && list.length)
    ? list.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.n)}</td><td>${r.w}</td><td>${r.f}</td></tr>`).join('')
    : '<tr><td colspan="4" class="empty">Brak wyników – zagraj pierwszy mecz!</td></tr>';
}

function refreshSkinUI() {
  $('#skinName').textContent = SKINS[profile.skin].name;
  setPreviewSkin();
}

$('#nick').value = profile.name;
$('#nick').addEventListener('input', () => { profile.name = cleanName($('#nick').value); store.set('name', profile.name); });
$('#nick').addEventListener('change', () => { $('#nick').value = profile.name; sendHello(); });
$('#skinPrev').onclick = () => { profile.skin = (profile.skin + SKINS.length - 1) % SKINS.length; store.set('skin', profile.skin); refreshSkinUI(); sendHello(); sfx.click(); };
$('#skinNext').onclick = () => { profile.skin = (profile.skin + 1) % SKINS.length; store.set('skin', profile.skin); refreshSkinUI(); sendHello(); sfx.click(); };
refreshSkinUI();

$('#sens').value = profile.sens; $('#sensV').textContent = Number(profile.sens).toFixed(2);
$('#sens').oninput = () => { profile.sens = Number($('#sens').value); $('#sensV').textContent = profile.sens.toFixed(2); store.set('sens', profile.sens); };
$('#vol').value = profile.vol; $('#volV').textContent = Math.round(profile.vol * 100) + '%';
$('#vol').oninput = () => { profile.vol = Number($('#vol').value); $('#volV').textContent = Math.round(profile.vol * 100) + '%'; setVolume(profile.vol); store.set('vol', profile.vol); };

$('#btnPlay').onclick = () => {
  initAudio(); sfx.click();
  if (!renderer) return toast('Ta przeglądarka nie obsługuje WebGL – gra nie ruszy.');
  if (!connected) return toast('Brak połączenia z serwerem.');
  profile.name = cleanName($('#nick').value); store.set('name', profile.name);
  sendHello();
  show('rooms'); send({ t: 'browse', on: true }); renderRooms();
};

// ================================================================ UI: pokoje
function renderRooms() {
  const box = $('#roomList');
  if (!roomsList.length) { box.innerHTML = '<div class="empty">Brak pokoi. Stwórz własny przyciskiem po prawej!</div>'; return; }
  box.innerHTML = roomsList.map(r => {
    const dis = r.st !== 'lobby' || r.n >= r.max;
    return `<div class="room-row${dis ? ' disabled' : ''}" data-id="${r.id}" data-lock="${r.lock ? 1 : 0}">` +
      `<span class="rn">${esc(r.name)}<small>${S.MAP_SIZES[r.sz] ? S.MAP_SIZES[r.sz].name : 'Duża'}</small></span><span class="rs">${r.n}/${r.max}</span>` +
      `<span>${r.lock ? '🔒' : ''}</span><span class="rs">${r.st === 'lobby' ? 'poczekalnia' : 'w grze'}</span></div>`;
  }).join('');
}
$('#roomList').addEventListener('click', (e) => {
  const row = e.target.closest('.room-row');
  if (!row || row.classList.contains('disabled')) return;
  initAudio(); sfx.click();
  const id = Number(row.dataset.id);
  if (row.dataset.lock === '1') { pendingJoin = id; $('#jpw').value = ''; modal('pw', true); $('#jpw').focus(); }
  else send({ t: 'joinRoom', id });
});
$('#btnRoomsBack').onclick = () => { sfx.click(); send({ t: 'browse', on: false }); show('menu'); };
$('#btnCreate').onclick = () => { sfx.click(); $('#cpw').value = ''; modal('create', true); };
let createSize = 'L';
const SIZE_NAME = Object.fromEntries(Object.entries(S.MAP_SIZES).map(([k, v]) => [k, v.name]));
function setCreateSize(sz) {
  createSize = sz;
  for (const b of document.querySelectorAll('#csize .btn')) b.classList.toggle('on', b.dataset.sz === sz);
  const lim = S.MAP_SIZES[sz].maxPlayers;
  const sl = $('#cmax');
  sl.max = lim;
  if (Number(sl.value) > lim) sl.value = lim;
  $('#cmaxv').textContent = sl.value;
  $('#csizeHint').textContent = `Mapa „${SIZE_NAME[sz]}” – maks. ${lim} graczy.`;
}
$('#csize').addEventListener('click', (e) => {
  const b = e.target.closest('.btn');
  if (!b) return;
  sfx.click(); setCreateSize(b.dataset.sz);
});
$('#cmax').oninput = () => { $('#cmaxv').textContent = $('#cmax').value; };
setCreateSize('L');
$('#ccancel').onclick = () => modal('create', false);
$('#cok').onclick = () => {
  send({ t: 'createRoom', pw: $('#cpw').value, max: Number($('#cmax').value), size: createSize });
  modal('create', false);
};
$('#jcancel').onclick = () => modal('pw', false);
$('#jok').onclick = () => { send({ t: 'joinRoom', id: pendingJoin, pw: $('#jpw').value }); modal('pw', false); };
$('#jpw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#jok').click(); });
$('#cpw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#cok').click(); });

// ================================================================ UI: poczekalnia
function renderLobby() {
  const r = myRoom;
  if (!r) return;
  $('#lobbyName').textContent = r.name;
  $('#lobbyInfo').textContent = `Gracze: ${r.players.length}/${r.max}   Mapa: ${S.MAP_SIZES[r.sz] ? S.MAP_SIZES[r.sz].name : 'Duża'}${r.lock ? '   🔒 hasło' : ''}`;
  $('#lobbyPlayers').innerHTML = r.players.map(p =>
    `<div class="pl-row${p.id === myId ? ' me' : ''}"><span class="crown">${p.host ? '★' : '&nbsp;'}</span>` +
    `<span class="pn">${esc(p.name)}</span><span>${esc(SKINS[p.skin % SKINS.length].name)}</span>` +
    `<span class="rd ${p.ready ? 'yes' : 'no'}">${p.ready ? 'GOTOWY' : 'czeka…'}</span></div>`).join('');
  const me = r.players.find(p => p.id === myId);
  const b = $('#btnReady');
  b.textContent = me && me.ready ? 'NIE GOTOWY' : 'GOTOWY';
  b.classList.toggle('on', !!(me && me.ready));
  const isHost = r.host === myId;
  $('#btnStartNow').classList.toggle('hidden', !isHost);
  $('#btnStartNow').disabled = r.players.length < 2;
}
setInterval(() => {
  if (cur !== 'lobby' || !myRoom) return;
  const left = Math.max(0, Math.ceil((lobbyDeadline - performance.now()) / 1000));
  $('#lobbyTimer').textContent = `Start za ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}, 250);
$('#btnReady').onclick = () => {
  sfx.click();
  const me = myRoom && myRoom.players.find(p => p.id === myId);
  send({ t: 'ready', on: !(me && me.ready) });
};
$('#btnStartNow').onclick = () => { sfx.click(); send({ t: 'startNow' }); };
$('#btnLeave').onclick = () => { sfx.click(); send({ t: 'leaveRoom' }); };
$('#btnQuit').onclick = (e) => { e.stopPropagation(); send({ t: 'leaveRoom' }); };

// ================================================================ gra: świat
const wallMat = new THREE.MeshLambertMaterial({ map: wallTexture() });
const medGeo = new THREE.BoxGeometry(0.55, 0.4, 0.4);
const medMat = new THREE.MeshLambertMaterial({ map: medkitTexture() });
const ringGeo = new THREE.RingGeometry(0.45, 0.62, 10);
const ringMat = new THREE.MeshBasicMaterial({ color: 0x55ff55, transparent: true, opacity: 0.55, side: THREE.DoubleSide, fog: false });
const bloodGeo = new THREE.BoxGeometry(0.07, 0.07, 0.07);
const bloodMat = new THREE.MeshBasicMaterial({ color: 0xa01010 });

function buildWorld(world, maze) {
  const { N, half } = maze;
  const ft = floorTexture();
  ft.repeat.set(N * S.T / 6, N * S.T / 6);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(N * S.T, N * S.T), new THREE.MeshLambertMaterial({ map: ft }));
  floor.rotation.x = -Math.PI / 2;
  world.add(floor);

  const pos = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    if (!S.tileSolid(maze, i, j)) continue;
    let vis = false;
    for (let dj = -1; dj <= 1 && !vis; dj++) for (let di = -1; di <= 1; di++) {
      if (i + di >= 0 && j + dj >= 0 && i + di < N && j + dj < N && !S.tileSolid(maze, i + di, j + dj)) { vis = true; break; }
    }
    if (vis) pos.push([i, j]);
  }
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(S.T, S.WALL_H, S.T), wallMat, pos.length);
  const dm = new THREE.Object3D(), col = new THREE.Color();
  pos.forEach(([i, j], k) => {
    dm.position.set((i + 0.5 - half) * S.T, S.WALL_H / 2, (j + 0.5 - half) * S.T);
    dm.updateMatrix();
    inst.setMatrixAt(k, dm.matrix);
    const h = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
    col.setScalar(0.8 + (h - Math.floor(h)) * 0.2);
    inst.setColorAt(k, col);
  });
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.frustumCulled = false;
  world.add(inst);
}

function addMed(m) {
  const g = game;
  if (!g || g.meds.has(m.id)) return;
  const grp = new THREE.Group();
  const box = new THREE.Mesh(medGeo, medMat);
  box.position.y = 0.6;
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.04;
  grp.add(box, ring);
  grp.position.set(m.x, 0, m.z);
  g.world.add(grp);
  g.meds.set(m.id, { grp, box, x: m.x, z: m.z });
}

// ================================================================ gra: stan
let game = null;
const keys = {};
let mouseDown = false, locked = false;
const STEP = 1 / 120;
const REGION_Y = [1.65, 1.15, 0.5];

function startGame(m) {
  endGameLocal();
  if (!renderer) return;
  const maze = S.generateMaze(m.seed, m.cells);
  const world = new THREE.Group();
  scene.add(world);
  buildWorld(world, maze);
  const g = game = {
    maze, world, players: new Map(), meds: new Map(), state: 'countdown',
    liveAt: performance.now() + m.cd, goAt: 0, dur: m.dur, over: false,
    me: null, acc: 0, lastSend: 0, swing: -1, nextAtk: 0, healStart: 0,
    stepD: 0, spec: null, particles: [], vm: null, scoreT: 0, cdShown: 0,
    mm: buildMinimap(maze), radarOn: false,
  };
  for (const pl of m.players) {
    const p = {
      id: pl.id, name: pl.name, skin: pl.skin, wins: pl.wins, frags: 0, hp: S.MAX_HP, alive: true, meds: 0,
      pos: { x: pl.x, y: 0, z: pl.z }, tgt: { x: pl.x, y: 0, z: pl.z },
      yaw: pl.yaw, tyaw: pl.yaw, pitch: 0, phase: 0, speed: 0, swing: -1, deadT: -1, model: null, tag: null,
    };
    if (pl.id !== myId) {
      p.model = buildPlayer(pl.skin);
      p.model.root.position.set(pl.x, 0, pl.z);
      p.model.root.rotation.y = pl.yaw;
      p.tag = makeNameSprite(pl.name);
      p.tag.position.y = 2.3;
      p.model.root.add(p.tag);
      world.add(p.model.root);
    }
    g.players.set(pl.id, p);
  }
  const mp = g.players.get(myId);
  if (!mp) { endGameLocal(); return; }
  g.me = { x: mp.pos.x, y: 0, z: mp.pos.z, vx: 0, vy: 0, vz: 0, onGround: true, yaw: mp.yaw, pitch: 0, hp: S.MAX_HP, meds: 0, alive: true, healing: false };
  g.vm = buildViewModel(mp.skin);
  camera.add(g.vm);
  for (const md of m.meds) addMed(md);

  show('game');
  $('#feed').innerHTML = '';
  $('#results').classList.add('hidden');
  $('#score').classList.add('hidden');
  $('#cdown').textContent = '';
  $('#hitm').classList.remove('show');
  modal('create', false); modal('pw', false);
  for (const k in keys) keys[k] = false;
  if (document.pointerLockElement !== $('#game')) { locked = false; }
  updateLockHint();
}

function endGameLocal() {
  const g = game;
  game = null;
  if (g) {
    scene.remove(g.world);
    g.world.traverse(o => {
      if (o.isInstancedMesh) { o.geometry.dispose(); o.dispose(); }
      else if (o.isSprite) { o.material.map && o.material.map.dispose(); o.material.dispose(); }
      else if (o.isMesh && o.geometry && o.geometry.type === 'PlaneGeometry') { o.geometry.dispose(); o.material.dispose(); }
    });
    if (g.vm) camera.remove(g.vm);
  }
  camera.fov = 78; camera.updateProjectionMatrix();
  if (document.pointerLockElement) document.exitPointerLock();
  locked = false; mouseDown = false;
  $('#results').classList.add('hidden');
  $('#hud').classList.add('hidden');
}

function updateLockHint() {
  const show_ = !!game && !locked && !game.over;
  $('#lockhint').classList.toggle('hidden', !show_);
}

// ================================================================ gra: zdarzenia sieciowe
function onGo() {
  const g = game; if (!g) return;
  g.state = 'live'; g.goAt = performance.now();
  const c = $('#cdown'); c.textContent = 'START!';
  setTimeout(() => { if (c.textContent === 'START!') c.textContent = ''; }, 900);
  sfx.go();
}

function onSnapshot(m) {
  const g = game; if (!g) return;
  for (const a of m.p) {
    const [id, x, y, z, yaw, pitch, hp, meds, heal] = a;
    if (id === myId) { g.me.hp = hp; g.me.meds = meds; g.me.healing = !!heal; continue; }
    const p = g.players.get(id); if (!p) continue;
    p.tgt.x = x; p.tgt.y = y; p.tgt.z = z; p.tyaw = yaw; p.pitch = pitch; p.hp = hp; p.meds = meds;
  }
}

function distGain(x, z) {
  const g = game; if (!g) return 0;
  const d = Math.hypot(x - g.me.x, z - g.me.z);
  return clamp(1 - d / 28, 0, 1);
}

function onAttack(m) {
  const g = game; if (!g || m.id === myId) return;
  const p = g.players.get(m.id); if (!p || !p.alive) return;
  p.swing = 0;
  const v = distGain(p.pos.x, p.pos.z);
  if (v > 0.02) sfx.swing(v);
}

function spawnBlood(x, y, z, n) {
  const g = game; if (!g) return;
  for (let i = 0; i < n; i++) {
    const mesh = new THREE.Mesh(bloodGeo, bloodMat);
    mesh.position.set(x, y, z);
    g.world.add(mesh);
    g.particles.push({ mesh, vx: (Math.random() - 0.5) * 3, vy: 1 + Math.random() * 2.5, vz: (Math.random() - 0.5) * 3, life: 0.6 + Math.random() * 0.4 });
  }
}

function onHit(m) {
  const g = game; if (!g) return;
  const v = g.players.get(m.v);
  if (v) v.hp = m.hp;
  if (m.v === myId) {
    g.me.hp = m.hp;
    const f = $('#flash'); f.classList.add('show'); void f.offsetWidth; f.classList.remove('show');
    sfx.hurt();
  }
  if (m.a === myId) {
    const h = $('#hitm');
    h.className = m.r === 0 ? 'head' : '';
    h.innerHTML = `-${m.d}<br><small>${['GŁOWA', 'TUŁÓW', 'KOŃCZYNY'][m.r]}${m.m ? ' · ROZPĘD' : ''}</small>`;
    void h.offsetWidth; h.classList.add('show');
    clearTimeout(g.hitT);
    g.hitT = setTimeout(() => h.classList.remove('show'), 350);
    (m.r === 0 ? sfx.head : sfx.hit)(1);
  } else if (m.v !== myId && v) {
    const gain = distGain(v.pos.x, v.pos.z);
    if (gain > 0.02) (m.r === 0 ? sfx.head : sfx.hit)(gain);
  }
  if (v && m.v !== myId) spawnBlood(v.pos.x, v.pos.y + REGION_Y[m.r], v.pos.z, m.r === 0 ? 10 : 6);
}

function addFeed(html, mine) {
  const f = $('#feed');
  const d = document.createElement('div');
  d.innerHTML = html;
  if (mine) d.classList.add('me');
  f.appendChild(d);
  while (f.children.length > 6) f.removeChild(f.firstChild);
  setTimeout(() => d.remove(), 6000);
}

function onKill(m) {
  const g = game; if (!g) return;
  const v = g.players.get(m.v);
  if (v) { v.alive = false; v.hp = 0; v.deadT = 0; if (v.tag) v.tag.visible = false; }
  const k = g.players.get(m.k);
  if (k) k.frags = m.kf;
  if (m.left) addFeed(`<span class="v">${esc(m.vn)}</span> opuścił grę`, false);
  else addFeed(`<span class="k">${esc(m.kn)}</span> → <span class="v">${esc(m.vn)}</span>`, m.k === myId || m.v === myId);
  if (m.v === myId) {
    g.me.alive = false; g.me.hp = 0; g.me.healing = false;
    g.me.vx = g.me.vz = 0;
    mouseDown = false;
    sfx.death();
    pickSpectate(0);
  } else {
    if (m.k === myId) sfx.kill();
    if (g.spec === m.v) pickSpectate(0);
  }
}

function onMedPick(m) {
  const g = game; if (!g) return;
  const md = g.meds.get(m.id);
  if (md) { g.world.remove(md.grp); g.meds.delete(m.id); }
  if (m.by === myId) sfx.pickup();
}
function onHealStart(m) {
  const g = game; if (!g) return;
  if (m.id === myId) { g.healStart = performance.now(); g.me.healing = true; sfx.healStart(); }
}
function onHealed(m) {
  const g = game; if (!g) return;
  const p = g.players.get(m.id); if (p) p.hp = m.hp;
  if (m.id === myId) { g.me.hp = m.hp; g.me.healing = false; sfx.heal(); }
}

function onEnd(m) {
  const g = game; if (!g) return;
  g.over = true;
  mouseDown = false;
  const mine = m.winner && m.winner.id === myId;
  $('#resTitle').textContent = m.winner ? (mine ? 'ZWYCIĘSTWO!' : `Wygrywa: ${m.winner.name}`) : 'Remis – nikt nie przeżył';
  $('#resBoard tbody').innerHTML = m.board.map((r, i) =>
    `<tr class="${r.id === myId ? 'me' : ''}"><td>${i + 1}</td><td>${esc(r.name)}${m.winner && m.winner.id === r.id ? ' ★' : ''}</td><td>${r.frags}</td><td>${r.deaths}</td><td>${r.wins}</td></tr>`).join('');
  $('#results').classList.remove('hidden');
  $('#score').classList.add('hidden');
  updateLockHint();
  if (mine) sfx.win();
}

// ================================================================ gra: akcje gracza
function doAttack(now) {
  const g = game;
  g.nextAtk = now + S.KNIFE_COOLDOWN * 1000;
  g.swing = 0;
  sfx.swing(0.8);
  const me = g.me, r2 = (v) => Math.round(v * 100) / 100;
  send({ t: 'atk', x: r2(me.x), y: r2(me.y), z: r2(me.z), yaw: r2(me.yaw), pitch: r2(me.pitch) });
}
function useMed() {
  const g = game; if (!g || g.over) return;
  const me = g.me;
  if (!me.alive || g.state !== 'live' || me.meds <= 0 || me.healing || me.hp >= S.MAX_HP) return;
  send({ t: 'med' });
}

function pickSpectate(dir) {
  const g = game; if (!g) return;
  const alive = [...g.players.values()].filter(p => p.alive && p.id !== myId);
  if (!alive.length) { g.spec = null; return; }
  let idx = alive.findIndex(p => p.id === g.spec);
  idx = idx < 0 ? 0 : (idx + (dir || 0) + alive.length) % alive.length;
  g.spec = alive[idx].id;
}

// ================================================================ wejście
const gameCanvas = $('#game');
$('#lockhint').addEventListener('click', () => { initAudio(); gameCanvas.requestPointerLock && gameCanvas.requestPointerLock(); });
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === gameCanvas;
  if (!locked) { mouseDown = false; for (const k in keys) keys[k] = false; }
  updateLockHint();
});
document.addEventListener('mousemove', (e) => {
  const g = game;
  if (!g || !locked || !g.me || !g.me.alive) return;
  const k = 0.0022 * profile.sens;
  g.me.yaw -= e.movementX * k;
  g.me.pitch = clamp(g.me.pitch - e.movementY * k, -1.55, 1.55);
});
document.addEventListener('mousedown', (e) => {
  if (!game || !locked || e.button !== 0) return;
  mouseDown = true;
  if (game.me && !game.me.alive) pickSpectate(1);
});
document.addEventListener('mouseup', (e) => { if (e.button === 0) mouseDown = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseDown = false; $('#score').classList.add('hidden'); });
addEventListener('keydown', (e) => {
  if (!game) return;
  const tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.code === 'Tab') { e.preventDefault(); if (!game.over) { $('#score').classList.remove('hidden'); renderScore(); } return; }
  if (e.code === 'Space') e.preventDefault();
  keys[e.code] = true;
  if (e.code === 'KeyF' && !e.repeat) useMed();
});
addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'Tab') $('#score').classList.add('hidden');
});
addEventListener('pointerdown', () => initAudio());

function renderScore() {
  const g = game; if (!g) return;
  const rows = [...g.players.values()].sort((a, b) => b.frags - a.frags || (b.alive - a.alive));
  $('#score tbody').innerHTML = rows.map(p =>
    `<tr class="${p.id === myId ? 'me' : ''}${p.alive ? '' : ' dead'}"><td>${esc(p.name)}</td><td>${p.frags}</td><td>${p.wins}</td><td>${p.alive ? 'żywy' : 'martwy'}</td></tr>`).join('');
}

// ================================================================ gra: pętla
function update(g, dt, now) {
  const me = g.me;

  // odliczanie
  if (g.state === 'countdown') {
    const left = Math.ceil((g.liveAt - now) / 1000);
    if (left !== g.cdShown) {
      g.cdShown = left;
      $('#cdown').textContent = left > 0 && left <= 3 ? String(left) : '';
      if (left > 0 && left <= 3) sfx.tick();
    }
  }

  // sterowanie + fizyka ruchu
  const canAct = me.alive && g.state === 'live' && locked && !g.over;
  const inp = { fwd: 0, right: 0, jump: false, yaw: me.yaw };
  if (canAct) {
    inp.fwd = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
    inp.right = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    inp.jump = !!keys.Space;
  }
  if (me.alive) {
    g.acc = Math.min(g.acc + dt, 0.1);
    while (g.acc >= STEP) { S.stepPlayer(me, inp, STEP, g.maze); g.acc -= STEP; }
  }
  const spd = Math.hypot(me.vx, me.vz);

  // kroki
  if (me.alive && me.onGround && spd > 2.5) {
    g.stepD += spd * dt;
    if (g.stepD > 2.6) { g.stepD = 0; sfx.step(); }
  }

  // wysyłanie stanu
  if (me.alive && g.state === 'live' && now - g.lastSend >= 50) {
    g.lastSend = now;
    const r2 = (v) => Math.round(v * 100) / 100;
    send({ t: 's', x: r2(me.x), y: r2(me.y), z: r2(me.z), yaw: r2(me.yaw), pitch: r2(me.pitch) });
  }

  // atak
  if (mouseDown && canAct && now >= g.nextAtk && !me.healing) doAttack(now);
  if (g.swing >= 0) { g.swing += dt / 0.3; if (g.swing >= 1) g.swing = -1; }
  if (me.healing && g.healStart && now - g.healStart > S.MED_TIME * 1000 + 800) me.healing = false;

  // gracze zdalni
  const k = 1 - Math.exp(-dt * 14);
  for (const p of g.players.values()) {
    if (p.id === myId) continue;
    const ox = p.pos.x, oz = p.pos.z;
    p.pos.x += (p.tgt.x - p.pos.x) * k;
    p.pos.y += (p.tgt.y - p.pos.y) * k;
    p.pos.z += (p.tgt.z - p.pos.z) * k;
    let dy = p.tyaw - p.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    p.yaw += dy * k;
    const sp = dt > 0 ? Math.hypot(p.pos.x - ox, p.pos.z - oz) / dt : 0;
    p.speed += (sp - p.speed) * Math.min(1, dt * 10);
    p.phase += Math.min(p.speed, 14) * dt * 1.5;
    if (p.swing >= 0) { p.swing += dt / 0.3; if (p.swing >= 1) p.swing = -1; }
    if (!p.alive) p.deadT += dt;
    const mdl = p.model;
    mdl.root.position.set(p.pos.x, p.pos.y, p.pos.z);
    mdl.root.rotation.y = p.yaw;
    animatePlayer(mdl, { phase: p.phase, speed: p.alive ? p.speed : 0, swing: p.swing, pitch: p.pitch, deadT: p.alive ? -1 : p.deadT });
  }

  // apteczki
  for (const md of g.meds.values()) {
    md.box.rotation.y += dt * 1.6;
    md.box.position.y = 0.6 + Math.sin(now / 350 + md.x) * 0.08;
  }

  // krew
  for (let i = g.particles.length - 1; i >= 0; i--) {
    const q = g.particles[i];
    q.life -= dt; q.vy -= 12 * dt;
    q.mesh.position.x += q.vx * dt; q.mesh.position.y += q.vy * dt; q.mesh.position.z += q.vz * dt;
    if (q.life <= 0 || q.mesh.position.y < 0.02) { g.world.remove(q.mesh); g.particles.splice(i, 1); }
  }

  // widok obserwatora
  if (!me.alive) {
    const cur_ = g.players.get(g.spec);
    if (!cur_ || !cur_.alive) pickSpectate(0);
  }

  // kamera
  if (me.alive) {
    camera.position.set(me.x, me.y + S.EYE, me.z);
    camera.rotation.set(me.pitch, me.yaw, 0);
    const targetFov = 78 + clamp((spd - S.PHYS.maxSpeed) * 1.1, 0, 16);
    if (Math.abs(camera.fov - targetFov) > 0.05) { camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6); camera.updateProjectionMatrix(); }
    g.vm.visible = true;
    // animacja noża
    const s = g.swing >= 0 ? Math.sin(g.swing * Math.PI) : 0;
    const bob = me.onGround ? Math.sin(now / 130) * Math.min(spd / 7, 1) * 0.012 : 0;
    const lower = me.healing ? 0.35 : 0;
    g.vm.position.set(0.3 - s * 0.42, -0.32 + bob - lower + s * 0.12, -0.55 - s * 0.22);
    g.vm.rotation.set(0.12 - s * 1.0, 0.25 + s * 0.9, -0.1 + s * 1.3);
  } else {
    g.vm.visible = false;
    const sp = g.players.get(g.spec);
    if (sp && sp.alive) {
      camera.position.set(sp.pos.x, sp.pos.y + S.EYE, sp.pos.z);
      camera.rotation.set(sp.pitch, sp.yaw, 0);
    } else {
      camera.position.set(me.x, me.y + S.EYE, me.z);
      camera.rotation.set(me.pitch, me.yaw, 0);
    }
  }
  sky.position.copy(camera.position);

  updateHud(g, now, spd);
}

// ================================================================ minimapa
function buildMinimap(maze) {
  const N = maze.N, px = Math.max(3, Math.floor(200 / N));
  const base = document.createElement('canvas');
  base.width = base.height = N * px;
  const c = base.getContext('2d');
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    if (!S.tileSolid(maze, i, j)) { c.fillStyle = 'rgba(214,200,150,0.55)'; c.fillRect(i * px, j * px, px, px); continue; }
    let edge = false;
    for (let dj = -1; dj <= 1 && !edge; dj++) for (let di = -1; di <= 1; di++) {
      if (!S.tileSolid(maze, i + di, j + dj)) { edge = true; break; }
    }
    if (edge) { c.fillStyle = 'rgba(70,52,30,0.95)'; c.fillRect(i * px, j * px, px, px); }
  }
  return { base, px, N };
}

function drawMinimap(g, now) {
  const mm = g.mm, cv = $('#minimap');
  if (!mm || !cv) return;
  if (cv.width !== mm.base.width) { cv.width = cv.height = mm.base.width; }
  const c = cv.getContext('2d');
  c.clearRect(0, 0, cv.width, cv.height);
  c.drawImage(mm.base, 0, 0);
  const tx = (x) => (x / S.T + mm.N / 2) * mm.px;

  const sinceGo = g.state === 'live' ? now - g.goAt : -1;
  const radar = sinceGo >= S.RADAR_REVEAL_MS;
  if (radar && !g.radarOn) {
    g.radarOn = true;
    toast('RADAR: gracze są teraz widoczni na minimapie!', 3500);
    sfx.tick();
  }
  if (radar && !g.over) {
    const pulse = 0.5 + 0.5 * Math.sin(now / 220);
    for (const p of g.players.values()) {
      if (p.id === myId || !p.alive) continue;
      const x = tx(p.pos.x), y = tx(p.pos.z);
      c.beginPath(); c.arc(x, y, 5 + pulse * 3, 0, Math.PI * 2);
      c.fillStyle = `rgba(255,60,40,${0.18 + pulse * 0.22})`; c.fill();
      c.beginPath(); c.arc(x, y, 3, 0, Math.PI * 2);
      c.fillStyle = '#ff3b2a'; c.fill();
      c.lineWidth = 1; c.strokeStyle = '#fff'; c.stroke();
    }
  }
  // ty: strzałka pokazująca kierunek patrzenia
  const me = g.me;
  const sp = me.alive ? null : g.players.get(g.spec);
  const src = me.alive ? { x: me.x, z: me.z, yaw: me.yaw } : (sp && sp.alive ? { x: sp.pos.x, z: sp.pos.z, yaw: sp.yaw } : null);
  if (src) {
    const cx = tx(src.x), cy = tx(src.z);
    const dx = -Math.sin(src.yaw), dz = -Math.cos(src.yaw);
    const px_ = -dz, pz_ = dx;
    c.beginPath();
    c.moveTo(cx + dx * 7, cy + dz * 7);
    c.lineTo(cx - dx * 4 + px_ * 4, cy - dz * 4 + pz_ * 4);
    c.lineTo(cx - dx * 2, cy - dz * 2);
    c.lineTo(cx - dx * 4 - px_ * 4, cy - dz * 4 - pz_ * 4);
    c.closePath();
    c.fillStyle = me.alive ? '#ffe033' : '#9ad0ff'; c.fill();
    c.lineWidth = 1; c.strokeStyle = '#000'; c.stroke();
  }
  const lab = $('#mmLabel');
  if (g.state !== 'live') setText(lab, '');
  else if (radar) { setText(lab, 'radar aktywny'); lab.classList.add('on'); }
  else {
    const left = Math.max(0, Math.ceil((S.RADAR_REVEAL_MS - sinceGo) / 1000));
    setText(lab, `radar za ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
    lab.classList.remove('on');
  }
}

function updateHud(g, now, spd) {
  const me = g.me;
  drawMinimap(g, now);
  const hp = Math.max(0, Math.round(me.hp));
  setText($('#hpNum'), hp);
  $('#hpFill').style.width = (hp / S.MAX_HP * 100) + '%';
  $('#hpbox').classList.toggle('low', hp <= 40);
  setText($('#spdNum'), spd.toFixed(1));
  $('#momTag').classList.toggle('on', me.alive && spd >= S.MOMENTUM_SPEED);
  setText($('#medNum'), me.meds);
  const bar = $('#medBar');
  if (me.healing && g.healStart) {
    bar.classList.add('show');
    $('#medFill').style.width = clamp((now - g.healStart) / (S.MED_TIME * 1000), 0, 1) * 100 + '%';
  } else bar.classList.remove('show');

  let alive = 0;
  for (const p of g.players.values()) if (p.alive) alive++;
  setText($('#alive'), `Żywi: ${alive} / ${g.players.size}`);
  if (g.state === 'live') {
    const left = Math.max(0, Math.ceil((g.dur - (now - g.goAt)) / 1000));
    setText($('#timer'), `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
  } else setText($('#timer'), '');

  let msg = '';
  if (!me.alive) {
    const sp = g.players.get(g.spec);
    msg = sp ? `Obserwujesz: ${sp.name}\nLPM – następny gracz` : 'Nie żyjesz';
  } else if (g.state === 'countdown') msg = 'Przygotuj się…';
  setText($('#msg'), msg);

  if (now - g.scoreT > 300 && !$('#score').classList.contains('hidden')) { g.scoreT = now; renderScore(); }
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const g = game;
  if (g && renderer) {
    update(g, dt, now);
    renderer.render(scene, camera);
  }
}
requestAnimationFrame(frame);

// ================================================================ start
setConn(false);
show('menu');
connect();
window.__ss = { get game() { return game; }, S, profile };
