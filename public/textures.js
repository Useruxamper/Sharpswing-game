// Proceduralne tekstury w stylu gier z ~2004 roku (małe, bez filtrowania, "chrupiące" piksele)
import * as THREE from 'three';
import { mulberry32 } from './shared.js';

function mk(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function tex(c, repeat) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

function grain(ctx, w, h, amt, rng) {
  const id = ctx.getImageData(0, 0, w, h), d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * amt;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(id, 0, 0);
}

const cache = {};

export function wallTexture() {
  if (cache.wall) return cache.wall;
  const rng = mulberry32(11);
  const [c, x] = mk(64, 64);
  x.fillStyle = '#5e4c34';
  x.fillRect(0, 0, 64, 64);
  for (let r = 0; r < 8; r++) {
    const off = (r % 2) * 8;
    for (let b = -1; b < 5; b++) {
      const sh = Math.floor(150 + rng() * 55);
      x.fillStyle = `rgb(${sh},${Math.floor(sh * 0.82)},${Math.floor(sh * 0.58)})`;
      x.fillRect(b * 16 + off + 1, r * 8 + 1, 14, 6);
    }
  }
  grain(x, 64, 64, 36, rng);
  for (let i = 0; i < 18; i++) {
    x.fillStyle = 'rgba(40,28,12,0.28)';
    x.fillRect((rng() * 64) | 0, (rng() * 64) | 0, (1 + rng() * 6) | 0, 1);
  }
  return (cache.wall = tex(c, true));
}

export function floorTexture() {
  if (cache.floor) return cache.floor;
  const rng = mulberry32(23);
  const [c, x] = mk(64, 64);
  x.fillStyle = '#8b8068';
  x.fillRect(0, 0, 64, 64);
  for (let ty = 0; ty < 2; ty++) for (let tx = 0; tx < 2; tx++) {
    const sh = Math.floor(-14 + rng() * 28);
    x.fillStyle = `rgb(${139 + sh},${128 + sh},${104 + sh})`;
    x.fillRect(tx * 32 + 1, ty * 32 + 1, 30, 30);
  }
  grain(x, 64, 64, 30, rng);
  for (let i = 0; i < 40; i++) {
    x.fillStyle = rng() < 0.5 ? 'rgba(60,50,35,0.5)' : 'rgba(190,175,140,0.4)';
    x.fillRect((rng() * 64) | 0, (rng() * 64) | 0, 1 + ((rng() * 2) | 0), 1);
  }
  return (cache.floor = tex(c, true));
}

export function medkitTexture() {
  if (cache.med) return cache.med;
  const [c, x] = mk(32, 32);
  x.fillStyle = '#e8e8e2'; x.fillRect(0, 0, 32, 32);
  x.fillStyle = '#9a9a94'; x.fillRect(0, 0, 32, 2); x.fillRect(0, 30, 32, 2); x.fillRect(0, 0, 2, 32); x.fillRect(30, 0, 2, 32);
  x.fillStyle = '#c42020'; x.fillRect(12, 6, 8, 20); x.fillRect(6, 12, 20, 8);
  grain(x, 32, 32, 14, mulberry32(5));
  return (cache.med = tex(c, false));
}

export function skyTexture() {
  if (cache.sky) return cache.sky;
  const [c, x] = mk(4, 128);
  const g = x.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, '#4d78ad');
  g.addColorStop(0.55, '#9db8cf');
  g.addColorStop(0.8, '#e0d3a8');
  g.addColorStop(1, '#c9b78a');
  x.fillStyle = g; x.fillRect(0, 0, 4, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return (cache.sky = t);
}

const fabricCache = new Map();
export function fabricTexture(color) {
  if (fabricCache.has(color)) return fabricCache.get(color);
  const [c, x] = mk(16, 16);
  x.fillStyle = color; x.fillRect(0, 0, 16, 16);
  grain(x, 16, 16, 26, mulberry32(color.length * 77 + color.charCodeAt(1)));
  const t = tex(c, false);
  fabricCache.set(color, t);
  return t;
}

const faceCache = new Map();
export function faceTexture(skin) {
  if (faceCache.has(skin)) return faceCache.get(skin);
  const [c, x] = mk(16, 16);
  x.fillStyle = skin; x.fillRect(0, 0, 16, 16);
  grain(x, 16, 16, 18, mulberry32(9));
  x.fillStyle = '#ffffff'; x.fillRect(3, 6, 4, 3); x.fillRect(9, 6, 4, 3);
  x.fillStyle = '#1a1208'; x.fillRect(5, 6, 2, 3); x.fillRect(9, 6, 2, 3);
  x.fillStyle = '#6b3b2a'; x.fillRect(5, 11, 6, 1);
  const t = tex(c, false);
  faceCache.set(skin, t);
  return t;
}

export function makeNameSprite(text) {
  const [c, x] = mk(256, 40);
  x.font = 'bold 26px Tahoma, Verdana, sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.lineWidth = 5; x.strokeStyle = 'rgba(0,0,0,0.85)';
  x.strokeText(text, 128, 21);
  x.fillStyle = '#ffe9a8';
  x.fillText(text, 128, 21);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, fog: false });
  const s = new THREE.Sprite(mat);
  s.scale.set(2.2, 0.34, 1);
  return s;
}
