// Hintergrund-Effekte: Schnee, Kirschblueten, Sonnenlicht, Herbstlaub.
import { settings } from './store.js';

export const EFFECTS = {
  auto:     { name: 'Automatisch', desc: 'Passend zur Jahreszeit', icon: 'sparkles' },
  snow:     { name: 'Schnee', desc: 'Winter', icon: 'snow' },
  blossoms: { name: 'Blüten', desc: 'Frühling', icon: 'flower' },
  sun:      { name: 'Sonnenlicht', desc: 'Sommer', icon: 'sun' },
  leaves:   { name: 'Herbstlaub', desc: 'Herbst', icon: 'leaf' },
  stars:    { name: 'Sterne', desc: 'Ganzjährig', icon: 'star' },
  none:     { name: 'Aus', desc: 'Keine Effekte', icon: 'eyeoff' },
};

export const SEASONS = {
  winter: { effect: 'snow', label: 'Schönen Winter', icon: 'snow' },
  spring: { effect: 'blossoms', label: 'Schönen Frühling', icon: 'flower' },
  summer: { effect: 'sun', label: 'Schönen Sommer', icon: 'sun' },
  autumn: { effect: 'leaves', label: 'Schönen Herbst', icon: 'leaf' },
};

export function currentSeason(d = new Date()) {
  const m = d.getMonth();
  if (m === 11 || m <= 1) return 'winter';
  if (m <= 4) return 'spring';
  if (m <= 7) return 'summer';
  return 'autumn';
}

export function activeEffect() {
  return settings.effect === 'auto' ? SEASONS[currentSeason()].effect : settings.effect;
}

let canvas, ctx, parts = [], kind = 'none', last = 0, raf = 0, W = 0, H = 0, dpr = 1;

function rand(a, b) { return a + Math.random() * (b - a); }

function make(initial) {
  const p = { x: rand(0, W), y: initial ? rand(0, H) : -20, t: rand(0, 1000), r: 0 };
  switch (kind) {
    case 'snow':
      p.glyph = Math.random() < 0.22;
      p.s = p.glyph ? rand(9, 17) : rand(0.8, 2.3);
      p.vy = p.glyph ? rand(0.25, 0.6) : rand(0.3, 1.0);
      p.vx = rand(-0.15, 0.15); p.a = rand(0.35, 0.9); p.rot = rand(0, 6); p.vr = rand(-0.01, 0.01);
      break;
    case 'blossoms':
      p.s = rand(4, 8); p.vy = rand(0.4, 0.9); p.vx = rand(0.1, 0.5); p.a = rand(0.5, 0.9);
      p.rot = rand(0, 6); p.vr = rand(-0.03, 0.03);
      p.c = ['#f9a8d4', '#fbcfe8', '#f472b6', '#fde2ef'][Math.floor(rand(0, 4))];
      break;
    case 'leaves':
      p.s = rand(6, 12); p.vy = rand(0.5, 1.1); p.vx = rand(-0.3, 0.3); p.a = rand(0.6, 0.95);
      p.rot = rand(0, 6); p.vr = rand(-0.04, 0.04);
      p.c = ['#f59e0b', '#ea580c', '#b45309', '#dc2626', '#ca8a04'][Math.floor(rand(0, 5))];
      break;
    case 'sun':
      p.y = initial ? rand(0, H) : H + 10;
      p.s = rand(1, 3.2); p.vy = -rand(0.12, 0.4); p.vx = rand(-0.1, 0.1); p.a = rand(0.15, 0.6);
      break;
    case 'stars':
      p.y = rand(0, H); p.s = rand(0.5, 1.8); p.vy = 0; p.vx = 0; p.a = rand(0.2, 0.9); p.tw = rand(0.01, 0.04);
      break;
  }
  return p;
}

function count() {
  const base = { snow: 140, blossoms: 45, leaves: 35, sun: 70, stars: 160 }[kind] || 0;
  return Math.round(base * (settings.effectAmount / 50) * (W * H) / (1920 * 1080));
}

function resize() {
  dpr = window.devicePixelRatio || 1;
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawLeaf(p) {
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.globalAlpha = p.a; ctx.fillStyle = p.c;
  ctx.beginPath();
  ctx.moveTo(0, -p.s);
  ctx.quadraticCurveTo(p.s * 0.9, -p.s * 0.2, 0, p.s);
  ctx.quadraticCurveTo(-p.s * 0.9, -p.s * 0.2, 0, -p.s);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 0.8;
  ctx.beginPath(); ctx.moveTo(0, -p.s * 0.8); ctx.lineTo(0, p.s * 1.25); ctx.stroke();
  ctx.restore();
}

function drawPetal(p) {
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.globalAlpha = p.a; ctx.fillStyle = p.c;
  ctx.beginPath();
  ctx.ellipse(0, 0, p.s, p.s * 0.55 * Math.abs(Math.cos(p.t * 0.05)) + 1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function frame(now) {
  raf = requestAnimationFrame(frame);
  if (now - last < 33) return; // ca. 30 Bilder pro Sekunde, spart Strom
  const dt = Math.min(3, (now - last) / 16.7);
  last = now;
  ctx.clearRect(0, 0, W, H);

  if (kind === 'sun') {
    const g = ctx.createRadialGradient(W * 0.92, -H * 0.05, 0, W * 0.92, -H * 0.05, H * 0.9);
    g.addColorStop(0, 'rgba(255, 200, 90, .16)'); g.addColorStop(1, 'rgba(255, 200, 90, 0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  const target = count();
  while (parts.length < target) parts.push(make(true));
  if (parts.length > target) parts.length = target;

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    p.t += dt;
    if (kind === 'stars') {
      const a = p.a * (0.55 + 0.45 * Math.sin(p.t * p.tw));
      ctx.globalAlpha = a; ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, 7); ctx.fill();
      continue;
    }
    p.y += p.vy * dt;
    p.x += (p.vx + Math.sin(p.t * 0.02) * 0.3) * dt;
    if (p.vr) p.rot += p.vr * dt;
    if (p.y > H + 20 || p.y < -30 || p.x < -30 || p.x > W + 30) { parts[i] = make(false); if (kind === 'sun') parts[i].x = rand(0, W); continue; }

    if (kind === 'snow') {
      ctx.globalAlpha = p.a; ctx.fillStyle = '#e9eeff';
      if (p.glyph) {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.font = `${p.s}px "Segoe UI Symbol", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('❄', 0, 0); ctx.restore();
      } else { ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, 7); ctx.fill(); }
    } else if (kind === 'blossoms') drawPetal(p);
    else if (kind === 'leaves') drawLeaf(p);
    else if (kind === 'sun') {
      ctx.globalAlpha = p.a * (0.6 + 0.4 * Math.sin(p.t * 0.05));
      ctx.fillStyle = '#ffd27a';
      ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, 7); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

export function applyEffect() {
  if (!canvas) {
    canvas = document.getElementById('fx');
    ctx = canvas.getContext('2d');
    resize();
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else if (!raf && kind !== 'none') raf = requestAnimationFrame(frame);
    });
  }
  const next = activeEffect();
  if (next !== kind) parts = [];
  kind = next;
  document.body.classList.toggle('snowcaps', kind === 'snow' && settings.snowCaps);
  cancelAnimationFrame(raf); raf = 0;
  ctx.clearRect(0, 0, W, H);
  if (kind !== 'none') raf = requestAnimationFrame(frame);
}
