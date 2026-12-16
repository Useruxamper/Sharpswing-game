// Proste dźwięki syntezowane w locie (bez plików audio)
let ctx = null, master = null, volume = 0.6, noiseBuf = null;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    const len = ctx.sampleRate;
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  } catch { ctx = null; }
}

export function setVolume(v) { volume = v; if (master) master.gain.value = v; }

function tone(f, dur, o = {}) {
  if (!ctx) return;
  const { type = 'square', gain = 0.15, to = null, delay = 0 } = o;
  const t = ctx.currentTime + delay;
  const osc = ctx.createOscillator(), g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f, t);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g); g.connect(master);
  osc.start(t); osc.stop(t + dur + 0.03);
}

function noise(dur, o = {}) {
  if (!ctx) return;
  const { gain = 0.2, f = 1000, to = null, q = 1, type = 'bandpass', delay = 0 } = o;
  const t = ctx.currentTime + delay;
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const flt = ctx.createBiquadFilter(); flt.type = type; flt.Q.value = q;
  flt.frequency.setValueAtTime(f, t);
  if (to) flt.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(flt); flt.connect(g); g.connect(master);
  src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.03);
}

export const sfx = {
  swing: (v = 1) => noise(0.22, { gain: 0.2 * v, f: 500, to: 2600, q: 0.8 }),
  hit: (v = 1) => { noise(0.12, { gain: 0.35 * v, f: 400, type: 'lowpass' }); tone(120, 0.14, { type: 'sawtooth', gain: 0.22 * v, to: 50 }); },
  head: (v = 1) => { noise(0.14, { gain: 0.4 * v, f: 700, type: 'lowpass' }); tone(220, 0.16, { type: 'square', gain: 0.2 * v, to: 70 }); tone(900, 0.06, { type: 'triangle', gain: 0.12 * v }); },
  hurt: () => { tone(160, 0.25, { type: 'sawtooth', gain: 0.25, to: 60 }); noise(0.18, { gain: 0.25, f: 300, type: 'lowpass' }); },
  step: () => noise(0.06, { gain: 0.06, f: 220, type: 'lowpass' }),
  pickup: () => { tone(660, 0.09, { type: 'square', gain: 0.1 }); tone(990, 0.12, { type: 'square', gain: 0.1, delay: 0.08 }); },
  heal: () => { tone(440, 0.4, { type: 'sine', gain: 0.18, to: 880 }); tone(660, 0.4, { type: 'sine', gain: 0.12, to: 1320, delay: 0.1 }); },
  healStart: () => tone(300, 0.25, { type: 'sine', gain: 0.1, to: 500 }),
  death: () => { tone(300, 0.7, { type: 'sawtooth', gain: 0.25, to: 40 }); noise(0.5, { gain: 0.2, f: 600, to: 80, type: 'lowpass' }); },
  kill: () => { tone(520, 0.1, { type: 'square', gain: 0.12 }); tone(780, 0.16, { type: 'square', gain: 0.12, delay: 0.09 }); },
  win: () => { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, { type: 'square', gain: 0.14, delay: i * 0.13 })); },
  click: () => tone(700, 0.04, { type: 'square', gain: 0.07 }),
  tick: () => tone(520, 0.07, { type: 'square', gain: 0.1 }),
  go: () => { tone(700, 0.25, { type: 'square', gain: 0.14 }); tone(1050, 0.3, { type: 'square', gain: 0.14, delay: 0.1 }); },
};
