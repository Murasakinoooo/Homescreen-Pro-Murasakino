// Zusaetzliche Widgets: League, Spielzeit, To-do, Timer/Wecker, Netzwerk, Schnellaktionen, Live-Streams.
import { icon } from './icons.js';
import { invoke, isApp } from './api.js';
import { settings, todos, saveTodos, playtime, alarms, saveAlarms, uid } from './store.js';
import { state, on, loadLeague, loadStreams, pollAudio, dayKey, pad, profileUrl } from './data.js';
import { toast, openSettings } from './ui.js';
import { esc } from './widgets.js';

const QUEUES = { 420: 'Solo/Duo', 440: 'Flex', 400: 'Normal', 430: 'Normal', 490: 'Quickplay', 450: 'ARAM', 1700: 'Arena', 1900: 'URF', 900: 'ARURF', 1020: 'One for All' };
const TIERS = { IRON: 'Eisen', BRONZE: 'Bronze', SILVER: 'Silber', GOLD: 'Gold', PLATINUM: 'Platin', EMERALD: 'Smaragd', DIAMOND: 'Diamant', MASTER: 'Meister', GRANDMASTER: 'Großmeister', CHALLENGER: 'Herausforderer' };
const TIER_COLORS = { IRON: '#6b6b6b', BRONZE: '#a0623b', SILVER: '#9fb3c8', GOLD: '#e5b54a', PLATINUM: '#3fb6a8', EMERALD: '#2fbf71', DIAMOND: '#6f8cff', MASTER: '#b05cf0', GRANDMASTER: '#e5484d', CHALLENGER: '#f4c874' };

function ago(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  if (h < 24) return `vor ${h} Std.`;
  return `vor ${Math.round(h / 24)} T.`;
}
const fmtDur = (sec) => {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h ? `${h} h ${pad(m)} min` : `${m} min`;
};
const fmtRate = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB/s` : `${Math.round(b / 1e3)} KB/s`);
const toMbit = (b) => ((b * 8) / 1e6).toFixed(1);

function sparkline(values, color, max) {
  const v = values.filter((x) => x != null);
  if (v.length < 2) return '';
  const m = max || Math.max(...v, 1);
  const pts = values.map((x, i) => (x == null ? null : `${((i / (values.length - 1)) * 100).toFixed(2)},${(28 - (x / m) * 26).toFixed(2)}`)).filter(Boolean);
  return `<svg viewBox="0 0 100 30" preserveAspectRatio="none" class="spark"><polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
}

// Kurzer Signalton (ohne Datei) fuer Timer und Wecker
let audioCtx;
function beep(times = 3) {
  try {
    audioCtx ||= new AudioContext();
    for (let i = 0; i < times; i++) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      const t = audioCtx.currentTime + i * 0.45;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + 0.4);
    }
  } catch { /* ohne Ton */ }
}
function ring(title, text) {
  beep(4);
  if (isApp) invoke('show_window');
  const el = document.createElement('div');
  el.className = 'alarm-pop';
  el.innerHTML = `<div class="alarm-box">${icon('alarm')}<h2>${esc(title)}</h2><p>${esc(text)}</p><button class="btn primary">OK</button></div>`;
  el.querySelector('button').onclick = () => el.remove();
  document.body.appendChild(el);
}

// Timer-Zustand lebt ausserhalb der Karte, damit er beim Umsortieren weiterlaeuft
const timer = { mode: 'timer', end: 0, left: 0, running: false, total: 0, pomo: { phase: 'work', round: 1 } };
const POMO = { work: 25 * 60, break: 5 * 60, long: 15 * 60 };
setInterval(() => {
  if (timer.running && Date.now() >= timer.end) {
    timer.running = false; timer.left = 0;
    if (timer.mode === 'pomo') {
      const p = timer.pomo;
      if (p.phase === 'work') {
        p.phase = p.round % 4 === 0 ? 'long' : 'break';
        ring('Pause!', p.phase === 'long' ? '15 Minuten lange Pause.' : '5 Minuten Pause.');
      } else {
        p.phase = 'work'; p.round++;
        ring('Weiter geht’s', `Fokus-Runde ${p.round} startet.`);
      }
      startTimer(POMO[p.phase]);
    } else ring('Zeit ist um!', 'Dein Timer ist abgelaufen.');
  }
  // Wecker
  const n = new Date(); const hm = `${pad(n.getHours())}:${pad(n.getMinutes())}`;
  for (const a of alarms) {
    if (a.on && a.time === hm && a.last !== dayKey(n) && n.getSeconds() < 5) {
      a.last = dayKey(n); saveAlarms();
      ring('Wecker', `${a.time}${a.label ? ' · ' + a.label : ''}`);
    }
  }
}, 1000);
function startTimer(sec) { timer.total = sec; timer.end = Date.now() + sec * 1000; timer.running = true; }

export const WIDGETS2 = {
  // ---------------------------------------------------------------- League of Legends
  league: {
    mount(body, head) {
      head.querySelector('.title').textContent = 'League of Legends';
      head.querySelector('.actions').innerHTML = `<button class="btn small" data-log title="Profil auf League of Graphs öffnen">League of Graphs ${icon('external')}</button><button class="icon-btn" data-r title="Aktualisieren">${icon('refresh')}</button><button class="icon-btn" data-s title="Einrichten">${icon('settings')}</button>`;
      head.querySelector('[data-r]').onclick = () => loadLeague();
      head.querySelector('[data-log]').onclick = () => {
        const u = profileUrl();
        if (!u) return openSettings('league');
        invoke('launch', { target: u, args: '' });
      };
      head.querySelector('[data-s]').onclick = () => openSettings('league');
      const draw = () => {
        const L = state.league;
        if (!L && state.leagueError === 'CLIENT_CLOSED') {
          body.innerHTML = `<div class="empty"><b style="color:var(--text)">Starte einmal den League-Client</b>Dein Rang und deine letzten Spiele werden automatisch aus dem Client gelesen, kein Schlüssel nötig. Danach bleiben die Daten auch sichtbar, wenn der Client zu ist.<button class="btn small" data-set>Einstellungen</button></div>`;
          body.querySelector('[data-set]').onclick = () => openSettings('league');
          return;
        }
        if (state.leagueError && !L) { body.innerHTML = `<div class="empty" style="color:var(--warn)">${esc(state.leagueError)}<button class="btn small" data-set>Einstellungen</button></div>`; body.querySelector('[data-set]').onclick = () => openSettings('league'); return; }
        if (!L) { body.innerHTML = '<div class="empty">Lade Daten von Riot …</div>'; return; }
        const solo = L.entries.find((e) => e.queueType === 'RANKED_SOLO_5x5');
        const flex = L.entries.find((e) => e.queueType === 'RANKED_FLEX_SR');
        const rank = (e, label) => e ? `<div class="lol-rank" style="--tc:${TIER_COLORS[e.tier] || '#888'}">
            <div class="emblem">${(TIERS[e.tier] || e.tier).slice(0, 1)}</div>
            <div><small>${label}</small><b>${TIERS[e.tier] || e.tier} ${['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(e.tier) ? '' : e.rank}</b>
            <span>${e.leaguePoints} LP · ${e.wins}S ${e.losses}N · <b style="color:${e.wins / (e.wins + e.losses) >= 0.5 ? 'var(--good)' : 'var(--bad)'}">${Math.round((e.wins / Math.max(1, e.wins + e.losses)) * 100)} %</b></span></div></div>`
          : `<div class="lol-rank" style="--tc:#555"><div class="emblem">–</div><div><small>${label}</small><b>Unranked</b></div></div>`;
        const wins = L.matches.filter((m) => m.win).length;
        body.innerHTML = `
          <div class="lol-top">
            <img class="lol-icon" src="https://ddragon.leagueoflegends.com/cdn/${L.ver}/img/profileicon/${L.icon}.png" alt="" onerror="this.style.visibility='hidden'">
            <div><b style="font-size:16px">${esc(L.name)}</b> <span style="color:var(--muted)">#${esc(L.tag)}</span><div style="color:var(--muted);font-size:12px">Level ${L.level}${L.matches.length ? ` · letzte ${L.matches.length}: <b style="color:var(--text)">${wins}S ${L.matches.length - wins}N</b>` : ''}</div></div>
            ${state.leagueError ? `<span style="margin-left:auto;color:var(--warn);font-size:11.5px">${esc(state.leagueError)}</span>` : state.leagueNote ? `<span style="margin-left:auto;color:var(--dim);font-size:11px;text-align:right">${esc(state.leagueNote)}</span>` : ''}
          </div>
          <div class="lol-ranks">${rank(solo, 'Solo/Duo')}${rank(flex, 'Flex')}</div>
          <div class="lol-matches">${L.matches.map((m) => `
            <div class="lol-m ${m.win ? 'win' : 'loss'}" title="${QUEUES[m.queue] || 'Spiel'} · ${ago(m.end)}">
              <img src="https://ddragon.leagueoflegends.com/cdn/${L.ver}/img/champion/${m.champ}.png" alt="" onerror="this.style.visibility='hidden'">
              <b>${m.k}/${m.d}/${m.a}</b><small>${QUEUES[m.queue] || 'Spiel'}</small><small>${ago(m.end)}</small>
            </div>`).join('')}</div>`;
      };
      draw();
      return on('league', draw);
    },
  },

  // ---------------------------------------------------------------- Spielzeit
  playtime: {
    mount(body, head) {
      head.querySelector('.title').textContent = 'Spielzeit';
      head.querySelector('.actions').innerHTML = `<div class="seg"><button data-p="today">Heute</button><button data-p="week" class="on">Woche</button></div>`;
      let period = 'week';
      head.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => { period = b.dataset.p; head.querySelectorAll('[data-p]').forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
      const draw = () => {
        const now = new Date();
        const days = [];
        if (period === 'today') days.push(dayKey(now));
        else { const mon = new Date(now); mon.setDate(now.getDate() - ((now.getDay() + 6) % 7)); for (let i = 0; i < 7; i++) { const d = new Date(mon); d.setDate(mon.getDate() + i); days.push(dayKey(d)); } }
        const sums = {};
        for (const k of days) for (const [id, sec] of Object.entries(playtime[k] || {})) sums[id] = (sums[id] || 0) + sec;
        const rows = Object.entries(sums).filter(([, v]) => v >= 60).sort((a, b) => b[1] - a[1]);
        const total = rows.reduce((a, [, s]) => a + s, 0);
        const max = rows[0]?.[1] || 1;
        body.innerHTML = `<div class="pt-total">${fmtDur(total)}<small>${period === 'today' ? 'heute gespielt' : 'diese Woche gespielt'}</small></div>
          ${rows.length ? rows.map(([id, sec]) => {
            const g = settings.games.find((x) => x.id === id);
            return `<div class="pt-row"><span class="pt-name">${esc(g?.icon || '🎮')} ${esc(g?.name || 'Spiel')}</span><span class="pt-bar"><i style="width:${(sec / max) * 100}%;background:${esc(g?.color || 'var(--accent)')}"></i></span><span class="pt-val">${fmtDur(sec)}</span></div>`;
          }).join('') : '<div class="empty">Noch keine Spielzeit erfasst. Gezählt wird automatisch, sobald ein Spiel aus deinen Spiele-Kacheln läuft.</div>'}`;
      };
      draw();
      const a = on('playtime', draw), b = on('newday', draw);
      return () => { a(); b(); };
    },
  },

  // ---------------------------------------------------------------- To-do
  todo: {
    mount(body, head) {
      head.querySelector('.title').textContent = 'To-do';
      head.querySelector('.actions').innerHTML = `<button class="btn small" data-clear title="Erledigte löschen">${icon('trash')} Erledigte</button>`;
      head.querySelector('[data-clear]').onclick = () => { for (let i = todos.length - 1; i >= 0; i--) if (todos[i].done) todos.splice(i, 1); saveTodos(); draw(); };
      const draw = () => {
        const open = todos.filter((t) => !t.done).length;
        body.innerHTML = `<form class="add-row" style="margin-bottom:10px"><input class="grow" placeholder="Neue Aufgabe …" autocomplete="off"><button class="btn small primary" type="submit">${icon('plus')}</button></form>
          <div class="todos">${todos.map((t) => `<label class="todo ${t.done ? 'done' : ''}"><input type="checkbox" data-t="${t.id}" ${t.done ? 'checked' : ''}><span class="box">${icon('check')}</span><span class="tx">${esc(t.text)}</span><button type="button" class="icon-btn" data-del="${t.id}">${icon('x')}</button></label>`).join('')
            || '<div class="empty">Nichts zu tun 🎉</div>'}</div>
          <div class="drop-hint">${open} offen · ${todos.length - open} erledigt</div>`;
        body.querySelector('form').onsubmit = (e) => {
          e.preventDefault(); const inp = e.target.querySelector('input'); const v = inp.value.trim(); if (!v) return;
          todos.unshift({ id: uid(), text: v, done: false }); saveTodos(); draw(); body.querySelector('form input').focus();
        };
        body.querySelectorAll('[data-t]').forEach((c) => (c.onchange = () => { todos.find((t) => t.id === c.dataset.t).done = c.checked; saveTodos(); draw(); }));
        body.querySelectorAll('[data-del]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); const i = todos.findIndex((t) => t.id === b.dataset.del); todos.splice(i, 1); saveTodos(); draw(); }));
      };
      draw();
      return () => {};
    },
  },

  // ---------------------------------------------------------------- Timer, Pomodoro, Wecker
  timer: {
    mount(body, head) {
      head.querySelector('.title').textContent = 'Timer & Wecker';
      head.querySelector('.actions').innerHTML = `<div class="seg"><button data-m="timer">Timer</button><button data-m="pomo">Pomodoro</button><button data-m="alarm">Wecker</button></div>`;
      const segs = head.querySelectorAll('[data-m]');
      const setSeg = () => segs.forEach((b) => b.classList.toggle('on', b.dataset.m === timer.mode));
      segs.forEach((b) => (b.onclick = () => { if (timer.running && b.dataset.m !== timer.mode && b.dataset.m !== 'alarm') { timer.running = false; } timer.mode = b.dataset.m; setSeg(); build(); }));
      const remaining = () => (timer.running ? Math.max(0, (timer.end - Date.now()) / 1000) : timer.left);
      const fmt = (s) => { s = Math.ceil(s); const h = Math.floor(s / 3600); return `${h ? h + ':' : ''}${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`; };
      const build = () => {
        setSeg();
        if (timer.mode === 'alarm') {
          body.innerHTML = `<div class="alarms">${alarms.map((a) => `<div class="alarm-row"><b>${a.time}</b><span>${esc(a.label || '')}</span>
              <label class="switch"><input type="checkbox" data-on="${a.id}" ${a.on ? 'checked' : ''}><span></span></label><button class="icon-btn" data-del="${a.id}">${icon('trash')}</button></div>`).join('') || '<div class="empty">Noch kein Wecker gestellt.</div>'}</div>
            <form class="add-row" style="margin-top:10px"><input type="time" required><input class="grow" placeholder="Beschriftung (optional)"><button class="btn small primary">${icon('plus')}</button></form>
            <div class="drop-hint">Klingelt, solange der Homescreen läuft (auch ausgeblendet).</div>`;
          body.querySelector('form').onsubmit = (e) => {
            e.preventDefault(); const [t, l] = e.target.querySelectorAll('input');
            alarms.push({ id: uid(), time: t.value, label: l.value.trim(), on: true }); saveAlarms(); build(); toast('Wecker gestellt: ' + t.value);
          };
          body.querySelectorAll('[data-on]').forEach((c) => (c.onchange = () => { alarms.find((a) => a.id === c.dataset.on).on = c.checked; saveAlarms(); }));
          body.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => { alarms.splice(alarms.findIndex((a) => a.id === b.dataset.del), 1); saveAlarms(); build(); }));
          return;
        }
        const pomo = timer.mode === 'pomo';
        body.innerHTML = `
          <div class="tm-big"></div>
          <div class="tm-sub">${pomo ? `<span class="tm-phase"></span>` : ''}</div>
          <div class="progress" style="margin:10px 0 14px"><i class="tm-prog" style="background:var(--accent)"></i></div>
          ${pomo ? '' : `<div class="tm-presets">${[1, 5, 10, 15, 30, 60].map((m) => `<button class="btn small" data-min="${m}">${m} min</button>`).join('')}</div>`}
          <div class="controls" style="margin-top:12px">
            <button data-a="reset" title="Zurücksetzen">${icon('restart')}</button>
            <button data-a="toggle" class="main-btn" title="Start/Pause"></button>
            ${pomo ? `<button data-a="skip" title="Phase überspringen">${icon('next')}</button>` : `<button data-a="plus" title="+1 Minute">${icon('plus')}</button>`}
          </div>`;
        body.querySelectorAll('[data-min]').forEach((b) => (b.onclick = () => { startTimer(+b.dataset.min * 60); tick(); }));
        body.querySelector('[data-a=toggle]').onclick = () => {
          if (timer.running) { timer.left = remaining(); timer.running = false; }
          else if (timer.left > 0) { timer.end = Date.now() + timer.left * 1000; timer.running = true; }
          else if (pomo) { startTimer(POMO[timer.pomo.phase]); }
          else { startTimer(5 * 60); }
          tick();
        };
        body.querySelector('[data-a=reset]').onclick = () => { timer.running = false; timer.left = 0; timer.total = 0; if (pomo) timer.pomo = { phase: 'work', round: 1 }; tick(); };
        const plus = body.querySelector('[data-a=plus]');
        if (plus) plus.onclick = () => { if (timer.running) { timer.end += 60000; timer.total += 60; } else { timer.left += 60; timer.total = Math.max(timer.total, timer.left); } tick(); };
        const skip = body.querySelector('[data-a=skip]');
        if (skip) skip.onclick = () => { timer.end = Date.now(); timer.running = true; };
        tick();
      };
      const tick = () => {
        if (timer.mode === 'alarm') return;
        const big = body.querySelector('.tm-big'); if (!big) return;
        const rem = remaining();
        const pomo = timer.mode === 'pomo';
        big.textContent = fmt(rem || (pomo && !timer.total ? POMO[timer.pomo.phase] : 0));
        body.querySelector('.tm-prog').style.width = (timer.total ? (1 - rem / timer.total) * 100 : 0) + '%';
        const ph = body.querySelector('.tm-phase');
        if (ph) ph.textContent = `${timer.pomo.phase === 'work' ? 'Fokus' : timer.pomo.phase === 'long' ? 'Lange Pause' : 'Pause'} · Runde ${timer.pomo.round}`;
        body.querySelector('[data-a=toggle]').innerHTML = icon(timer.running ? 'pause' : 'play');
      };
      build();
      return on('tick', tick);
    },
  },

  // ---------------------------------------------------------------- Netzwerk
  network: {
    mount(body, head) {
      head.querySelector('.title').textContent = 'Netzwerk';
      const draw = () => {
        const n = state.net, p = state.ping;
        const pc = p == null ? 'var(--bad)' : p < 40 ? 'var(--good)' : p < 90 ? 'var(--warn)' : 'var(--bad)';
        body.innerHTML = `
          <div class="net-ping"><span class="val" style="color:${pc}">${p == null ? '–' : Math.round(p)}</span><small>ms Ping</small>
            <span class="host">${esc(settings.pingHost || '1.1.1.1')}${p == null ? ' · keine Verbindung' : ''}</span></div>
          <div class="spark-wrap">${sparkline(state.pingHistory, pc)}</div>
          <div class="net-rates">
            <div>${icon('arrowDown')}<b>${n ? toMbit(n.down) : '–'}</b><small>Mbit/s Download · ${n ? fmtRate(n.down) : ''}</small>${sparkline(state.netHistory.map((x) => x.down), '#38bdf8')}</div>
            <div>${icon('arrowUp')}<b>${n ? toMbit(n.up) : '–'}</b><small>Mbit/s Upload · ${n ? fmtRate(n.up) : ''}</small>${sparkline(state.netHistory.map((x) => x.up), '#a78bfa')}</div>
          </div>`;
      };
      draw();
      return on('net', draw);
    },
  },

  // ---------------------------------------------------------------- Schnellaktionen
  quick: {
    mount(body, head) {
      head.querySelector('.title').textContent = 'Schnellaktionen';
      let dragging = false;
      const draw = () => {
        const a = state.audio;
        body.innerHTML = `
          <div class="vol-row">
            <button class="icon-btn" data-mute title="Stumm">${icon(a?.muted ? 'mute' : 'volume')}</button>
            <input type="range" min="0" max="100" value="${a ? Math.round(a.volume * 100) : 50}" data-vol>
            <b class="vol-val">${a ? Math.round(a.volume * 100) : '–'}</b>
          </div>
          <select class="input" data-dev style="width:100%;margin-top:10px">${(a?.devices || []).map((d) => `<option value="${esc(d.id)}" ${d.default ? 'selected' : ''}>${esc(d.name)}</option>`).join('') || '<option>Audiogeräte werden geladen …</option>'}</select>
          <div class="q-grid">
            <button class="q-btn" data-p="lock">${icon('lock')}<span>Sperren</span></button>
            <button class="q-btn" data-p="sleep">${icon('moonz')}<span>Energie sparen</span></button>
            <button class="q-btn" data-p="restart">${icon('restart')}<span>Neustart</span></button>
            <button class="q-btn danger" data-p="shutdown">${icon('power')}<span>Herunter&shy;fahren</span></button>
          </div>`;
        const vol = body.querySelector('[data-vol]');
        vol.onpointerdown = () => (dragging = true);
        vol.onpointerup = () => (dragging = false);
        vol.oninput = () => { body.querySelector('.vol-val').textContent = vol.value; invoke('set_volume', { level: vol.value / 100 }); if (state.audio) state.audio.volume = vol.value / 100; };
        body.querySelector('[data-mute]').onclick = async () => { await invoke('set_mute', { mute: !state.audio?.muted }); pollAudio(); };
        body.querySelector('[data-dev]').onchange = async (e) => {
          const ok = await invoke('set_audio_device', { id: e.target.value });
          toast(ok ? 'Audiogerät gewechselt' : 'Wechsel nicht möglich', !ok); pollAudio();
        };
        body.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => {
          if (!b.dataset.armed && b.dataset.p !== 'lock') {
            b.dataset.armed = '1'; b.classList.add('armed'); b.querySelector('span').textContent = 'Sicher? Nochmal';
            setTimeout(() => draw(), 3000); return;
          }
          invoke('power', { action: b.dataset.p }).catch((e) => toast(String(e), true));
        }));
      };
      draw();
      return on('audio', () => { if (!dragging && !body.contains(document.activeElement)) draw(); });
    },
  },

  // ---------------------------------------------------------------- Live-Streams
  streams: {
    mount(body, head) {
      head.querySelector('.title').textContent = 'Live-Streams';
      head.querySelector('.actions').innerHTML = `<button class="icon-btn" data-r title="Aktualisieren">${icon('refresh')}</button><button class="icon-btn" data-s title="Streamer verwalten">${icon('edit')}</button>`;
      head.querySelector('[data-r]').onclick = () => { loadStreams(); toast('Wird aktualisiert …'); };
      head.querySelector('[data-s]').onclick = () => openSettings('streams');
      const draw = () => {
        if (!settings.streamers.length) {
          body.innerHTML = `<div class="empty"><b style="color:var(--text)">Wer ist gerade live?</b>Füge deine Lieblings-Streamer von Twitch oder YouTube hinzu.<button class="btn small primary" data-set>Streamer hinzufügen</button></div>`;
          body.querySelector('[data-set]').onclick = () => openSettings('streams'); return;
        }
        const list = [...state.streams].sort((a, b) => b.live - a.live);
        body.innerHTML = `<div class="streams">${list.map((s) => `
          <button class="stream ${s.live ? 'live' : ''}" data-url="${esc(s.url)}">
            <span class="plat ${s.platform}">${s.platform === 'Twitch' ? 'TW' : 'YT'}</span>
            <span class="st-txt"><b>${esc(s.name)}</b><small>${s.error ? 'nicht erreichbar' : s.live ? esc([s.game, s.title].filter(Boolean).join(' · ') || 'live') : 'offline'}</small></span>
            ${s.live ? `<span class="live-badge">LIVE${s.uptime ? ' · ' + esc(s.uptime) : ''}</span>` : ''}
          </button>`).join('') || '<div class="empty">Wird geladen …</div>'}</div>`;
        body.querySelectorAll('[data-url]').forEach((b) => (b.onclick = () => invoke('launch', { target: b.dataset.url, args: '' })));
      };
      draw();
      return on('streams', draw);
    },
  },
};
