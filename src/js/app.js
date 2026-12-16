// Hauptprogramm der Oberflaeche: baut Seitenleiste, Kopfbereich, Widgets und rechte Leiste auf.
import { icon } from './icons.js';
import { invoke, isApp, listen, onFileDrop } from './api.js';
import { settings, saveSettings, onSettings, WIDGETS, SIZES, uid } from './store.js';
import { state, on, emit, startPolling, eventsOn, dayKey, pad, mediaControl, loadWeather, refreshDiscord } from './data.js';
import { applyEffect, currentSeason, activeEffect, SEASONS } from './effects.js';
import { WIDGET_IMPL, esc, weatherInfo, isoWeek } from './widgets.js';
import { WIDGETS2 } from './widgets2.js';
import { applyBackground } from './background.js';
Object.assign(WIDGET_IMPL, WIDGETS2);
import { initSettings, open as openSettingsModal, BACKGROUNDS, prettyKey } from './settings.js';
import { toast } from './ui.js';

const $ = (s) => document.querySelector(s);

// ---------------------------------------------------------------- Farben
function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function lighten(hex, f) {
  const [r, g, b] = hexToRgb(hex);
  const m = (c) => Math.round(c + (255 - c) * f);
  return `rgb(${m(r)}, ${m(g)}, ${m(b)})`;
}

function applyTheme() {
  const root = document.documentElement.style;
  const [r, g, b] = hexToRgb(settings.accent);
  root.setProperty('--accent', settings.accent);
  root.setProperty('--accent-rgb', `${r}, ${g}, ${b}`);
  root.setProperty('--accent-2', lighten(settings.accent, 0.32));
  const bg = BACKGROUNDS[settings.background] || BACKGROUNDS.black;
  ['--bg', '--bg-side', '--card', '--card-2', '--line', '--line-2'].forEach((k, i) => root.setProperty(k, bg.v[i]));
  document.body.classList.toggle('bg-gradient', !!bg.gradient);
  document.body.classList.toggle('glass', !!settings.glass);
  const app = $('#app');
  app.style.zoom = settings.scale;
  app.style.height = `calc(100vh / ${settings.scale})`;
  app.classList.toggle('no-right', !settings.rightbar);
}

// ---------------------------------------------------------------- Navigation
const PAGES = {
  home: { name: 'Übersicht', icon: 'grid' },
  calendar: { name: 'Kalender', icon: 'calendar' },
  notes: { name: 'Notizen', icon: 'note' },
  games: { name: 'Spiele', icon: 'gamepad' },
};
let page = 'home';
const pageCleanups = {};

function renderNav() {
  $('#nav').innerHTML = Object.entries(PAGES).map(([k, p]) => `<button data-page="${k}" class="${k === page ? 'active' : ''}">${icon(p.icon)} ${p.name}</button>`).join('')
    + `<button data-settings>${icon('settings')} Einstellungen</button>`;
  $('#nav').querySelectorAll('[data-page]').forEach((b) => (b.onclick = () => showPage(b.dataset.page)));
  $('#nav').querySelector('[data-settings]').onclick = () => openSettingsModal('general');
}

function showPage(p) {
  page = p;
  for (const k of Object.keys(PAGES)) $(`#page-${k}`).hidden = k !== p;
  if (p !== 'home') setEditing(false);
  $('#editBtn').hidden = p !== 'home';
  if (p !== 'home') {
    pageCleanups[p]?.();
    const host = $(`#page-${p}`);
    host.innerHTML = `<h2 class="page-title">${icon(PAGES[p].icon)} ${PAGES[p].name}</h2>`;
    const { card, cleanup } = makeCard(p, 'f', true);
    host.appendChild(card);
    pageCleanups[p] = cleanup;
  }
  renderNav();
  $('#main').scrollTop = 0;
}

// ---------------------------------------------------------------- Widget-Karten
function makeCard(id, size, full = false) {
  const card = document.createElement('div');
  card.className = `card ${size}${full ? ' full' : ''}`;
  card.dataset.id = id;
  card.innerHTML = `
    <div class="card-head">${icon(WIDGETS[id].icon)}<span class="title"></span><div class="actions"></div></div>
    <div class="card-body"></div>
    ${full ? '' : `<div class="edit-bar">
      <div class="name">${WIDGETS[id].name}</div>
      <button class="btn small grip" title="Gedrückt halten und verschieben">${icon('grip')} Verschieben</button>
      <select class="btn small" data-size>${Object.entries(SIZES).map(([k, v]) => `<option value="${k}" ${k === size ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <button class="btn small danger" data-hide>${icon('eyeoff')} Ausblenden</button>
    </div>`}`;
  const cleanup = WIDGET_IMPL[id].mount(card.querySelector('.card-body'), card.querySelector('.card-head'), { full }) || (() => {});
  return { card, cleanup };
}

let gridCleanups = [];
function renderGrid() {
  gridCleanups.forEach((c) => c());
  gridCleanups = [];
  const grid = $('#grid');
  grid.innerHTML = '';
  for (const w of settings.layout) {
    if (!w.on || !WIDGET_IMPL[w.id]) continue;
    const { card, cleanup } = makeCard(w.id, w.size);
    gridCleanups.push(cleanup);
    grid.appendChild(card);
    card.querySelector('[data-size]').onchange = (e) => { w.size = e.target.value; saveSettings('layout'); renderGrid(); };
    card.querySelector('[data-hide]').onclick = () => { w.on = false; saveSettings('layout'); renderGrid(); renderEditHint(); };
    card.querySelector('.grip').onpointerdown = (e) => startDrag(e, w.id, card);
  }
}

// ---------------------------------------------------------------- Layout bearbeiten (Ziehen & Ablegen)
let editing = false;
function setEditing(v) {
  editing = v;
  document.body.classList.toggle('editing', v);
  $('#editBtn').classList.toggle('on', v);
  $('#editBtn').innerHTML = v ? `${icon('check')} Fertig` : `${icon('layout')} Layout`;
  renderEditHint();
}
function renderEditHint() {
  const hidden = settings.layout.filter((w) => !w.on);
  $('#editHint').innerHTML = `${icon('info')} <span>Karten am Griff „Verschieben“ ziehen, Größe wählen oder ausblenden.</span>
    ${hidden.length ? `<span style="margin-left:auto;color:var(--muted)">Hinzufügen:</span>${hidden.map((w) => `<button class="btn small" data-show="${w.id}">${icon('plus')} ${WIDGETS[w.id].name}</button>`).join('')}` : ''}`;
  $('#editHint').querySelectorAll('[data-show]').forEach((b) => (b.onclick = () => {
    settings.layout.find((w) => w.id === b.dataset.show).on = true;
    saveSettings('layout'); renderGrid(); renderEditHint();
  }));
}

function startDrag(e, id, card) {
  e.preventDefault();
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.textContent = WIDGETS[id].name;
  document.body.appendChild(ghost);
  card.classList.add('dragging');
  let target = null, after = false;
  const move = (ev) => {
    ghost.style.left = ev.clientX + 12 + 'px';
    ghost.style.top = ev.clientY + 12 + 'px';
    document.querySelectorAll('.drop-before, .drop-after').forEach((c) => c.classList.remove('drop-before', 'drop-after'));
    const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('#grid .card');
    target = el && el !== card ? el : null;
    if (target) {
      const r = target.getBoundingClientRect();
      after = ev.clientX > r.left + r.width / 2;
      target.classList.add(after ? 'drop-after' : 'drop-before');
    }
    const main = $('#main'); const mr = main.getBoundingClientRect();
    if (ev.clientY < mr.top + 60) main.scrollTop -= 12; else if (ev.clientY > mr.bottom - 60) main.scrollTop += 12;
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    ghost.remove();
    card.classList.remove('dragging');
    document.querySelectorAll('.drop-before, .drop-after').forEach((c) => c.classList.remove('drop-before', 'drop-after'));
    if (target) {
      const from = settings.layout.findIndex((w) => w.id === id);
      const [item] = settings.layout.splice(from, 1);
      let to = settings.layout.findIndex((w) => w.id === target.dataset.id);
      if (after) to++;
      settings.layout.splice(to, 0, item);
      saveSettings('layout');
      renderGrid();
    }
  };
  move(e);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

// ---------------------------------------------------------------- Kopfbereich
function greeting(h) {
  if (h < 5) return 'Gute Nacht';
  if (h < 11) return 'Guten Morgen';
  if (h < 14) return 'Hallo';
  if (h < 18) return 'Guten Tag';
  if (h < 22) return 'Guten Abend';
  return 'Gute Nacht';
}

function countdown(now) {
  const y = now.getFullYear();
  const list = [
    [new Date(y, 11, 24), 'Heiligabend'], [new Date(y, 11, 31), 'Silvester'], [new Date(y + 1, 0, 1), 'Neujahr'],
  ];
  const today = new Date(y, now.getMonth(), now.getDate());
  for (const [d, n] of list) {
    const days = Math.round((d - today) / 86400000);
    if (days === 0) return `Heute ist <b>${n}</b>!`;
    if (days > 0 && days <= 30) return `Noch <b>${days} ${days === 1 ? 'Tag' : 'Tage'}</b> bis ${n}`;
  }
  return '';
}

function renderHero() {
  const n = new Date();
  $('#bigTime').innerHTML = `${pad(n.getHours())}:${pad(n.getMinutes())}${settings.showSeconds ? `<small>${pad(n.getSeconds())}</small>` : ''}`;
  $('#greeting').textContent = `${greeting(n.getHours())}${settings.name ? ', ' + settings.name : ''}`;
  const season = SEASONS[currentSeason(n)];
  const eff = activeEffect();
  const pillIcon = { snow: 'snow', blossoms: 'flower', sun: 'sun', leaves: 'leaf', stars: 'star' }[eff] || season.icon;
  const MOOD = { snow: 'Winterzauber', blossoms: 'Frühlingsgefühle', sun: 'Sommerlaune', leaves: 'Herbststimmung', stars: 'Sternenhimmel' };
  const label = settings.effect === 'auto' || eff === season.effect || eff === 'none' ? season.label : MOOD[eff];
  $('#seasonPill').innerHTML = `${icon(pillIcon)} ${label}`;
  $('#seasonIco').innerHTML = icon(pillIcon);
  const todays = eventsOn(n).length;
  const w = state.weather?.current;
  const parts = [
    `Heute ist <b>${n.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</b>`,
    `KW ${isoWeek(n)}`,
    todays ? `<b>${todays} ${todays === 1 ? 'Termin' : 'Termine'}</b> heute` : 'keine Termine heute',
  ];
  if (w) parts.push(`${Math.round(w.temperature_2m)}° in ${esc(settings.weather.city)}`);
  const cd = countdown(n); if (cd) parts.push(cd);
  $('#heroLine').innerHTML = parts.join(' · ');
}

function renderRing() {
  const s = state.stats; if (!s) return;
  const c = 232.5;
  document.querySelector('#heroRing .bar').style.strokeDashoffset = c - (c * Math.min(100, s.cpu)) / 100;
  $('#ringVal').textContent = Math.round(s.cpu) + ' %';
  const up = s.uptime;
  $('#sideInfo').textContent = `PC an seit ${Math.floor(up / 3600)}:${pad(Math.floor((up % 3600) / 60))} h`;
}

// ---------------------------------------------------------------- Rechte Leiste
function renderRight() {
  if (!settings.rightbar) return;
  const now = new Date();
  const items = [];
  for (let i = 0; i < 21 && items.length < 7; i++) {
    const d = new Date(now); d.setDate(now.getDate() + i);
    for (const e of eventsOn(d)) {
      if (i === 0 && e.time && e.time < `${pad(now.getHours())}:${pad(now.getMinutes())}`) continue;
      items.push({ d, ...e });
    }
  }
  const dayLabel = (d) => {
    const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    return diff === 0 ? 'Heute' : diff === 1 ? 'Morgen' : d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
  };
  const w = state.weather;
  const m = state.media;
  const dc = state.discord;
  const online = dc.server && !dc.error ? (dc.server.members || []).slice(0, 6) : [];
  $('#rightbar').innerHTML = `
    <h3>${icon(SEASONS[currentSeason()].icon)} Heute <span class="live"><span class="dot on"></span>live</span></h3>
    <div class="panel"><h4>${icon('calendar')} Als Nächstes</h4>
      ${items.length ? items.slice(0, 7).map((e) => `<div class="agenda-item"><span class="n">${dayLabel(e.d)}${e.time ? ' ' + e.time : ''}</span><span class="nm">${esc(e.title)}</span></div>`).join('')
        : '<div class="empty">Keine Termine in den nächsten 3 Wochen</div>'}
    </div>
    ${w ? (() => { const wi = weatherInfo(w.current.weather_code, w.current.is_day); return `<div class="panel"><h4>${icon('pin')} ${esc(settings.weather.city)}</h4>
      <div class="mini-weather">${icon(wi.i)}<div><b>${Math.round(w.current.temperature_2m)}°</b><div style="color:var(--muted);font-size:12px">${wi.t} · ${Math.round(w.daily.temperature_2m_max[0])}° / ${Math.round(w.daily.temperature_2m_min[0])}°</div></div></div></div>`; })() : ''}
    ${m?.title ? `<div class="panel"><h4>${icon('music')} Läuft gerade</h4>
      <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(m.title)}</div>
      <div style="color:var(--muted);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(m.artist)}</div>
      <div class="controls" style="justify-content:flex-start;margin-top:10px">
        <button data-a="prev">${icon('prev')}</button><button data-a="toggle" class="main-btn" style="width:36px;height:36px">${icon(m.playing ? 'pause' : 'play')}</button><button data-a="next">${icon('next')}</button></div></div>` : ''}
    <div class="panel"><h4>${icon('chat')} Discord <span style="margin-left:auto;font-weight:500;font-size:12px;color:${dc.running ? 'var(--good)' : 'var(--muted)'}">${dc.running ? 'läuft' : 'aus'}</span></h4>
      ${online.length ? online.map((u, i) => `<div class="member"><span class="n">${i + 1}</span><div class="avatar">${u.avatar_url ? `<img src="${esc(u.avatar_url)}" alt="">` : esc((u.username || '?')[0])}<span class="dot ${u.status === 'online' ? 'on' : u.status === 'idle' ? 'idle' : 'dnd'}"></span></div><span>${esc(u.username)}</span></div>`).join('')
        : `<div class="empty">${dc.server ? 'Niemand online' : 'Server in den Einstellungen verbinden, um Online-Freunde zu sehen.'}</div>`}
    </div>`;
  $('#rightbar').querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => mediaControl(b.dataset.a)));
}

function renderSideStatus() {
  const dc = state.discord;
  const count = dc.server && !dc.error ? dc.server.presence_count : null;
  $('#sideDiscord').innerHTML = `<span class="dot ${dc.running ? 'on' : ''}"></span><span>${dc.running ? 'Discord läuft' : 'Discord geschlossen'}${count != null ? ` · ${count} online` : ''}</span>`;
}

function renderUser() {
  $('#userName').textContent = settings.name || 'Ich';
  $('#avatar').textContent = (settings.name || 'I').slice(0, 1).toUpperCase();
  $('#brandName').textContent = settings.brand || 'Homescreen';
}

// ---------------------------------------------------------------- Suche (Strg + K)
let results = [], selIdx = 0;
function renderSearch() {
  const q = $('#search').value.trim().toLowerCase();
  const box = $('#searchResults');
  if (!q) { box.hidden = true; return; }
  results = [
    ...settings.games.filter((g) => g.name.toLowerCase().includes(q)).map((g) => ({ label: g.name, hint: 'Spiel starten', ico: 'gamepad', run: () => invoke('launch', { target: g.target, args: g.args || '' }).then(() => { toast(g.name + ' wird gestartet …'); if (isApp) setTimeout(() => invoke('hide_window'), 800); }).catch(() => toast('Start fehlgeschlagen', true)) })),
    ...Object.entries(PAGES).filter(([, p]) => p.name.toLowerCase().includes(q)).map(([k, p]) => ({ label: p.name, hint: 'Seite', ico: p.icon, run: () => showPage(k) })),
    ...(['einstellungen', 'settings', 'farbe', 'design', 'schnee'].some((w) => w.startsWith(q) || q.startsWith(w)) ? [{ label: 'Einstellungen', hint: 'öffnen', ico: 'settings', run: () => openSettingsModal('general') }] : []),
    { label: `„${$('#search').value.trim()}“ im Web suchen`, hint: 'Google', ico: 'search', run: () => invoke('launch', { target: 'https://www.google.com/search?q=' + encodeURIComponent($('#search').value.trim()), args: '' }) },
  ];
  selIdx = Math.min(selIdx, results.length - 1);
  box.hidden = false;
  box.innerHTML = results.map((r, i) => `<button class="${i === selIdx ? 'sel' : ''}" data-r="${i}">${icon(r.ico)} ${esc(r.label)}<small>${r.hint}</small></button>`).join('');
  box.querySelectorAll('[data-r]').forEach((b) => (b.onmousedown = (e) => { e.preventDefault(); runResult(+b.dataset.r); }));
}
function runResult(i) {
  results[i]?.run();
  $('#search').value = ''; $('#search').blur(); renderSearch();
}

// ---------------------------------------------------------------- Spiele per Datei-Drop hinzufuegen
const DROP_COLORS = ['#6366f1', '#ec4899', '#14b8a6', '#f97316', '#22c55e', '#0ea5e9', '#eab308'];
function addDroppedFiles(paths) {
  let added = 0;
  for (const p of paths) {
    const file = p.split(/[\\/]/).pop();
    if (!/\.(exe|lnk|url|bat|cmd)$/i.test(file)) continue;
    const name = file.replace(/\.[^.]+$/, '');
    settings.games.push({ id: uid(), name, icon: '🎮', color: DROP_COLORS[settings.games.length % DROP_COLORS.length], target: p, args: '', process: /\.exe$/i.test(file) ? file : '' });
    added++;
  }
  if (added) {
    saveSettings('games');
    window.dispatchEvent(new Event('games-changed'));
    toast(added === 1 ? 'Spiel hinzugefügt' : `${added} Spiele hinzugefügt`);
  } else toast('Bitte eine Verknüpfung oder .exe-Datei ablegen', true);
}

// ---------------------------------------------------------------- Start
function init() {
  applyTheme();
  applyBackground();
  renderUser();
  renderNav();
  initSettings(onChange);
  applyEffect();
  renderGrid();
  renderHero();
  renderRight();
  setEditing(false);

  $('#searchIco').innerHTML = icon('search');
  $('#hideBtn').innerHTML = icon('minus');
  $('#hideBtn').title = `Ausblenden (${prettyKey(settings.shortcut)})`;
  $('#hideBtn').onclick = () => (isApp ? invoke('hide_window') : toast('Nur im Programm verfügbar'));
  $('#editBtn').onclick = () => setEditing(!editing);
  $('#minBtn').innerHTML = icon('minus');
  $('#minBtn').onclick = () => (isApp ? invoke('minimize_window') : toast('Nur im Programm verfügbar'));
  const drawFs = () => {
    $('#fsBtn').innerHTML = icon(settings.fullscreen ? 'shrink' : 'maximize');
    $('#fsBtn').title = settings.fullscreen ? 'Als kleines Fenster anzeigen' : 'Vollbild';
  };
  drawFs();
  $('#fsBtn').onclick = () => {
    settings.fullscreen = !settings.fullscreen;
    saveSettings('fullscreen');
    invoke('set_fullscreen', { fullscreen: settings.fullscreen });
    drawFs();
    toast(settings.fullscreen ? 'Vollbild' : 'Fenster-Modus: oben an der Titelleiste ziehen zum Verschieben');
  };
  $('#monBtn').innerHTML = icon('monitor');
  $('#monBtn').onclick = async () => {
    if (!isApp) return toast('Nur im Programm verfügbar');
    const [idx, count] = await invoke('move_to_monitor', { index: null });
    if (count < 2) return toast('Nur ein Bildschirm gefunden');
    settings.monitor = idx;
    saveSettings('monitor');
    toast(`Bildschirm ${idx + 1} von ${count} (wird gemerkt)`);
  };
  $('#addEventBtn').innerHTML = `${icon('plus')} Termin eintragen`;
  $('#addEventBtn').onclick = () => {
    showPage('calendar');
    $('#page-calendar .card-body').focusDay?.(new Date());
  };

  const search = $('#search');
  search.oninput = () => { selIdx = 0; renderSearch(); };
  search.onblur = () => setTimeout(() => ($('#searchResults').hidden = true), 100);
  search.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { selIdx = Math.min(results.length - 1, selIdx + 1); renderSearch(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { selIdx = Math.max(0, selIdx - 1); renderSearch(); e.preventDefault(); }
    if (e.key === 'Enter') runResult(selIdx);
    if (e.key === 'Escape') { search.value = ''; search.blur(); renderSearch(); }
  };
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); search.focus(); }
  });

  on('stats', renderRing);
  on('weather', () => { renderHero(); renderRight(); });
  on('events', () => { renderHero(); renderRight(); });
  on('discord', () => { renderSideStatus(); renderRight(); });
  let lastMediaKey = '';
  on('media', () => {
    const m = state.media; const key = m ? `${m.title}|${m.artist}|${m.playing}` : '';
    if (key !== lastMediaKey) { lastMediaKey = key; renderRight(); }
  });
  window.addEventListener('events-changed', () => { renderHero(); renderRight(); });

  let lastDay = dayKey(new Date());
  setInterval(() => {
    renderHero();
    emit('tick');
    const k = dayKey(new Date());
    if (k !== lastDay) { lastDay = k; emit('newday'); renderRight(); applyEffect(); }
  }, 1000);

  if (isApp) {
    invoke('set_shortcut', { accelerator: settings.shortcut }).catch((e) => toast(String(e), true));
    (async () => {
      if (settings.monitor != null) await invoke('move_to_monitor', { index: settings.monitor }).catch(() => {});
      if (!settings.fullscreen) invoke('set_fullscreen', { fullscreen: false });
    })();
    listen('open-settings', () => openSettingsModal('general'));
    onFileDrop(addDroppedFiles);
  }
  startPolling();
  if (isApp && settings.autoUpdate) setTimeout(() => checkForUpdate(false), 8000);
}

// ---------------------------------------------------------------- Automatische Updates
export async function checkForUpdate(manual) {
  try {
    const v = await invoke('check_update');
    if (!v) { if (manual) toast('Du hast die neueste Version'); return null; }
    const bar = document.createElement('div');
    bar.className = 'update-bar';
    bar.innerHTML = `${icon('download')} <span>Neue Version <b>${esc(v)}</b> ist da.</span><button class="btn small primary">Jetzt installieren</button><button class="icon-btn">${icon('x')}</button>`;
    bar.querySelector('.btn').onclick = async () => {
      bar.querySelector('span').textContent = 'Update wird geladen und installiert …';
      bar.querySelector('.btn').disabled = true;
      try { await invoke('install_update'); } catch (e) { toast('Update fehlgeschlagen: ' + e, true); bar.remove(); }
    };
    bar.querySelector('.icon-btn').onclick = () => bar.remove();
    document.querySelector('.update-bar')?.remove();
    $('#main').prepend(bar);
    return v;
  } catch (e) {
    if (manual) toast('Update-Prüfung fehlgeschlagen (Internet?)', true);
    return null;
  }
}
window.__checkForUpdate = checkForUpdate;

function onChange(key) {
  if (['accent', 'background', 'glass', 'scale', 'rightbar'].includes(key)) { applyTheme(); if (key === 'rightbar') renderRight(); if (key === 'accent') applyEffect(); }
  if (['effect', 'effectAmount', 'snowCaps'].includes(key)) { applyEffect(); renderHero(); }
  if (key === 'layout') renderGrid();
  if (key === 'name' || key === 'brand') { renderUser(); renderHero(); }
  if (key === 'showSeconds') renderHero();
  if (key === 'bg') applyBackground();
  if (key === 'fullscreen') { invoke('set_fullscreen', { fullscreen: settings.fullscreen }); $('#fsBtn').innerHTML = icon(settings.fullscreen ? 'shrink' : 'maximize'); }
}

init();
