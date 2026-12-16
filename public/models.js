// Mało-poligonowe, kanciaste modele postaci + skiny + nóż
import * as THREE from 'three';
import { fabricTexture, faceTexture } from './textures.js';

export const SKINS = [
  { name: 'Terrorysta',     shirt: '#55524a', pants: '#2f2d2a', skin: '#c99a72', hat: 'beanie',  hatColor: '#1d1d1d' },
  { name: 'Antyterrorysta', shirt: '#2b3a63', pants: '#1c2540', skin: '#e0b48c', hat: 'helmet',  hatColor: '#1a2238' },
  { name: 'Leśniczy',       shirt: '#3f5b2c', pants: '#5a4a31', skin: '#d8a77d', hat: 'cap',     hatColor: '#2e4720' },
  { name: 'Pustynny',       shirt: '#a6895a', pants: '#7d6840', skin: '#b98458', hat: 'cap',     hatColor: '#8c7348' },
  { name: 'Czerwony Diabeł',shirt: '#a52424', pants: '#2a1212', skin: '#d6a07a', hat: 'none',    hatColor: '#000000' },
  { name: 'Kowboj',         shirt: '#7a4d2a', pants: '#34456b', skin: '#d9a97c', hat: 'cowboy',  hatColor: '#4a2e18' },
  { name: 'Duch',           shirt: '#d9d9e3', pants: '#b8b8c8', skin: '#ececf4', hat: 'none',    hatColor: '#000000' },
  { name: 'Złoty',          shirt: '#c9a227', pants: '#7a5e12', skin: '#e6b88f', hat: 'helmet',  hatColor: '#e6c040' },
  { name: 'Neon',           shirt: '#1d9a9a', pants: '#1a1a2e', skin: '#bd8f6a', hat: 'beanie',  hatColor: '#d63ea0' },
];

const geoCache = new Map();
function geo(w, h, d) {
  const k = w + '_' + h + '_' + d;
  let g = geoCache.get(k);
  if (!g) { g = new THREE.BoxGeometry(w, h, d); geoCache.set(k, g); }
  return g;
}

const matCache = new Map();
function lam(color, map, key) {
  const k = key || color + (map ? map.uuid : '');
  let m = matCache.get(k);
  if (!m) { m = new THREE.MeshLambertMaterial({ color: map ? 0xffffff : color, map: map || null }); matCache.set(k, m); }
  return m;
}

function mesh(g, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  return o;
}

function skinMats(sk) {
  return {
    shirt: lam(sk.shirt, fabricTexture(sk.shirt)),
    pants: lam(sk.pants, fabricTexture(sk.pants)),
    skin: lam(sk.skin, fabricTexture(sk.skin)),
    face: lam(sk.skin, faceTexture(sk.skin), 'face' + sk.skin),
  };
}

function addHat(head, sk) {
  const m = lam(sk.hatColor);
  switch (sk.hat) {
    case 'beanie': head.add(mesh(geo(0.44, 0.14, 0.44), m, 0, 0.25, 0)); break;
    case 'helmet':
      head.add(mesh(geo(0.47, 0.22, 0.47), m, 0, 0.21, 0));
      head.add(mesh(geo(0.47, 0.06, 0.1), m, 0, 0.1, -0.2));
      break;
    case 'cap':
      head.add(mesh(geo(0.43, 0.1, 0.43), m, 0, 0.23, 0));
      head.add(mesh(geo(0.38, 0.03, 0.2), m, 0, 0.19, -0.3));
      break;
    case 'cowboy': {
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.03, 8), m); brim.position.y = 0.2;
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.18, 8), m); top.position.y = 0.3;
      head.add(brim, top);
      break;
    }
    default: break;
  }
}

const STEEL = () => lam('#b9bec6', null, 'steel');
const HANDLE = () => lam('#3a2a1c', null, 'handle');

function buildKnife() {
  const k = new THREE.Group();
  k.add(mesh(geo(0.04, 0.05, 0.14), HANDLE(), 0, 0, 0));
  k.add(mesh(geo(0.012, 0.07, 0.3), STEEL(), 0, 0.01, -0.22));
  k.add(mesh(geo(0.012, 0.035, 0.08), STEEL(), 0, 0.0, -0.4));
  k.add(mesh(geo(0.05, 0.1, 0.012), lam('#222222', null, 'guard'), 0, 0, -0.075));
  return k;
}

export function buildPlayer(idx) {
  const sk = SKINS[((idx % SKINS.length) + SKINS.length) % SKINS.length];
  const mt = skinMats(sk);
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const legL = new THREE.Group(); legL.position.set(-0.15, 0.85, 0);
  legL.add(mesh(geo(0.26, 0.85, 0.28), mt.pants, 0, -0.425, 0));
  const legR = new THREE.Group(); legR.position.set(0.15, 0.85, 0);
  legR.add(mesh(geo(0.26, 0.85, 0.28), mt.pants, 0, -0.425, 0));

  const torso = mesh(geo(0.6, 0.6, 0.32), mt.shirt, 0, 1.15, 0);

  const head = new THREE.Group(); head.position.set(0, 1.65, 0);
  const faceMats = [mt.skin, mt.skin, mt.skin, mt.skin, mt.skin, mt.face];
  head.add(new THREE.Mesh(geo(0.4, 0.4, 0.4), faceMats));
  addHat(head, sk);

  const mkArm = (x) => {
    const a = new THREE.Group(); a.position.set(x, 1.42, 0);
    a.add(mesh(geo(0.2, 0.55, 0.22), mt.shirt, 0, -0.27, 0));
    a.add(mesh(geo(0.18, 0.16, 0.2), mt.skin, 0, -0.62, 0));
    return a;
  };
  const armL = mkArm(-0.4), armR = mkArm(0.4);
  const knife = buildKnife();
  knife.position.set(0, -0.66, -0.06);
  armR.add(knife);

  body.add(legL, legR, torso, head, armL, armR);
  return { root, body, head, legL, legR, armL, armR, torso };
}

// o: {phase, speed, swing (0..1 lub <0 = brak), pitch, deadT (>=0 gdy martwy)}
export function animatePlayer(m, o) {
  const amp = Math.min(o.speed / 6, 1) * 0.9;
  const ph = o.phase;
  m.legL.rotation.x = Math.sin(ph) * amp;
  m.legR.rotation.x = -Math.sin(ph) * amp;
  m.armL.rotation.x = -Math.sin(ph) * amp * 0.8;
  let r = 0.55 + Math.sin(ph) * amp * 0.3;
  if (o.swing >= 0) r = 0.55 + Math.sin(o.swing * Math.PI) * 1.5;
  m.armR.rotation.x = r;
  m.head.rotation.x = Math.max(-0.8, Math.min(0.8, o.pitch * 0.7));
  if (o.deadT >= 0) {
    const t = Math.min(o.deadT * 3.5, 1);
    m.body.rotation.x = t * Math.PI / 2;      // przewraca się na plecy
    m.body.position.y = t * 0.12;
  } else {
    m.body.rotation.x = 0; m.body.position.y = 0;
  }
}

// Model noża w pierwszej osobie (doczepiany do kamery)
export function buildViewModel(idx) {
  const sk = SKINS[((idx % SKINS.length) + SKINS.length) % SKINS.length];
  const mt = skinMats(sk);
  const g = new THREE.Group();
  const forearm = mesh(geo(0.13, 0.13, 0.55), mt.shirt, 0, 0, 0.32);
  const hand = mesh(geo(0.11, 0.11, 0.14), mt.skin, 0, 0, -0.02);
  const knife = buildKnife();
  knife.position.set(0, 0.0, -0.08);
  g.add(forearm, hand, knife);
  g.traverse(o => {
    if (o.isMesh) {
      o.renderOrder = 20;
      o.material = o.material.clone();
      o.material.depthTest = false;
    }
  });
  g.position.set(0.3, -0.32, -0.55);
  g.rotation.set(0.12, 0.25, -0.1);
  return g;
}
