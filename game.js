// Say It With Me — an interactive talking game.
// Plain script, no build step. Scenes are drawn on a canvas; flow is written as async "scripts".
{
'use strict';

// ------------------------------------------------------------------ basics
const cv = document.getElementById('c'), ctx = cv.getContext('2d');
const $ = id => document.getElementById(id);
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const backOut = x => { x = clamp(x, 0, 1); const c = 1.9; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let W = 1600, H = 900, DPR = 1, scale = 1, offY = 0, now = 0;
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  const w = innerWidth, h = innerHeight;
  H = 900;
  if (w / h >= 4 / 3) { W = H * w / h; scale = h / H; offY = 0; }
  else { W = 1200; scale = w / W; offY = (h - H * scale) / 2; }   // tall screens: fit, never crop
  cv.width = Math.round(w * DPR); cv.height = Math.round(h * DPR);
}
addEventListener('resize', resize); resize();

const opts = { wait: 9, music: 0.5, move: true };
try { Object.assign(opts, JSON.parse(localStorage.getItem('sayit-opts') || '{}')); } catch (e) {}
let totalStars = 0;
try { totalStars = +(localStorage.getItem('sayit-stars') || 0); } catch (e) {}
const saveStars = () => { try { localStorage.setItem('sayit-stars', totalStars); } catch (e) {} };
$('starn').textContent = totalStars;

// ------------------------------------------------------------------ images
const IMG = {};
const cp = e => [...e].map(c => c.codePointAt(0)).filter(c => c !== 0xfe0f).map(c => c.toString(16)).join('-');
function img(src) {
  if (!IMG[src]) { const i = new Image(); i.src = src; IMG[src] = i; }
  return IMG[src];
}
const em = e => img('assets/em/' + cp(e) + '.png');
const planetSheet = k => img('assets/planets/p' + k + '.webp');

// ------------------------------------------------------------------ audio
let AC = null, master, musicGain, musicFilter, voiceGain, sfxGain, musicSrc = null;
const BUF = {};
function audioInit() {
  if (AC) return;
  AC = new (window.AudioContext || window.webkitAudioContext)();
  master = AC.createGain(); master.connect(AC.destination);
  musicFilter = AC.createBiquadFilter(); musicFilter.type = 'lowpass'; musicFilter.frequency.value = 18000;
  musicGain = AC.createGain(); musicGain.gain.value = 0; musicGain.connect(musicFilter); musicFilter.connect(master);
  voiceGain = AC.createGain(); voiceGain.gain.value = 1.0; voiceGain.connect(master);
  sfxGain = AC.createGain(); sfxGain.gain.value = 0.55; sfxGain.connect(master);
}
const BIN = {};
function loadClip(c) {
  if (!c.b) return load('assets/' + c.f);
  const key = c.b + '#' + c.o;
  if (BUF[key]) return BUF[key];
  if (!BIN[c.b]) BIN[c.b] = fetch('assets/' + c.b).then(r => r.arrayBuffer());
  BUF[key] = BIN[c.b].then(buf => AC.decodeAudioData(buf.slice(c.o, c.o + c.l))).catch(() => null);
  return BUF[key];
}
async function load(url) {
  if (BUF[url]) return BUF[url];
  BUF[url] = fetch(url).then(r => r.arrayBuffer()).then(b => AC.decodeAudioData(b)).catch(() => null);
  return BUF[url];
}
let musicLevel = 'normal';
function setMusic(level) {
  musicLevel = level;
  if (!AC) return;
  const base = +opts.music;
  const v = { normal: base, duck: base * 0.35, listen: base * 0.12, party: Math.min(1, base * 1.5), off: 0 }[level];
  musicGain.gain.setTargetAtTime(v, AC.currentTime, 0.15);
  musicFilter.frequency.setTargetAtTime(level === 'listen' ? 900 : 18000, AC.currentTime, 0.2);
}
async function playMusic(id) {
  if (musicSrc) { try { musicSrc.stop(); } catch (e) {} musicSrc = null; }
  const b = await load('assets/music/' + id + '.mp3'); if (!b) return;
  musicSrc = AC.createBufferSource(); musicSrc.buffer = b; musicSrc.loop = true; musicSrc.connect(musicGain); musicSrc.start();
  setMusic('normal');
}
async function sfx(name, vol = 1, rate = 1) {
  if (!AC) return;
  const b = await load('assets/sfx/' + name + '.mp3'); if (!b) return;
  const s = AC.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
  const g = AC.createGain(); g.gain.value = vol; s.connect(g); g.connect(sfxGain); s.start();
}
// voice: plays a clip, shows the subtitle, marks who is talking. Resolves when finished.
let talking = null, voiceEnd = 0;
async function vo(clip, who = 'n', word = null) {
  if (!clip) return;
  const b = await loadClip(clip);
  showSub(clip.t, who, word);
  talking = who;
  setMusic(musicLevel === 'party' ? 'party' : 'duck');
  if (b) {
    await new Promise(res => {
      const s = AC.createBufferSource(); s.buffer = b; s.connect(voiceGain); s.onended = res; s.start();
      voiceEnd = performance.now() + b.duration * 1000;
    });
  } else await sleep(1200);
  talking = null;
  if (musicLevel === 'duck') setMusic('normal');
}
function preloadWorld(w) {
  const clips = [...w.intro, w.go, ...w.finale, w.finaleSay, w.finaleWordVo];
  for (const it of w.items) { const v = it.vo; clips.push(v.guess, v.reveal, v.say, v.name, v.fact, v.tap, v.say2, v.word, ...v.story); }
  return Promise.all(clips.map(loadClip));
}

// ------------------------------------------------------------------ subtitles
const sub = $('sub');
function esc(s) { return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
let subTimer = null;
function showSub(text, who, word) {
  let h = esc(text);
  if (word) { const re = new RegExp('(' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i'); h = h.replace(re, '<span class="w">$1</span>'); }
  const name = who === 'b' && G.world ? `<span class="who">${esc(G.world.buddyName)}</span>` : '';
  sub.innerHTML = name + h; sub.classList.add('on');
  clearTimeout(subTimer); subTimer = setTimeout(() => sub.classList.remove('on'), Math.max(2500, text.length * 90));
}
function hideSub() { sub.classList.remove('on'); }

// ------------------------------------------------------------------ actors
// An actor: {kind:'em'|'planet', e, x, y, s (size px), rot, sx, sy, alpha, sil (silhouette 0..1), shadow, z, tap}
let actors = [];
const A = (o) => { const a = Object.assign({ x: 0, y: 0, s: 200, rot: 0, sx: 1, sy: 1, alpha: 1, sil: 0, shadow: true, z: 0, bob: 0, ox: 0, oy: 0, tx: 0 }, o); actors.push(a); return a; };
const remove = a => { actors = actors.filter(b => b !== a); };
let tweens = [];
function tween(obj, to, ms, ez = ease) {
  return new Promise(res => {
    const from = {}; for (const k in to) from[k] = obj[k];
    tweens.push({ obj, from, to, t0: now, ms, ez, res });
  });
}
function runTweens() {
  tweens = tweens.filter(t => {
    const p = clamp((now - t.t0) / t.ms, 0, 1), e = t.ez(p);
    for (const k in t.to) t.obj[k] = t.from[k] + (t.to[k] - t.from[k]) * e;
    if (p >= 1) { t.res(); return false; }
    return true;
  });
}
// ------------------------------------------------------------------ particles
let parts = [];
function burst(x, y, n = 24, kind = 'confetti', opt = {}) {
  for (let i = 0; i < n; i++) {
    const a = rnd(0, Math.PI * 2), sp = rnd(opt.min || 250, opt.max || 650);
    parts.push({ kind, x, y, vx: Math.cos(a) * sp * (opt.spread || 1), vy: Math.sin(a) * sp - (opt.up || 250), g: opt.g ?? 900,
      life: rnd(0.9, 1.6) * (opt.life || 1), t: 0, r: rnd(8, 18) * (opt.size || 1), rot: rnd(0, 6), vr: rnd(-8, 8),
      c: opt.color || pick(['#ff4f8b', '#ffd34d', '#4fc3ff', '#6dff8a', '#b07cff', '#ff8a3d']), e: opt.e });
  }
}
function drawParts(dt) {
  parts = parts.filter(p => {
    p.t += dt; p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
    const al = clamp(1 - p.t / p.life, 0, 1); if (al <= 0) return false;
    ctx.save(); ctx.globalAlpha = al; ctx.translate(p.x, p.y); ctx.rotate(p.rot);
    if (p.kind === 'confetti') { ctx.fillStyle = p.c; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); }
    else if (p.kind === 'star') { starPath(0, 0, p.r, p.r * 0.45); ctx.fillStyle = p.c; ctx.fill(); }
    else if (p.kind === 'drop') { ctx.fillStyle = p.c; ctx.beginPath(); ctx.ellipse(0, 0, p.r * 0.5, p.r * 0.8, 0, 0, 7); ctx.fill(); }
    else if (p.kind === 'puff') { ctx.fillStyle = p.c; ctx.globalAlpha = al * 0.6; ctx.beginPath(); ctx.arc(0, 0, p.r * (1 + p.t * 2), 0, 7); ctx.fill(); }
    else if (p.kind === 'em') { const im = em(p.e); if (im.complete) ctx.drawImage(im, -p.r, -p.r, p.r * 2, p.r * 2); }
    ctx.restore(); return true;
  });
}
function starPath(x, y, R, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.closePath();
}
let shake = 0;

// ------------------------------------------------------------------ worlds (backgrounds)
const THEMES = {
  space: { sky: ['#05041a', '#1a0f45', '#3a1a5e'], ground: null, props: [['🌙', .12, .2, 120, .9], ['🛸', .85, .22, 90, .8], ['🪐', .7, .12, 70, .5]], hide: ['☁️', '🌙', '🛸'], deco: 'stars' },
  farm: { sky: ['#4fb3ff', '#8fd3ff', '#d4f0ff'], ground: ['#7fd162', '#4ea83a'], props: [['☀️', .88, .13, 150, 1], ['🏡', .78, .52, 190, 1], ['🌳', .08, .5, 200, 1], ['🌳', .95, .55, 160, .9], ['🌾', .62, .62, 90, 1], ['🌷', .3, .9, 70, 1], ['🌻', .9, .9, 90, 1]], hide: ['🌳', '🌾', '🏡'], deco: 'clouds' },
  ocean: { sky: ['#0b8bd1', '#06508f', '#032a5c'], ground: ['#f3d79a', '#d9b56c'], props: [['🪸', .1, .8, 170, 1], ['🪸', .92, .82, 150, 1], ['🐚', .75, .92, 70, 1], ['🪨', .35, .88, 90, 1], ['🌿', .55, .82, 110, 1]], hide: ['🪸', '🪨', '🐚'], deco: 'bubbles' },
  road: { sky: ['#5cc0ff', '#a6e1ff', '#e6f7ff'], ground: ['#6dc95a', '#3f9a34'], props: [['☀️', .1, .14, 140, 1], ['🌲', .06, .52, 170, 1], ['🌳', .92, .52, 170, 1], ['🏁', .85, .63, 110, 1], ['🌲', .22, .5, 110, .8]], hide: ['🌲', '🌳', '🪨'], deco: 'road' },
  jungle: { sky: ['#5fd38a', '#2b8f5b', '#14543a'], ground: ['#4f9a3a', '#2e6b24'], props: [['🌴', .06, .5, 260, 1], ['🌴', .95, .48, 240, 1], ['🌿', .2, .88, 140, 1], ['🍄', .8, .9, 80, 1], ['🌿', .68, .9, 120, 1], ['🌺', .4, .95, 60, 1]], hide: ['🌿', '🌴', '🍄'], deco: 'leaves' },
  dino: { sky: ['#ffb36b', '#ff7a6b', '#7a3b8f'], ground: ['#c9925a', '#8f5e33'], props: [['🌋', .82, .42, 300, 1], ['🌴', .08, .5, 230, 1], ['🌵', .62, .62, 110, 1], ['🦴', .3, .93, 80, 1], ['🪨', .9, .88, 110, 1]], hide: ['🪨', '🌵', '🌴'], deco: 'embers' },
  fruit: { sky: ['#ffe2c4', '#ffc9b0', '#ffb3a6'], ground: null, props: [['🪴', .07, .55, 150, 1], ['🧺', .92, .6, 150, 1]], hide: ['🧺', '🧺', '🧺'], deco: 'kitchen' },
};
const stars = Array.from({ length: 260 }, () => ({ x: Math.random(), y: Math.random(), r: rnd(0.6, 2.4), p: rnd(0, 6) }));
const floaters = Array.from({ length: 40 }, () => ({ x: Math.random(), y: Math.random(), z: rnd(0.3, 1), p: rnd(0, 6) }));
let roadScroll = 0, camZoom = 1, camTarget = 1;
function drawWorld(theme, t) {
  const th = THEMES[theme];
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, th.sky[0]); g.addColorStop(0.55, th.sky[1]); g.addColorStop(1, th.sky[2]);
  ctx.fillStyle = g; ctx.fillRect(-50, -50, W + 100, H + 100);
  // far details
  if (th.deco === 'stars') {
    for (const s of stars) { ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t * 2 + s.p); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s.x * W, s.y * H, s.r, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
    for (const [x, y, r, c] of [[.25, .3, 380, '#7a3cff33'], [.75, .65, 420, '#ff3cb422'], [.5, .9, 500, '#3c9cff22']]) {
      const rg = ctx.createRadialGradient(x * W, y * H, 0, x * W, y * H, r); rg.addColorStop(0, c); rg.addColorStop(1, '#0000'); ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
    }
  }
  if (th.deco === 'clouds' || th.deco === 'road') {
    for (let i = 0; i < 5; i++) { const f = floaters[i]; const x = ((f.x * W + t * 18 * f.z) % (W + 300)) - 150; drawEm('☁️', x, 90 + f.y * 170, 110 + 90 * f.z, 0, 0.95); }
  }
  if (th.deco === 'ocean' || theme === 'ocean') {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 6; i++) { const x = W * (0.1 + i * 0.17) + Math.sin(t * 0.3 + i) * 60; ctx.fillStyle = '#ffffff0d';
      ctx.beginPath(); ctx.moveTo(x - 40, -10); ctx.lineTo(x + 40, -10); ctx.lineTo(x + 220, H); ctx.lineTo(x + 60, H); ctx.fill(); }
    ctx.restore();
  }
  if (th.deco === 'kitchen') {
    ctx.fillStyle = '#ffffff55'; for (let x = 0; x < W; x += 120) for (let y = 0; y < 560; y += 120) { ctx.beginPath(); ctx.roundRect(x + 8, y + 8, 104, 104, 14); ctx.fill(); }
    // window with sun
    ctx.fillStyle = '#bfe8ff'; ctx.beginPath(); ctx.roundRect(W * 0.62, 70, 330, 250, 20); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 14; ctx.stroke(); ctx.beginPath(); ctx.moveTo(W * 0.62 + 165, 70); ctx.lineTo(W * 0.62 + 165, 320); ctx.moveTo(W * 0.62, 195); ctx.lineTo(W * 0.62 + 330, 195); ctx.stroke();
    drawEm('☀️', W * 0.62 + 250, 140, 90, t * 0.2, 1);
    // table with checked cloth
    const ty = 610; ctx.fillStyle = '#fff'; ctx.fillRect(0, ty, W, H - ty);
    ctx.fillStyle = '#ff5a6e'; for (let x = 0; x < W; x += 60) for (let y = ty; y < H; y += 60) if (((x + y - ty) / 60) % 2 === 0) ctx.fillRect(x, y, 60, 60);
    ctx.fillStyle = '#0000001a'; ctx.fillRect(0, ty, W, 14);
  }
  // ground hills
  if (th.ground) {
    for (let layer = 0; layer < 2; layer++) {
      const gy = layer ? 640 : 560, amp = layer ? 25 : 40;
      const gg = ctx.createLinearGradient(0, gy - 60, 0, H);
      gg.addColorStop(0, layer ? th.ground[0] : shade(th.ground[0], -0.12)); gg.addColorStop(1, th.ground[1]);
      ctx.fillStyle = gg; ctx.beginPath(); ctx.moveTo(-10, H);
      for (let x = -10; x <= W + 20; x += 40) ctx.lineTo(x, gy + Math.sin(x / 260 + layer * 2) * amp + Math.sin(x / 90) * 6 * layer);
      ctx.lineTo(W + 20, H); ctx.fill();
    }
  }
  if (th.deco === 'road') {
    ctx.fillStyle = '#5b5f6b'; ctx.fillRect(0, 700, W, 140); ctx.fillStyle = '#4a4e59'; ctx.fillRect(0, 700, W, 10);
    ctx.fillStyle = '#fff'; roadScroll = (roadScroll + 4) % 160; for (let x = -roadScroll; x < W; x += 160) ctx.fillRect(x, 765, 80, 10);
  }
  // props (behind actors)
  for (const [e, x, y, s, a] of th.props) {
    const sway = (e === '🌴' || e === '🌳' || e === '🌿' || e === '🪸') ? Math.sin(t * 1.2 + x * 9) * 0.04 : 0;
    drawEm(e, x * W, y * H, s, sway, a, e === '☀️' ? 0 : 1);
  }
  if (theme === 'dino') { // volcano smoke
    for (let i = 0; i < 4; i++) { const p = (t * 0.25 + i / 4) % 1; ctx.globalAlpha = 0.5 * (1 - p); ctx.fillStyle = '#8a7d8f'; ctx.beginPath(); ctx.arc(W * 0.82 + Math.sin(p * 6 + i) * 20, H * 0.42 - 130 - p * 220, 30 + p * 70, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
  }
}
function drawFront(theme, t) {
  const th = THEMES[theme];
  if (th.deco === 'bubbles' || theme === 'ocean') {
    for (const f of floaters) { const y = ((f.y * H - t * 60 * f.z) % (H + 60) + H + 60) % (H + 60) - 30, x = f.x * W + Math.sin(t * 1.5 + f.p) * 14, r = 4 + 10 * f.z;
      ctx.strokeStyle = '#dff6ffaa'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke(); ctx.fillStyle = '#ffffff55'; ctx.beginPath(); ctx.arc(x - r * .3, y - r * .3, r * .25, 0, 7); ctx.fill(); }
  }
  if (th.deco === 'leaves') for (const f of floaters.slice(0, 14)) { const x = ((f.x * W + t * 30 * f.z) % W), y = ((f.y * H + t * 45 * f.z) % H); drawEm('🍃', x, y, 30 + 20 * f.z, t + f.p, 0.85, 0); }
  if (th.deco === 'embers') for (const f of floaters) { const x = (f.x * W + Math.sin(t + f.p) * 20), y = ((f.y * H - t * 40 * f.z) % H + H) % H; ctx.fillStyle = `rgba(255,${180 + 60 * f.z | 0},120,${0.4 + 0.4 * f.z})`; ctx.beginPath(); ctx.arc(x, y, 2 + 3 * f.z, 0, 7); ctx.fill(); }
  // vignette + warm light
  const vg = ctx.createRadialGradient(W / 2, H * 0.45, H * 0.35, W / 2, H * 0.5, H * 1.05);
  vg.addColorStop(0, '#0000'); vg.addColorStop(1, '#0000004d'); ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
}
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = n >> 8 & 255, b = n & 255;
  r = clamp(r + 255 * f, 0, 255) | 0; g = clamp(g + 255 * f, 0, 255) | 0; b = clamp(b + 255 * f, 0, 255) | 0;
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}
function drawEm(e, x, y, s, rot = 0, alpha = 1, shadow = 0) {
  const im = em(e); if (!im.complete || !im.naturalWidth) return;
  ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x, y); ctx.rotate(rot);
  if (shadow) { ctx.shadowColor = '#0004'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 10; }
  ctx.drawImage(im, -s / 2, -s / 2, s, s); ctx.restore();
}
// silhouette cache
const SIL = {};
function silhouette(im, key) {
  if (SIL[key]) return SIL[key];
  const c = document.createElement('canvas'); c.width = im.naturalWidth || 256; c.height = im.naturalHeight || 256;
  const x = c.getContext('2d'); x.drawImage(im, 0, 0, c.width, c.height); x.globalCompositeOperation = 'source-in'; x.fillStyle = '#1d1440'; x.fillRect(0, 0, c.width, c.height);
  return (SIL[key] = c);
}
function drawActor(a, t) {
  if (a.alpha <= 0.01 || a.s < 2) return;
  const bob = a.bob ? Math.sin(t * a.bob) * 6 : 0;
  const talkSq = a.talk && talking === a.talk ? Math.sin(t * 22) * 0.06 : 0;
  const x = a.x + a.ox, y = a.y + a.oy + bob;
  if (a.shadow && a.y > 300) { // soft ground shadow
    const lift = clamp(-a.oy / 300, 0, 0.8);
    ctx.save(); ctx.globalAlpha = 0.28 * a.alpha * (1 - lift); ctx.fillStyle = '#000';
    ctx.beginPath(); ctx.ellipse(a.x + a.ox, a.y + a.s * 0.46, a.s * 0.38 * (1 - lift * 0.5), a.s * 0.08, 0, 0, 7); ctx.filter = 'blur(6px)'; ctx.fill(); ctx.restore();
  }
  ctx.save(); ctx.globalAlpha = a.alpha; ctx.translate(x, y + a.s * 0.45); ctx.rotate(a.rot);
  ctx.scale(a.sx * (1 - talkSq), a.sy * (1 + talkSq)); ctx.translate(0, -a.s * 0.45);
  if (a.flip) ctx.scale(-1, 1);
  if (a.kind === 'planet') drawPlanet(a, t);
  else {
    const im = em(a.e);
    if (im.complete && im.naturalWidth) {
      ctx.drawImage(im, -a.s / 2, -a.s / 2, a.s, a.s);
      if (a.sil > 0) { ctx.globalAlpha = a.alpha * a.sil; ctx.drawImage(silhouette(im, a.e), -a.s / 2, -a.s / 2, a.s, a.s); }
    }
  }
  ctx.restore();
  if (a.glow) { // sparkle ring while waiting for a tap
    ctx.save(); ctx.globalAlpha = 0.5 + 0.3 * Math.sin(t * 6); ctx.strokeStyle = '#fff6a8'; ctx.lineWidth = 6; ctx.setLineDash([14, 14]); ctx.lineDashOffset = -t * 40;
    ctx.beginPath(); ctx.arc(x, y, a.s * 0.62, 0, 7); ctx.stroke(); ctx.restore();
  }
}
function drawPlanet(a, t) {
  const sh = planetSheet(a.planet), R = a.s / 2;
  const glow = ctx.createRadialGradient(0, 0, R * 0.8, 0, 0, R * 1.35);
  glow.addColorStop(0, `rgba(${a.color.join(',')},0.55)`); glow.addColorStop(1, `rgba(${a.color.join(',')},0)`);
  const rings = a.planet === 5;
  if (rings) ringArc(R, true);
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0, R * 1.35, 0, 7); ctx.fill();
  if (sh.complete && sh.naturalWidth) {
    const f = Math.floor(t * 12) % 48, sx = (f % 8) * 256, sy = Math.floor(f / 8) * 256;
    ctx.drawImage(sh, sx, sy, 256, 256, -R, -R, 2 * R, 2 * R);
    if (a.sil > 0) { ctx.globalAlpha *= a.sil; ctx.fillStyle = '#1d1440'; ctx.beginPath(); ctx.arc(0, 0, R * 0.99, 0, 7); ctx.fill(); }
  }
  if (rings) ringArc(R, false);
}
function ringArc(R, back) {
  ctx.save(); ctx.rotate(-0.18);
  for (const [k, w, al] of [[1.45, .07, .55], [1.7, .11, .75], [1.95, .05, .45]]) {
    ctx.strokeStyle = `rgba(232,208,160,${al})`; ctx.lineWidth = R * w;
    ctx.beginPath(); ctx.ellipse(0, 0, R * k, R * k * 0.28, 0, back ? Math.PI : 0, back ? 2 * Math.PI : Math.PI); ctx.stroke();
  }
  ctx.restore();
}

// ------------------------------------------------------------------ game state & loop
const G = { scene: 'loading', world: null, items: [], collected: [], stars: 0, tapHandlers: [] };
let last = performance.now();
function frame(ts) {
  const dt = Math.min(0.05, (ts - last) / 1000); last = ts; now = ts;
  runTweens();
  const t = ts / 1000;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#120b33'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(DPR * scale, 0, 0, DPR * scale, 0, DPR * offY);
  ctx.clearRect(0, 0, W, H);
  camZoom += (camTarget - camZoom) * Math.min(1, dt * 3);
  ctx.save();
  if (shake > 0) { ctx.translate(rnd(-shake, shake), rnd(-shake, shake)); shake *= 0.9; if (shake < 0.5) shake = 0; }
  ctx.translate(W / 2, H / 2); ctx.scale(camZoom, camZoom); ctx.translate(-W / 2, -H / 2);
  if (G.scene === 'home') drawHome(t);
  else if (G.world) {
    drawWorld(G.world.theme, t);
    for (const a of [...actors].sort((p, q) => p.z - q.z)) drawActor(a, t);
    drawShelf(t);
    drawParts(dt);
    if (G.big) drawBig(t);
    drawFront(G.world.theme, t);
  }
  ctx.restore();
  if (G.scene === 'loading') { ctx.fillStyle = '#120b33'; ctx.fillRect(0, 0, W, H); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Big centred text (countdown numbers etc.)
function drawBig(t) {
  const b = G.big, p = backOut((now - b.t0) / 350);
  ctx.save(); ctx.translate(b.x || W / 2, b.y || H * 0.42); ctx.scale(p, p);
  ctx.font = `800 ${b.size || 260}px "Baloo 2", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 18; ctx.strokeStyle = '#2a1d5c'; ctx.strokeText(b.text, 0, 0); ctx.fillStyle = b.color || '#fff'; ctx.fillText(b.text, 0, 0);
  ctx.restore();
}
// Collection shelf: who we've found so far, and dark shapes of who's left
function drawShelf(t) {
  const n = G.items.length; if (!n) return;
  const gap = 110, x0 = W / 2 - gap * (n - 1) / 2, y = 835;
  ctx.save(); ctx.fillStyle = '#00000055'; ctx.beginPath(); ctx.roundRect(x0 - 75, y - 52, gap * (n - 1) + 150, 104, 52); ctx.fill(); ctx.restore();
  G.items.forEach((it, i) => {
    const got = G.collected.includes(i), x = x0 + i * gap, s = 84;
    ctx.save(); ctx.translate(x, y + (got ? Math.sin(t * 4 + i) * 4 : 0));
    if (it.planet !== undefined) {
      const sh = planetSheet(it.planet);
      if (sh.complete) { const f = Math.floor(t * 12 + i * 5) % 48; ctx.globalAlpha = got ? 1 : 0.9; ctx.drawImage(sh, (f % 8) * 256, Math.floor(f / 8) * 256, 256, 256, -s * .4, -s * .4, s * .8, s * .8);
        if (!got) { ctx.fillStyle = '#1d1440'; ctx.beginPath(); ctx.arc(0, 0, s * .4, 0, 7); ctx.fill(); } }
    } else {
      const im = em(it.emoji);
      if (im.complete && im.naturalWidth) ctx.drawImage(got ? im : silhouette(im, it.emoji), -s / 2, -s / 2, s, s);
    }
    if (!got) { ctx.font = '800 40px "Baloo 2"'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffffffcc'; ctx.fillText('?', 0, 4); }
    ctx.restore();
  });
}

// ------------------------------------------------------------------ input
function toWorld(ev) { return { x: ev.clientX / scale, y: (ev.clientY - offY) / scale }; }
let tapWaiters = [];   // {test(pt)->bool, res}
cv.addEventListener('pointerdown', ev => {
  audioInit(); if (AC.state === 'suspended') AC.resume();
  const p = toWorld(ev);
  // account for camera zoom
  p.x = (p.x - W / 2) / camZoom + W / 2; p.y = (p.y - H / 2) / camZoom + H / 2;
  for (const w of [...tapWaiters]) if (w.test(p)) { w.res(p); }
  burst(p.x, p.y, 6, 'star', { min: 60, max: 180, up: 40, g: 200, size: 0.7, life: 0.6 });
});
function hit(a, p, pad = 1) { return Math.hypot(p.x - (a.x + a.ox), p.y - (a.y + a.oy)) < a.s * 0.55 * pad; }
function waitTap(test) { return new Promise(res => { const w = { test, res: p => { tapWaiters = tapWaiters.filter(x => x !== w); res(p); } }; tapWaiters.push(w); }); }
function onTap(test, fn) { const w = { test, res: fn }; tapWaiters.push(w); return () => { tapWaiters = tapWaiters.filter(x => x !== w); }; }
function anyTapOrTimeout(test, ms) { return Promise.race([waitTap(test), sleep(ms).then(() => null)]); }

// ------------------------------------------------------------------ speech
const mic = $('mic'), heard = $('heard'), said = $('said');
let listening = false, listenCb = null, denied = false;
// Speech providers, best first:
//  1. native iPad app bridge (on-device recognition, hands-free: listens by itself after each prompt)
//  2. Claude dictation (Chrome / artifact page: tap the mic)
//  3. none: the big button means "I said it!"
let dict = null, dictReady = false, handsFree = false;
const nativeSpeech = window.webkit?.messageHandlers?.speech;
if (nativeSpeech) {
  handsFree = true;
  const subs = { partial: [], final: [], state: [], voice: [] };
  window.__speech = { emit(m) {
    if (typeof m === 'string') m = JSON.parse(m);
    if (m.type === 'error' && /denied|not_granted|restricted/.test(m.message || '')) { denied = true; updateMicNote(); }
    (subs[m.type] || []).forEach(f => f(m));
  } };
  dict = {
    native: true,
    start: hints => { nativeSpeech.postMessage({ cmd: 'start', hints: hints || [] }); return Promise.resolve(); },
    stop: () => { nativeSpeech.postMessage({ cmd: 'stop' }); return Promise.resolve(); },
    onPartial: f => subs.partial.push(f), onFinal: f => subs.final.push(f),
    onState: f => subs.state.push(f), onVoice: f => subs.voice.push(f),
  };
}
let voiceCb = null;
window.__dbg = { get dict() { return dict; } };
(async () => {
  if (!dict) { try { dict = window.claude?.use ? await window.claude.use('dictation') : null; } catch (e) { dict = null; } }
  // Home-screen app / any browser with a mic: listen hands-free for his voice (any sound he makes counts as a try).
  // The mic is opened only while it is his turn, then closed again so the game sounds stay loud.
  if (!dict && navigator.mediaDevices?.getUserMedia) {
    const subs = { partial: [], final: [], state: [], voice: [] };
    const fire = (k, v) => subs[k].forEach(f => f(v));
    let stream = null, src = null, an = null, poll = null, gen = 0;
    const close = () => { clearInterval(poll); poll = null; try { src && src.disconnect(); } catch (e) {} src = an = null; if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; };
    handsFree = true;
    dict = {
      async start() {
        close(); const my = ++gen;
        let st;
        try { st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } }); }
        catch (e) { if (my === gen) { denied = true; handsFree = false; updateMicNote(); } return; }
        if (my !== gen) { st.getTracks().forEach(t => t.stop()); return; }
        audioInit(); if (AC.state === 'suspended') AC.resume();
        stream = st; src = AC.createMediaStreamSource(st); an = AC.createAnalyser(); an.fftSize = 1024; src.connect(an);
        const buf = new Float32Array(an.fftSize); let n = 0, floor = 0, loud = 0, cool = 0;
        fire('state', { state: 'listening' });
        poll = setInterval(() => {
          if (!an) return;
          an.getFloatTimeDomainData(buf); let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          const rms = Math.sqrt(sum / buf.length);
          if (++n <= 6) { floor = n === 1 ? rms : floor * 0.7 + rms * 0.3; return; }   // learn the room (~0.25 s)
          const thr = Math.max(0.012, floor * 3.5);
          if (rms < thr) { floor = floor * 0.97 + rms * 0.03; loud = 0; } else loud++;
          if (cool > 0) cool--;
          if (loud >= 2 && !cool) { cool = 6; fire('voice', { level: Math.min(1, rms / 0.2) }); }
        }, 40);
      },
      stop() { gen++; const was = !!stream; close(); if (was) fire('state', { state: 'idle' }); return Promise.resolve(); },
      onPartial: f => subs.partial.push(f), onFinal: f => subs.final.push(f), onState: f => subs.state.push(f), onVoice: f => subs.voice.push(f),
    };
  }
  // Safari / iPad browser: built-in speech recognition, if the page is allowed to use it
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!dict && SR) {
    const subs = { partial: [], final: [], state: [] }; let rec = null;
    const fire = (k, v) => subs[k].forEach(f => f(v));
    dict = {
      start() {
        try { rec && rec.abort(); } catch (e) {}
        rec = new SR(); rec.lang = 'en-US'; rec.interimResults = true; rec.continuous = false;
        rec.onstart = () => fire('state', { state: 'listening' });
        rec.onend = () => fire('state', { state: 'idle' });
        rec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { denied = true; updateMicNote(); } };
        rec.onresult = e => { const r = e.results[e.results.length - 1]; fire(r.isFinal ? 'final' : 'partial', { text: r[0].transcript }); };
        try { rec.start(); } catch (e) { return Promise.reject(e); }
        return Promise.resolve();
      },
      stop() { try { rec && rec.stop(); } catch (e) {} return Promise.resolve(); },
      onPartial: f => subs.partial.push(f), onFinal: f => subs.final.push(f), onState: f => subs.state.push(f),
    };
  }
  dictReady = true; updateMicNote();
  if (dict) {
    dict.onPartial(({ text }) => heardText(text, false));
    dict.onFinal(({ text }) => heardText(text, true));
    dict.onState(({ state }) => { listening = state === 'listening'; mic.classList.toggle('listening', listening); });
    if (dict.onVoice) dict.onVoice(m => voiceCb && voiceCb(m));
  }
})();
function micLabel(t) { mic.querySelector('.lbl').textContent = t; }
function updateMicNote() {
  const on = dict && !denied;
  $('micNote').textContent = handsFree && on ? 'Listening is on: the game listens by itself after each question (on this iPad, nothing leaves it).'
    : on ? 'Microphone listening is available here (tap the mic).'
    : handsFree ? 'Microphone is off. Turn it on in iPad Settings › Say It With Me. Until then he can tap “I said it!”.'
    : 'Microphone isn’t available here. He can tap “I said it!” after he speaks, or you can tap “He said it”.';
  micLabel(handsFree && on ? 'I’m listening!' : on ? 'Tap & talk!' : 'I said it!');
}
function norm(s) { return s.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim(); }
function lev(a, b) {
  const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
function matches(text, target) {
  const t = norm(text), words = t.split(' '), tg = norm(target).split(' ');
  if (!t) return false;
  for (const g of tg) {
    if (g.length < 2) continue;
    for (const w of words) {
      if (w === g || w.startsWith(g) || g.startsWith(w) && w.length >= 2) return true;
      if (lev(w, g) <= (g.length > 5 ? 2 : 1)) return true;
    }
  }
  return false;
}
function heardText(text, final) {
  if (!listenCb || performance.now() < voiceEnd + 150) return;
  heard.textContent = '“' + text + '”'; heard.style.display = text ? 'block' : 'none';
  listenCb(text, final);
}
// Ask the child to say a word. Returns 'match' | 'try' | 'none'. Never fails him: the caller praises every outcome.
// Hands-free (iPad app): starts listening on its own; any sound he makes counts as a try; if he is quiet
// for half the wait, it gently nudges once ("Take your time… <word>") and listens again.
function listenFor(target, model) {
  return new Promise(resolve => {
    let done = false, tried = false, nudged = false, busy = false, lastText = '';
    let timer = null, nudgeTimer = null, settle = null, idleTimer = null;
    const auto = handsFree && dict && !denied;
    const hints = [target, ...norm(target).split(' ')].filter((v, i, a) => v && a.indexOf(v) === i);
    const clearAll = () => [timer, nudgeTimer, settle, idleTimer].forEach(clearTimeout);
    const finish = r => {
      if (done) return; done = true;
      listenCb = null; voiceCb = null; clearAll();
      mic.classList.remove('show', 'listening', 'hearing'); said.classList.remove('show'); heard.style.display = 'none';
      mic.onclick = null; said.onclick = null; removeKey();
      if (dict && (listening || auto)) dict.stop().catch(() => {});
      listening = false;
      setMusic('normal'); camTarget = 1; updateMicNote();
      resolve(r);
    };
    const onKey = e => { if (e.code === 'Space' || e.code === 'Enter') finish('match'); };
    addEventListener('keydown', onKey); const removeKey = () => removeEventListener('keydown', onKey);
    const startListening = () => {
      if (done) return;
      dict.start(hints).catch(e => { const m = String(e && (e.message || e)); if (m.includes('not_granted')) { denied = true; updateMicNote(); } });
      mic.classList.add('listening');
    };
    // he made a sound: wait for him to finish, then celebrate whatever he said
    const attempt = () => {
      tried = true; clearTimeout(nudgeTimer);
      clearTimeout(settle); settle = setTimeout(() => finish(matches(lastText, target) ? 'match' : 'try'), 1500);
    };
    const nudge = async () => {
      if (done || tried || nudged || !model) return;
      nudged = true; busy = true;
      if (auto) { dict.stop().catch(() => {}); mic.classList.remove('listening'); }
      micLabel('Your turn!');
      await vo(pick(DATA.generic.nudge));
      if (done) return;
      await vo(model, 'n', target);
      setMusic(auto ? 'off' : 'listen');
      busy = false;
      if (done) return;
      if (auto) { micLabel('I’m listening!'); await sleep(250); startListening(); }
      clearTimeout(timer); timer = setTimeout(() => finish(tried ? 'try' : 'none'), opts.wait * 700);
    };
    mic.classList.add('show'); said.classList.add('show'); camTarget = 1.04;
    setMusic(auto ? 'off' : 'listen');   // the iPad mic must not hear the music
    listenCb = (text, final) => {
      if (busy) return;
      lastText = text;
      if (matches(text, target)) { finish('match'); return; }
      if (norm(text)) { attempt(); if (final && !auto) setTimeout(() => finish('try'), 700); }
    };
    voiceCb = m => {
      if (busy || done || performance.now() < voiceEnd + 300) return;
      mic.classList.add('hearing'); clearTimeout(mic._h); mic._h = setTimeout(() => mic.classList.remove('hearing'), 350);
      if (m.level === undefined || m.level > 0) attempt();
    };
    said.onclick = () => finish('match');
    if (auto) {
      setTimeout(startListening, 200);
      mic.onclick = () => { audioInit(); if (!listening && !busy) startListening(); };
      nudgeTimer = setTimeout(nudge, opts.wait * 500);
      timer = setTimeout(() => { if (!nudged || !model) finish(tried ? 'try' : 'none'); }, opts.wait * 1000);
      return;
    }
    mic.onclick = () => {
      audioInit();
      if (dict && !denied) {
        if (listening) return;
        clearTimeout(nudgeTimer); clearTimeout(idleTimer);
        startListening();
        clearTimeout(timer); timer = setTimeout(() => finish(tried ? 'try' : 'none'), opts.wait * 1000);
      } else finish('match');   // "I said it!"
    };
    // quiet and hasn't tapped: one gentle nudge, then model the word and move on
    nudgeTimer = setTimeout(() => { if (!listening) nudge(); }, opts.wait * 500);
    idleTimer = setTimeout(() => { if (!listening && !busy) finish('none'); }, (opts.wait + 1) * 1000 + (model ? 4000 : 0));
  });
}

// ------------------------------------------------------------------ reactions (gags)
async function gag(a, kind, buddy) {
  const s = a.s;
  switch (kind) {
    case 'bounce': for (let i = 0; i < 3; i++) { await tween(a, { oy: -120, sy: 1.08, sx: 0.94 }, 220); await tween(a, { oy: 0, sy: 0.85, sx: 1.12 }, 200); sfx('boing', .4, 1.4); } await tween(a, { sy: 1, sx: 1 }, 150); break;
    case 'boing': sfx('boing'); for (let i = 0; i < 3; i++) { await tween(a, { sy: 0.6, sx: 1.3 }, 120); await tween(a, { sy: 1.35, sx: 0.8, oy: -160 }, 220); await tween(a, { sy: 1, sx: 1, oy: 0 }, 220); } break;
    case 'wiggle': for (let i = 0; i < 6; i++) await tween(a, { rot: i % 2 ? -0.25 : 0.25 }, 110); await tween(a, { rot: 0 }, 120); break;
    case 'spin': sfx('up'); await tween(a, { rot: Math.PI * 2, oy: -80 }, 800); a.rot = 0; await tween(a, { oy: 0 }, 250); break;
    case 'roll': sfx('up', .6); await tween(a, { ox: 260, rot: 2 * Math.PI }, 700); await tween(a, { ox: -260, rot: -0.0 }, 1000); await tween(a, { ox: 0 }, 500); a.rot = 0; break;
    case 'slip': sfx('down'); await tween(a, { rot: 1.4, ox: 60, oy: 40 }, 300); sfx('thump', .6); shake = 8; await sleep(500); await tween(a, { rot: 0, ox: 0, oy: 0 }, 400); break;
    case 'stretch': sfx('up', .7); await tween(a, { sx: 1.6, sy: 0.75 }, 450); await sleep(250); sfx('down', .5); await tween(a, { sx: 0.8, sy: 1.4 }, 350); await tween(a, { sx: 1, sy: 1 }, 300, backOut); break;
    case 'sneeze': await tween(a, { sx: 1.15, sy: 1.15, rot: -0.2 }, 700); sfx('splash', .5, 1.6); burst(a.x + s * 0.4, a.y, 18, 'puff', { color: '#ffffffcc', min: 200, max: 500, up: 60, g: 0, spread: 1, size: 1.3 }); a.ox = 0; await tween(a, { sx: 0.9, sy: 0.9, rot: 0.25, ox: -40 }, 120); await tween(a, { sx: 1, sy: 1, rot: 0, ox: 0 }, 400, backOut); break;
    case 'splash': sfx('splash'); burst(a.x, a.y + s * 0.3, 40, 'drop', { color: G.world.theme === 'farm' || G.world.theme === 'jungle' ? '#7a4e2a' : '#5fc8ff', min: 250, max: 700, up: 500 }); await tween(a, { oy: -60 }, 200); await tween(a, { oy: 0 }, 250); break;
    case 'hiccup': for (let i = 0; i < 3; i++) { sfx('pop', .8, 1.2); await tween(a, { oy: -50, sy: 1.1 }, 100); await tween(a, { oy: 0, sy: 1 }, 160); await sleep(300); } break;
    case 'peek': sfx('down', .6); await tween(a, { sx: 0.05, sy: 0.05 }, 300); await sleep(500); sfx('pop'); await tween(a, { sx: 1, sy: 1 }, 400, backOut); break;
    case 'honk': for (let i = 0; i < 2; i++) { sfx('honk'); await tween(a, { oy: -40, sx: 1.1 }, 120); await tween(a, { oy: 0, sx: 1 }, 160); } if (buddy) { await tween(buddy, { oy: -160 }, 250); await tween(buddy, { oy: 0 }, 300); } break;
    case 'egg': { sfx('pop'); const e = A({ e: '🥚', x: a.x + 30, y: a.y + 40, s: 10, z: 5 }); await tween(e, { s: 90, oy: 110 }, 400, backOut); await sleep(900); remove(e); } break;
    case 'puff': if (buddy) { sfx('up'); await tween(buddy, { sx: 1.8, sy: 1.8 }, 400, backOut); await sleep(700); sfx('down'); await tween(buddy, { sx: 1, sy: 1 }, 400); } break;
    case 'ball': { const b = A({ e: '⚽', x: a.x, y: a.y - s * 0.55, s: 70, z: 6, shadow: false }); for (let i = 0; i < 4; i++) { await tween(b, { oy: -90, rot: b.rot + 2 }, 250); sfx('pop', .5); await tween(b, { oy: 0 }, 250); } remove(b); } break;
    case 'sleep': await tween(a, { rot: 0.25 }, 400); for (let i = 0; i < 3; i++) { burst(a.x + s * 0.3, a.y - s * 0.3, 1, 'em', { e: '💤', min: 40, max: 80, up: 120, g: -20, size: 3, life: 1.6 }); await sleep(500); } await tween(a, { rot: 0 }, 300); break;
    case 'hot': for (let i = 0; i < 4; i++) { burst(a.x, a.y + s * 0.3, 3, 'em', { e: '🔥', min: 60, max: 160, up: 300, g: 200, size: 2.2, life: 0.9 }); await tween(a, { oy: -70 }, 140); await tween(a, { oy: 0 }, 160); } break;
    case 'stomp': for (let i = 0; i < 2; i++) { await tween(a, { oy: -140 }, 260); await tween(a, { oy: 0 }, 140); sfx('thump'); shake = 14; burst(a.x, a.y + s * 0.45, 14, 'puff', { color: '#d7c3a5', min: 120, max: 300, up: 40, g: 0 }); } break;
    case 'drive': sfx('whoosh'); await tween(a, { ox: W }, 600); a.ox = -W; await tween(a, { ox: 0 }, 700, backOut); break;
    case 'grow': sfx('up'); await tween(a, { sx: 1.35, sy: 1.35 }, 500, backOut); await sleep(500); await tween(a, { sx: 1, sy: 1 }, 400); break;
    default: await gag(a, 'bounce');
  }
}
const FUN = ['bounce', 'spin', 'boing', 'wiggle', 'sneeze', 'stretch', 'hiccup'];

// ------------------------------------------------------------------ helpers for scenes
let G_star = $('starn');
async function award(n = 1, from) {
  for (let i = 0; i < n; i++) {
    G.stars++; totalStars++; saveStars(); G_star.textContent = totalStars;
    const st = A({ e: '⭐', x: from ? from.x : W / 2, y: from ? from.y : H / 2, s: 120, z: 20, shadow: false });
    sfx('sparkle', .8);
    tween(st, { x: W - 110, y: 50, s: 50 }, 700).then(() => remove(st));
    await sleep(120);
  }
}
async function celebrate(x, y, big) {
  sfx(big ? 'fanfare' : 'magic', .9);
  burst(x, y, big ? 70 : 35, 'confetti');
  burst(x, y, big ? 16 : 8, 'star', { size: 1.2 });
}
async function sayTurn(clipSay, clipModel, word, actor) {
  await vo(clipSay, 'n', word);
  const r = await listenFor(word, clipModel);
  if (r === 'match') { await Promise.all([celebrate(actor.x, actor.y - 60, true), gag(actor, 'bounce'), vo(pick(DATA.generic.praise))]); await award(2, actor); }
  else if (r === 'try') { await Promise.all([celebrate(actor.x, actor.y - 60, false), vo(pick(DATA.generic.try))]); await vo(clipModel, 'n', word); await award(1, actor); }
  else { await vo(DATA.generic.together); await vo(clipModel, 'n', word); await sleep(1200); await Promise.all([celebrate(actor.x, actor.y - 60, false), gag(actor, 'wiggle')]); await award(1, actor); }
  return r;
}
function itemActor(it) {
  const s = it.planet !== undefined ? 330 * (it.size || 1) : 320;
  return A({ kind: it.planet !== undefined ? 'planet' : 'em', planet: it.planet, color: it.color, e: it.emoji, x: W * 0.52, y: 470, s, z: 3, shadow: it.planet === undefined });
}
function buddyActor(w) {
  const e = w.buddy === 'rocket' ? '🚀' : w.buddy;
  return A({ e, x: W * 0.16, y: 620, s: 220, z: 4, talk: 'b', bob: 2.2, rot: w.buddy === 'rocket' ? -0.3 : 0 });
}

// ------------------------------------------------------------------ hiding game
async function findHidden(it, item) {
  const th = THEMES[G.world.theme];
  let spots = [[W * 0.36, 480], [W * 0.56, 430], [W * 0.76, 490]].map(([x, y], i) => A({ e: th.hide[i], x, y, s: 230, z: 2, glow: true }));
  const all = [...spots], hider = pick(spots);
  await vo(pick(DATA.generic.hiding));
  const wig = setInterval(() => gag(pick(spots), 'wiggle'), 1300);
  let tries = 0;
  while (true) {
    const p = await anyTapOrTimeout(p => spots.some(s => hit(s, p)), 9000);
    const s = p ? spots.find(s => hit(s, p)) : hider;
    if (s === hider || tries >= 2) break;
    tries++;   // wrong spot: something silly pops out instead
    spots = spots.filter(o => o !== s); s.glow = false; tween(s, { alpha: 0.35 }, 300);
    const silly = A({ e: pick(['🐞', '🍄', '🐛', '🎈', '🐦']), x: s.x, y: s.y - 60, s: 20, z: 6, shadow: false });
    sfx('boing', .8); tween(silly, { s: 120, oy: -120 }, 400, backOut);
    await vo(pick(DATA.generic.nobody));
    tween(silly, { alpha: 0, oy: -260 }, 600).then(() => remove(silly));
  }
  clearInterval(wig);
  sfx('pop'); burst(hider.x, hider.y, 30, 'confetti');
  item.x = hider.x; item.y = 470; item.sx = item.sy = 0.1;
  all.forEach(o => { o.glow = false; tween(o, { alpha: 0, s: o.s * 0.6 }, 400).then(() => remove(o)); });
  await tween(item, { sx: 1, sy: 1 }, 450, backOut);
  await tween(item, { x: W * 0.52 }, 500);
}
// ------------------------------------------------------------------ balloon colour game
async function balloons(item) {
  const cols = Object.keys(DATA.colors); const chosen = [];
  while (chosen.length < 3) { const c = pick(cols); if (!chosen.includes(c)) chosen.push(c); }
  const target = pick(chosen);
  await vo(DATA.generic.balloons);
  const bl = chosen.map((c, i) => ({ c, x: W * (0.34 + i * 0.2), y: H + 200, ty: 380 + (i % 2) * 60, alive: true, wob: rnd(0, 6) }));
  const drawB = () => { for (const b of bl) if (b.alive) {
    const x = b.x + Math.sin(now / 600 + b.wob) * 12, y = b.y; const hex = DATA.colors[b.c].hex;
    ctx.save(); ctx.strokeStyle = '#ffffffaa'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x, y + 105); ctx.quadraticCurveTo(x + 20, y + 170, x - 5, y + 240); ctx.stroke();
    const g = ctx.createRadialGradient(x - 30, y - 40, 10, x, y, 120); g.addColorStop(0, '#ffffffcc'); g.addColorStop(0.25, hex); g.addColorStop(1, shade(hex, -0.25));
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x, y, 85, 105, 0, 0, 7); ctx.fill();
    ctx.fillStyle = shade(hex, -0.2); ctx.beginPath(); ctx.moveTo(x - 12, y + 112); ctx.lineTo(x + 12, y + 112); ctx.lineTo(x, y + 100); ctx.fill(); ctx.restore(); } };
  G.overlay = drawB;
  await Promise.all(bl.map((b, i) => tween(b, { y: b.ty }, 900 + i * 200, backOut)));
  await vo(DATA.colors[target].pop, 'n', target);
  let wrong = 0;
  while (true) {
    const p = await anyTapOrTimeout(p => bl.some(b => b.alive && Math.hypot(p.x - b.x, p.y - b.y) < 110), 10000);
    let b = p ? bl.find(b => b.alive && Math.hypot(p.x - b.x, p.y - b.y) < 110) : null;
    if (!b) { await vo(DATA.colors[target].pop, 'n', target); continue; }
    b.alive = false; sfx('pop'); burst(b.x, b.y, 30, 'confetti', { color: DATA.colors[b.c].hex });
    if (b.c === target) {
      item.x = b.x; item.y = b.y; item.sx = item.sy = 0.2;
      await tween(item, { sx: 1, sy: 1 }, 400, backOut);
      await vo(DATA.colors[target].say, 'n', target);
      const r = await listenFor(target, DATA.colors[target].word);
      if (r !== 'none') { celebrate(b.x, b.y, r === 'match'); await vo(pick(DATA.generic.praise)); await award(1, b); }
      else { await vo(DATA.colors[target].word, 'n', target); await award(1, b); }
      bl.forEach(o => { if (o.alive) { o.alive = false; burst(o.x, o.y, 12, 'confetti', { color: DATA.colors[o.c].hex }); } });
      G.overlay = null;
      await tween(item, { x: W * 0.52, y: 470 }, 600);
      return;
    }
    wrong++;
    await vo(DATA.colors[b.c].that, 'n', b.c);
    await vo(DATA.colors[target].wrong, 'n', target);
  }
}

// ------------------------------------------------------------------ movement break
async function moveBreak(buddy) {
  if (!+opts.move) return;
  const c = pick(DATA.generic.jump);
  setMusic('party');
  const p = vo(c);
  const dance = setInterval(() => { gag(buddy, pick(['bounce', 'spin', 'wiggle'])); burst(rnd(W * .2, W * .8), rnd(150, 400), 10, 'confetti'); }, 900);
  await p; await sleep(5000);
  clearInterval(dance);
  setMusic('normal');
  await vo(DATA.generic.jumpdone);
}

// ------------------------------------------------------------------ one world
async function playWorld(w) {
  G.scene = 'world'; G.world = w; actors = []; parts = []; G.collected = []; G.stars = 0; G.overlay = null;
  showLoading(true, 'Getting ready…');
  await Promise.all([preloadWorld(w), load('assets/music/' + w.id + '.mp3'), ...['boing', 'pop', 'sparkle', 'fanfare', 'magic', 'up', 'down', 'splash', 'thump', 'whoosh', 'honk'].map(s => load('assets/sfx/' + s + '.mp3'))]);
  // pick today's friends
  let items = [...w.items];
  if (!w.ordered) { for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; } }
  items = items.slice(0, w.count);
  G.items = items;
  showLoading(false);
  playMusic(w.id);
  const buddy = buddyActor(w);
  buddy.x = -200; await tween(buddy, { x: W * 0.5 }, 900, backOut);
  for (const l of w.intro) { if (l.s === 'b') gag(buddy, 'bounce'); await vo(l, l.s); }
  // count down together
  for (const [k, n] of [['three', '3'], ['two', '2'], ['one', '1']]) { G.big = { text: n, t0: now }; sfx('tick'); await vo(DATA.generic[k]); await sleep(450); }
  G.big = { text: w.go.t.replace(/!$/, '!'), t0: now, size: 130, color: '#ffd34d' };
  sfx('whoosh'); vo(w.go);
  if (w.buddy === 'rocket') { await tween(buddy, { y: -300, rot: -0.9 }, 900); buddy.y = 620; buddy.x = -200; buddy.rot = -0.3; }
  else { await tween(buddy, { x: W + 300 }, 900); buddy.x = -200; }
  G.big = null;
  await tween(buddy, { x: W * 0.16 }, 700, backOut);

  for (let k = 0; k < items.length; k++) {
    const it = items[k];
    const a = itemActor(it);
    const mode = k % 3 === 0 ? 'hide' : k % 3 === 1 ? 'balloon' : 'shadow';
    a.sil = 1;
    if (mode === 'hide') { a.sx = a.sy = 0.01; await findHidden(it, a); }
    else if (mode === 'balloon') { a.sx = a.sy = 0.01; await balloons(a); }
    else { a.x = W + 400; sfx('whoosh'); await tween(a, { x: W * 0.52 }, 900, backOut); }
    // who's that? silly guess → reveal
    await vo(DATA.generic.whosthat);
    const think = A({ e: it.guessEmoji, x: buddy.x + 150, y: buddy.y - 230, s: 10, z: 8, shadow: false });
    sfx('pop'); tween(think, { s: 150 }, 350, backOut);
    G.thought = { x: buddy.x + 150, y: buddy.y - 230, t0: now };
    await vo(it.vo.guess, 'b');
    sfx('boing'); await tween(think, { s: 0, rot: 1 }, 300); remove(think); G.thought = null;
    await Promise.all([vo(it.vo.reveal, 'n', it.name), sleep(650).then(async () => {
      sfx('magic'); burst(a.x, a.y, 40, 'star', { size: 1.1 }); await tween(a, { sil: 0, sx: 1.15, sy: 1.15 }, 300); await tween(a, { sx: 1, sy: 1 }, 300, backOut); })]);
    // say the name
    await sayTurn(it.vo.say, it.vo.name, it.name, a);
    // fun fact + tap to play
    gag(a, it.fx === 'grow' || it.fx === 'stomp' || it.fx === 'drive' ? it.fx : 'bounce');
    await vo(it.vo.fact, 'n', it.word);
    await vo(it.vo.tap);
    a.glow = true;
    let taps = 0, busy = false;
    const off = onTap(p => hit(a, p, 1.2), () => {
      if (busy) return; busy = true; a.glow = false; taps++;
      Promise.all([gag(a, taps === 1 ? it.gag : pick(FUN)), vo(it.vo.word, 'n', it.word)]).then(() => { busy = false; });
    });
    const t0 = performance.now();
    while (taps < 3 && performance.now() - t0 < 9000) await sleep(150);
    while (busy) await sleep(100);
    off(); a.glow = false;
    if (!taps) await gag(a, it.gag);
    // say the word
    await sayTurn(it.vo.say2, it.vo.word, it.word, a);
    // story beat + gag, then into the collection
    for (const l of it.vo.story) {
      if (l.s === 'b') gag(buddy, 'bounce');
      else gag(a, it.gag, buddy);
      await vo(l, l.s, it.word);
    }
    const n = items.length, gap = 110, x0 = W / 2 - gap * (n - 1) / 2;
    sfx('up', .6);
    await tween(a, { x: x0 + k * gap, y: 835, s: 84, sil: 0 }, 700);
    remove(a); G.collected.push(k); sfx('pop');
    if ((k === 1 || k === 3) && k < items.length - 1) await moveBreak(buddy);
  }
  // finale
  const showAt = Math.max(0, w.finale.findIndex(l => l.t.toLowerCase().includes(w.finaleWord.toLowerCase()) || l.t.includes('Thank you')));
  for (let i = 0; i < w.finale.length; i++) {
    const l = w.finale[i];
    if (i === showAt) {
      const fe = A({ e: w.finaleEmoji, x: W * 0.55, y: 450, s: 10, z: 6 }); sfx('fanfare'); celebrate(W * .55, 400, true);
      tween(fe, { s: 340 }, 600, backOut); G.finaleActor = fe;
    }
    if (l.s === 'b') gag(buddy, 'bounce');
    await vo(l, l.s);
  }
  if (w.id === 'dinos') { // Eggy hatches
    sfx('pop'); burst(buddy.x, buddy.y, 30, 'confetti'); buddy.e = '🐣'; await gag(buddy, 'boing');
  }
  const fe = G.finaleActor || A({ e: w.finaleEmoji, x: W * 0.55, y: 450, s: 340, z: 6 });
  await sayTurn(w.finaleSay, w.finaleWordVo, w.finaleWord, fe);
  // dance party: everybody comes back
  const dancers = items.map((it, i) => { const d = itemActor(it); d.s = it.planet !== undefined ? 150 : 150; d.x = W * (0.2 + i * 0.6 / Math.max(1, items.length - 1)); d.y = 640; d.z = 5 + i; return d; });
  remove(fe); G.finaleActor = null; G.collected = []; G.items = [];
  setMusic('party'); await vo(DATA.generic.dance);
  const offs = dancers.map(d => onTap(p => hit(d, p), () => { gag(d, pick(FUN)); sfx('boing', .6, rnd(.8, 1.4)); }));
  const party = setInterval(() => { gag(pick(dancers), pick(['bounce', 'spin', 'wiggle'])); gag(buddy, 'bounce'); burst(rnd(W * .2, W * .8), rnd(120, 300), 14, 'confetti'); }, 700);
  await sleep(9000);
  clearInterval(party); offs.forEach(f => f()); setMusic('normal');
  await vo(DATA.generic.stars);
  G.big = { text: '⭐ ' + G.stars, t0: now, size: 150, color: '#ffd34d', y: 220 };
  await sleep(1500); G.big = null;
  await vo(DATA.generic.bye_say, 'n', 'bye-bye');
  const r = await listenFor('bye', DATA.generic.byeword);
  if (r !== 'none') { celebrate(W / 2, 400, r === 'match'); await award(1); }
  await Promise.all(dancers.map(d => gag(d, 'wiggle')));
  await vo(DATA.generic.bye);
  try { const k = 'sayit-done-' + w.id; localStorage.setItem(k, (+(localStorage.getItem(k) || 0) + 1)); } catch (e) {}
  await sleep(600);
  goHome();
}

// ------------------------------------------------------------------ home (world map)
let homeBtns = [];
function goHome() {
  G.scene = 'home'; G.world = null; actors = []; parts = []; G.items = []; G.collected = []; G.big = null; G.overlay = null; tapWaiters = [];
  hideSub();
  if (AC) { playMusic('planets'); setMusic('duck'); setTimeout(() => { if (G.scene === 'home') vo(DATA.generic.welcome); }, 600); }
  const ws = DATA.worlds, today = new Date().toLocaleDateString('en-US', { weekday: 'long' });
  homeBtns = ws.map(w => ({ w, today: w.day === today, s: 0 }));
  layoutHome();
  homeBtns.forEach((b, i) => setTimeout(() => tween(b, { s: 1 }, 500, backOut), 80 * i));
  for (const b of homeBtns) onTap(p => Math.hypot(p.x - b.x, p.y - b.y) < 130 * b.k, () => { if (G.scene === 'home') { sfx('pop'); vo(DATA.generic.today); playWorld(b.w); } });
}
// fit the world buttons to any screen width (iPad 4:3, wide Mac, phone)
function layoutHome() {
  const k = Math.min(1, (W - 60) / (4 * 330)), n0 = Math.min(4, homeBtns.length);
  homeBtns.forEach((b, i) => {
    const col = i % 4, row = Math.floor(i / 4), n = row ? homeBtns.length - 4 : n0;
    b.k = k; b.x = W / 2 + (col - (n - 1) / 2) * 330 * k; b.y = 400 + row * 290;
  });
}
addEventListener('resize', () => { if (G.scene === 'home') layoutHome(); });
const WORLD_COL = { space: '#3a2a8f', farm: '#4fb34a', ocean: '#1f8fd6', road: '#f2a33a', jungle: '#2f9a5c', dino: '#e2683e', fruit: '#ff6f8f' };
function drawHome(t) {
  const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#2a1d6e'); g.addColorStop(1, '#5a2d8f'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  for (const s of stars) { ctx.globalAlpha = 0.4 + 0.4 * Math.sin(t * 2 + s.p); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s.x * W, s.y * H, s.r, 0, 7); ctx.fill(); }
  ctx.globalAlpha = 1;
  ctx.font = '800 84px "Baloo 2", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 14; ctx.strokeStyle = '#2a1d5c'; ctx.strokeText('Say It With Me!', W / 2, 120); ctx.fillStyle = '#ffd34d'; ctx.fillText('Say It With Me!', W / 2, 120);
  ctx.font = '800 44px "Baloo 2", sans-serif'; ctx.lineWidth = 10; ctx.strokeText('Hi ' + (DATA.child || '') + '! Pick a world', W / 2, 192); ctx.fillStyle = '#fff'; ctx.fillText('Hi ' + (DATA.child || '') + '! Pick a world', W / 2, 192);
  for (const b of homeBtns) {
    const pulse = b.today ? 1 + 0.05 * Math.sin(t * 4) : 1, s = b.s * pulse * (b.k || 1);
    ctx.save(); ctx.translate(b.x, b.y); ctx.scale(s, s);
    ctx.fillStyle = '#0003'; ctx.beginPath(); ctx.ellipse(0, 120, 120, 22, 0, 0, 7); ctx.fill();
    const rg = ctx.createRadialGradient(-30, -40, 10, 0, 0, 130); rg.addColorStop(0, shade(WORLD_COL[b.w.theme], 0.25)); rg.addColorStop(1, WORLD_COL[b.w.theme]);
    ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(0, 0, 118, 0, 7); ctx.fill();
    ctx.lineWidth = b.today ? 10 : 6; ctx.strokeStyle = b.today ? '#ffd34d' : '#ffffff88'; ctx.stroke();
    const e = b.w.buddy === 'rocket' ? '🚀' : b.w.buddy;
    const im = em(e); if (im.complete && im.naturalWidth) ctx.drawImage(im, -80, -95 + Math.sin(t * 3 + b.x) * 6, 160, 160);
    ctx.font = '800 30px "Baloo 2"'; ctx.lineWidth = 8; ctx.strokeStyle = '#2a1d5c'; ctx.strokeText(b.w.title, 0, 92); ctx.fillStyle = '#fff'; ctx.fillText(b.w.title, 0, 92);
    if (b.today) { ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.roundRect(-60, -150, 120, 44, 22); ctx.fill(); ctx.fillStyle = '#2a1d5c'; ctx.font = '800 26px "Baloo 2"'; ctx.fillText('Today!', 0, -126); }
    ctx.restore();
  }
}
// thought bubble for silly guesses, and overlays (balloons)
const _drawShelf = drawShelf;
drawShelf = function (t) {
  if (G.thought) { const th = G.thought; ctx.save(); ctx.fillStyle = '#fffffff2'; ctx.beginPath(); ctx.ellipse(th.x, th.y, 110, 95, 0, 0, 7); ctx.fill();
    for (const [dx, dy, r] of [[-70, 95, 18], [-100, 130, 11]]) { ctx.beginPath(); ctx.arc(th.x + dx, th.y + dy, r, 0, 7); ctx.fill(); }
    ctx.font = '800 60px "Baloo 2"'; ctx.fillStyle = '#ff4f8b'; ctx.textAlign = 'center'; ctx.fillText('?', th.x + 85, th.y - 60); ctx.restore(); }
  if (G.overlay) G.overlay();
  _drawShelf(t);
};

// ------------------------------------------------------------------ start
let DATA = null;
function showLoading(on, text) { $('load').style.display = on ? 'flex' : 'none'; if (text) $('loadT').textContent = text; }
async function boot() {
  showLoading(true, 'Loading…');
  try { await Promise.all([document.fonts.load('800 40px "Baloo 2"'), document.fonts.load('600 40px "Baloo 2"')]); } catch (e) {}
  DATA = await fetch('assets/data.json').then(r => r.json());
  // preload pictures with progress
  const pics = new Set(['⭐', '🚀', '💤', '🔥', '🥚', '🐣', '🍃', '⚽', '🐞', '🍄', '🐛', '🎈', '🐦', '☁️']);
  for (const th of Object.values(THEMES)) { th.props.forEach(p => pics.add(p[0])); th.hide.forEach(h => pics.add(h)); }
  for (const w of DATA.worlds) { if (w.buddy !== 'rocket') pics.add(w.buddy); pics.add(w.finaleEmoji); for (const it of w.items) { if (it.emoji) pics.add(it.emoji); pics.add(it.guessEmoji); } }
  const list = [...[...pics].map(e => em(e)), ...[0, 1, 2, 3, 4, 5, 6, 7].map(planetSheet)];
  let done = 0;
  await Promise.all(list.map(i => new Promise(r => { const f = () => { done++; $('loadB').style.width = (100 * done / list.length) + '%'; r(); }; if (i.complete) f(); else { i.onload = f; i.onerror = f; } })));
  showLoading(false);
  G.scene = 'home';
  // first tap unlocks sound
  goHome();
  G.big = null;
}
boot();

// ------------------------------------------------------------------ grown-up panel
const panel = $('panel');
$('gear').onclick = () => { $('optWait').value = opts.wait; $('optMusic').value = opts.music; $('optMove').value = +opts.move ? '1' : '0'; panel.classList.add('on'); };
$('btnClose').onclick = () => {
  opts.wait = +$('optWait').value; opts.music = +$('optMusic').value; opts.move = $('optMove').value === '1';
  try { localStorage.setItem('sayit-opts', JSON.stringify(opts)); } catch (e) {}
  panel.classList.remove('on'); setMusic(musicLevel);
};
$('btnHome').onclick = () => { panel.classList.remove('on'); location.reload(); };
// Mac app install button + app icon
(async () => {
  try {
    const d = window.claude?.use ? await window.claude.use('desktop') : null;
    if (!d) return;
    if (d.app?.dock) {
      const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 0, 256); g.addColorStop(0, '#6a4cff'); g.addColorStop(1, '#ff4f8b');
      x.fillStyle = g; x.beginPath(); x.roundRect(8, 8, 240, 240, 56); x.fill();
      const m = em('🎤'); await new Promise(r => { if (m.complete) r(); else { m.onload = r; m.onerror = r; } });
      x.drawImage(m, 48, 40, 160, 160); x.font = '800 44px sans-serif'; x.fillStyle = '#ffd34d'; x.textAlign = 'center'; x.fillText('★', 200, 70);
      d.app.dock.setIcon(c.toDataURL('image/png')).catch(() => {});
    }
    const st = await d.install?.state?.();
    if (st === 'available' || (st === 'installed' && d.install.open)) {
      const b = $('btnInstall'); b.style.display = 'inline-block'; b.textContent = st === 'installed' ? 'Open Mac app' : 'Install as Mac app';
      b.onclick = () => d.install[st === 'installed' ? 'open' : 'request']().catch(() => {});
    }
  } catch (e) {}
})();
addEventListener('keydown', e => { if (e.key === 'Escape') panel.classList.toggle('on'); });
}
