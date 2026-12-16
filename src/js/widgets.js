// Alle Widgets. Jedes Widget hat eine "mount"-Funktion, die seinen Inhalt in eine Karte zeichnet.
import { icon } from './icons.js';
import { invoke, isApp } from './api.js';
import { settings, saveSettings, notes, saveNotes, events, saveEvents, uid } from './store.js';
import { state, on, mediaControl, eventsOn, dayKey, pad } from './data.js';
import { toast, openSettings } from './ui.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (sec) => { sec = Math.max(0, Math.floor(sec || 0)); return `${Math.floor(sec / 60)}:${pad(sec % 60)}`; };
const GB = (b) => (b / 1024 ** 3).toFixed(1);
const DAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

export function weatherInfo(code, isDay = 1) {
  if (code === 0) return { t: isDay ? 'Klar' : 'Klare Nacht', i: isDay ? 'sun' : 'moon' };
  if (code === 1) return { t: 'Überwiegend klar', i: isDay ? 'partly' : 'moon' };
  if (code === 2) return { t: 'Teilweise bewölkt', i: 'partly' };
  if (code === 3) return { t: 'Bedeckt', i: 'cloud' };
  if (code === 45 || code === 48) return { t: 'Nebel', i: 'fog' };
  if (code >= 51 && code <= 57) return { t: 'Nieselregen', i: 'rain' };
  if (code >= 61 && code <= 67) return { t: 'Regen', i: 'rain' };
  if (code >= 71 && code <= 77) return { t: 'Schnee', i: 'snowcloud' };
  if (code >= 80 && code <= 82) return { t: 'Regenschauer', i: 'rain' };
  if (code === 85 || code === 86) return { t: 'Schneeschauer', i: 'snowcloud' };
  if (code >= 95) return { t: 'Gewitter', i: 'storm' };
  return { t: '–', i: 'cloud' };
}

export function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - y0) / 86400000 + 1) / 7);
}

// ======================================================================
export const WIDGET_IMPL = {
  // ---------------------------------------------------------------- Wetter
  weather: {
    mount(body, head) {
      head.querySelector('.title').textContent = 'Wetter';
      const draw = () => {
        const w = state.weather;
        if (!w) {
          body.innerHTML = `<div class="empty">${state.weatherError ? esc(state.weatherError) : 'Lade Wetter …'}</div>`;
          return;
        }
        const c = w.current; const info = weatherInfo(c.weather_code, c.is_day);
        const d = w.daily;
        const days = d.time.slice(1, 6).map((t, i) => {
          const wi = weatherInfo(d.weather_code[i + 1]);
          return `<div title="${wi.t}"><small>${DAYS[new Date(t).getDay()]}</small>${icon(wi.i)}<b>${Math.round(d.temperature_2m_max[i + 1])}°</b> <small>${Math.round(d.temperature_2m_min[i + 1])}°</small></div>`;
        }).join('');
        body.innerHTML = `
          <div class="weather-now">
            ${icon(info.i, 'wi')}
            <div>
              <div class="temp">${Math.round(c.temperature_2m)}°</div>
              <div class="desc">${info.t} · gefühlt ${Math.round(c.apparent_temperature)}°</div>
              <div class="place">${icon('pin')} ${esc(settings.weather.city)}</div>
            </div>
          </div>
          <div class="kv">
            <div>${'Heute'}<b>${Math.round(d.temperature_2m_max[0])}° / ${Math.round(d.temperature_2m_min[0])}°</b></div>
            <div>Regen<b>${d.precipitation_probability_max[0] ?? 0} %</b></div>
            <div>Wind<b>${Math.round(c.wind_speed_10m)} km/h</b></div>
            <div>Feuchte<b>${c.relative_humidity_2m} %</b></div>
          </div>
          <div class="forecast">${days}</div>`;
      };
      draw();
      return on('weather', draw);
    },
  },

  // ---------------------------------------------------------------- Uhr
  clock: {
    mount(body, head) {
      head.querySelector('.title').textContent = 'Uhr & Datum';
      let ticks = '';
      for (let i = 0; i < 60; i++) {
        const big = i % 5 === 0; const a = (i / 60) * Math.PI * 2;
        const r1 = big ? 40 : 43, r2 = 46;
        ticks += `<line class="tick ${big ? 'big' : ''}" x1="${50 + r1 * Math.sin(a)}" y1="${50 - r1 * Math.cos(a)}" x2="${50 + r2 * Math.sin(a)}" y2="${50 - r2 * Math.cos(a)}"/>`;
      }
      body.innerHTML = `
        <div class="clock-wrap">
          <svg class="analog" viewBox="0 0 100 100"><circle class="face" cx="50" cy="50" r="49"/>${ticks}
            <line class="h" x1="50" y1="50" x2="50" y2="26"/><line class="m" x1="50" y1="50" x2="50" y2="14"/>
            <line class="s" x1="50" y1="58" x2="50" y2="10"/><circle cx="50" cy="50" r="3" fill="var(--accent)"/></svg>
          <div>
            <div class="clock-digital"></div>
            <div class="clock-date"></div>
            <div class="kv"></div>
          </div>
        </div>`;
      const [h, m, s] = body.querySelectorAll('.h, .m, .s');
      const dig = body.querySelector('.clock-digital'), date = body.querySelector('.clock-date'), kv = body.querySelector('.kv');
      const draw = () => {
        const n = new Date();
        const sec = n.getSeconds(), min = n.getMinutes() + sec / 60, hr = (n.getHours() % 12) + min / 60;
        h.setAttribute('transform', `rotate(${hr * 30} 50 50)`);
        m.setAttribute('transform', `rotate(${min * 6} 50 50)`);
        s.setAttribute('transform', `rotate(${sec * 6} 50 50)`);
        dig.innerHTML = `${pad(n.getHours())}:${pad(n.getMinutes())}<small>:${pad(sec)}</small>`;
        date.textContent = n.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        const d = state.weather?.daily;
        const doy = Math.floor((n - new Date(n.getFullYear(), 0, 0)) / 86400000);
        kv.innerHTML = `<div>Woche<b>KW ${isoWeek(n)}</b></div><div>Tag<b>${doy}</b></div>`
          + (d ? `<div>Aufgang<b>${d.sunrise[0].slice(11)}</b></div><div>Untergang<b>${d.sunset[0].slice(11)}</b></div>` : '');
      };
      draw();
      return on('tick', draw);
    },
  },

  // ---------------------------------------------------------------- Musik
  media: {
    mount(body, head) {
      head.querySelector('.title').textContent = 'Musik';
      head.querySelector('.actions').innerHTML = `<button class="btn small" data-open title="Spotify öffnen">Spotify ${icon('external')}</button>`;
      head.querySelector('[data-open]').onclick = () => invoke('launch', { target: 'spotify:', args: '' }).catch(() => toast('Spotify ist nicht installiert', true));
      let lastThumb;
      const draw = () => {
        const m = state.media;
        if (!m || !m.title) {
          lastThumb = undefined;
          body.innerHTML = `<div class="media"><div class="cover">${icon('music')}</div><div class="empty"><b style="color:var(--text)">Gerade läuft nichts</b>Starte Musik in Spotify – der Song erscheint hier automatisch.</div></div>`;
          return;
        }
        if (!body.querySelector('.media-info')) {
          body.innerHTML = `
            <div class="media"><div class="cover"></div>
              <div class="media-info"><div class="t"></div><div class="a"></div>
                <div class="progress"><i></i></div><div class="ptime"><span></span><span></span></div></div></div>
            <div class="controls">
              <button data-a="prev" title="Zurück">${icon('prev')}</button>
              <button data-a="toggle" class="main-btn" title="Play/Pause"></button>
              <button data-a="next" title="Weiter">${icon('next')}</button>
            </div>`;
          body.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => mediaControl(b.dataset.a)));
        }
        const cover = body.querySelector('.cover');
        if (m.thumbnail !== lastThumb) {
          lastThumb = m.thumbnail;
          cover.style.backgroundImage = m.thumbnail ? `url("${m.thumbnail}")` : '';
          cover.innerHTML = m.thumbnail ? '' : icon('music');
        }
        body.querySelector('.t').textContent = m.title;
        body.querySelector('.a').textContent = [m.artist, m.album].filter(Boolean).join(' · ');
        const pos = m.playing ? m.position + (Date.now() - state.mediaAt) / 1000 : m.position;
        const pct = m.duration ? Math.min(100, (pos / m.duration) * 100) : 0;
        body.querySelector('.progress i').style.width = pct + '%';
        const [a, b] = body.querySelectorAll('.ptime span');
        a.textContent = fmtTime(pos); b.textContent = m.duration ? fmtTime(m.duration) : '';
        body.querySelector('.main-btn').innerHTML = icon(m.playing ? 'pause' : 'play');
      };
      draw();
      const u1 = on('media', draw), u2 = on('tick', () => state.media?.playing && draw());
      return () => { u1(); u2(); };
    },
  },

  // ---------------------------------------------------------------- System
  system: {
    mount(body, head, opts) {
      head.querySelector('.title').textContent = 'Systemauslastung';
      head.querySelector('.actions').innerHTML = `<div class="seg">
        <button data-f="all" class="on">Alle</button><button data-f="cpu">CPU</button><button data-f="ram">RAM</button><button data-f="gpu">GPU</button></div>`;
      let filter = 'all';
      head.querySelectorAll('[data-f]').forEach((b) => (b.onclick = () => {
        filter = b.dataset.f;
        head.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === b));
        draw();
      }));
      body.innerHTML = `
        <div class="stat-row">
          <div class="stat" data-k="cpu"><div class="lbl">${icon('cpu')} Prozessor (CPU)</div><div class="val">–</div><div class="sub"></div><div class="meter"><i></i></div></div>
          <div class="stat" data-k="ram"><div class="lbl">${icon('ram')} Arbeitsspeicher (RAM)</div><div class="val">–</div><div class="sub"></div><div class="meter"><i></i></div></div>
          <div class="stat" data-k="gpu"><div class="lbl">${icon('gpu')} Grafikkarte (GPU)</div><div class="val">–</div><div class="sub"></div><div class="meter"><i></i></div></div>
        </div>
        <div class="chart"><svg preserveAspectRatio="none"></svg></div>
        <div class="legend" style="margin-top:10px"><span><i style="background:var(--accent)"></i>CPU</span><span><i style="background:#38bdf8"></i>RAM</span><span><i style="background:#34d399"></i>GPU</span><span style="margin-left:auto;color:var(--dim)" class="up"></span></div>`;
      const svg = body.querySelector('.chart svg');
      const setStat = (k, pct, val, sub) => {
        const el = body.querySelector(`[data-k="${k}"]`);
        el.querySelector('.val').innerHTML = val;
        el.querySelector('.sub').innerHTML = sub;
        const m = el.querySelector('.meter');
        m.className = 'meter' + (pct > 90 ? ' hot' : pct > 70 ? ' warn' : '');
        m.querySelector('i').style.width = (pct ?? 0) + '%';
      };
      const draw = () => {
        const s = state.stats;
        if (!s) return;
        const ramPct = (s.ram_used / s.ram_total) * 100;
        setStat('cpu', s.cpu, `${Math.round(s.cpu)}<small>%</small>`, `${esc(s.cpu_name || 'CPU')} · ${s.cores} Threads`);
        setStat('ram', ramPct, `${GB(s.ram_used)}<small>/ ${GB(s.ram_total)} GB</small>`, `${Math.round(ramPct)} % belegt`);
        const T = state.temps || {};
        const tc = (v) => (v == null ? '' : ` · <span style="color:${v > 85 ? 'var(--bad)' : v > 70 ? 'var(--warn)' : 'var(--good)'}">${Math.round(v)} °C</span>`);
        if (T.cpu != null) body.querySelector('[data-k="cpu"] .sub').innerHTML += tc(T.cpu);
        if (s.gpu == null) setStat('gpu', 0, '–', 'nicht verfügbar' + tc(T.gpu));
        else setStat('gpu', s.gpu, `${Math.round(s.gpu)}<small>%</small>`, `${esc(T.gpu_name || '3D-Auslastung')}${tc(T.gpu)}`);
        const up = s.uptime; body.querySelector('.up').textContent = `PC läuft seit ${Math.floor(up / 3600)} h ${pad(Math.floor((up % 3600) / 60))} min`;

        const hist = state.statsHistory;
        const Wd = svg.clientWidth || 600, Ht = svg.clientHeight || 150;
        const padL = 34, padB = 4;
        const x = (i) => padL + (i / (Math.max(hist.length, 2) - 1)) * (Wd - padL);
        const y = (v) => (Ht - padB) - (Math.max(0, Math.min(100, v)) / 100) * (Ht - padB - 6);
        let out = '';
        for (const v of [0, 50, 100]) out += `<line class="gl" x1="${padL}" x2="${Wd}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="0" y="${y(v) + 4}">${v} %</text>`;
        const line = (k, color) => {
          if (filter !== 'all' && filter !== k) return '';
          const pts = hist.map((h, i) => h[k] == null ? null : `${x(i).toFixed(1)},${y(h[k]).toFixed(1)}`).filter(Boolean);
          if (pts.length < 2) return '';
          const area = filter === k ? `<polygon points="${padL},${y(0)} ${pts.join(' ')} ${x(hist.length - 1)},${y(0)}" fill="${color}" opacity=".12"/>` : '';
          return `${area}<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
        };
        out += line('ram', '#38bdf8') + line('gpu', '#34d399') + line('cpu', 'var(--accent)');
        svg.setAttribute('viewBox', `0 0 ${Wd} ${Ht}`);
        svg.innerHTML = out;
      };
      draw();
      return on('stats', draw);
    },
  },

  // ---------------------------------------------------------------- Kalender
  calendar: {
    mount(body, head, opts) {
      head.querySelector('.title').textContent = 'Kalender';
      let view = new Date(); view.setDate(1);
      let sel = new Date();
      const draw = () => {
        const today = new Date();
        const first = new Date(view);
        const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
        let cells = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d) => `<div class="wd">${d}</div>`).join('');
        for (let i = 0; i < 42; i++) {
          const d = new Date(start); d.setDate(start.getDate() + i);
          const cls = ['d'];
          if (d.getMonth() !== view.getMonth()) cls.push('other');
          if (dayKey(d) === dayKey(today)) cls.push('today');
          if (dayKey(d) === dayKey(sel)) cls.push('sel');
          if (eventsOn(d).length) cls.push('has');
          cells += `<button class="${cls.join(' ')}" data-d="${dayKey(d)}">${d.getDate()}</button>`;
        }
        const list = eventsOn(sel);
        const selLabel = sel.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
        body.innerHTML = `
          <div class="cal-head">
            <button class="icon-btn" data-nav="-1">${icon('chevL')}</button>
            <b>${MONTHS[view.getMonth()]} ${view.getFullYear()}</b>
            <button class="icon-btn" data-nav="1">${icon('chevR')}</button>
            <button class="btn small" data-nav="0" style="margin-left:auto">Heute</button>
          </div>
          <div class="cal-grid">${cells}</div>
          <div class="day-list">
            <div class="lbl">${esc(selLabel)}${state.icsError ? `<span style="margin-left:auto;color:var(--bad)">${esc(state.icsError)}</span>` : ''}</div>
            ${list.length ? list.map((e) => `<div class="ev"><span class="tm">${esc(e.time || 'ganzt.')}</span><span class="nm">${esc(e.title)}</span>
              ${e.own ? `${e.yearly ? '<span class="src">jährlich</span>' : ''}<button class="icon-btn" data-del="${e.id}" title="Löschen">${icon('trash')}</button>` : `<span class="src">${esc(e.source)}</span>`}</div>`).join('')
              : '<div class="lbl" style="color:var(--dim)">Keine Termine</div>'}
            <form class="add-row">
              <input type="time" name="time">
              <input class="grow" name="title" placeholder="Neuer Termin …" autocomplete="off">
              <select name="rep" title="Wiederholung"><option value="">einmalig</option><option value="y">jährlich</option></select>
              <button class="btn small primary" type="submit">${icon('plus')}</button>
            </form>
          </div>`;
        body.querySelectorAll('[data-nav]').forEach((b) => (b.onclick = () => {
          const n = +b.dataset.nav;
          if (n === 0) { view = new Date(); view.setDate(1); sel = new Date(); } else view.setMonth(view.getMonth() + n);
          draw();
        }));
        body.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => {
          const [y, mo, d] = b.dataset.d.split('-').map(Number);
          sel = new Date(y, mo - 1, d);
          if (sel.getMonth() !== view.getMonth()) { view = new Date(sel); view.setDate(1); }
          draw();
          body.querySelector('input[name=title]').focus();
        }));
        body.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => {
          const i = events.findIndex((e) => e.id === b.dataset.del);
          if (i >= 0) { events.splice(i, 1); saveEvents(); window.dispatchEvent(new Event('events-changed')); }
        }));
        body.querySelector('form').onsubmit = (e) => {
          e.preventDefault();
          const f = new FormData(e.target);
          const title = String(f.get('title') || '').trim();
          if (!title) return;
          events.push({ id: uid(), date: dayKey(sel), time: f.get('time') || '', title, yearly: f.get('rep') === 'y' });
          saveEvents();
          window.dispatchEvent(new Event('events-changed'));
          toast('Termin gespeichert');
        };
      };
      draw();
      const redraw = () => { if (!body.contains(document.activeElement) || document.activeElement.tagName === 'BUTTON') draw(); };
      window.addEventListener('events-changed', draw);
      const off = on('events', redraw);
      const offDay = on('newday', draw);
      body.focusDay = (d) => { sel = d; view = new Date(d); view.setDate(1); draw(); body.querySelector('input[name=title]').focus(); };
      return () => { off(); offDay(); window.removeEventListener('events-changed', draw); };
    },
  },

  // ---------------------------------------------------------------- Spiele
  games: {
    mount(body, head, opts) {
      head.querySelector('.title').textContent = 'Spiele';
      head.querySelector('.actions').innerHTML = `<button class="icon-btn" title="Spiele verwalten">${icon('edit')}</button>`;
      head.querySelector('.actions button').onclick = () => openSettings('games');
      const draw = () => {
        body.innerHTML = `<div class="games">${settings.games.map((g) => `
          <button class="game" data-g="${g.id}" style="--gc:${esc(g.color || '#444')}" title="${esc(g.name)} starten">
            ${g.image ? `<img class="bg" src="${esc(g.image)}" alt="" onerror="this.remove()">` : ''}
            <span class="gi">${esc(g.icon || g.name.slice(0, 1))}</span>
            ${state.running[g.id] ? '<span class="run">läuft</span>' : ''}
            <span class="gn">${esc(g.name)}</span>
          </button>`).join('')}
          <button class="game add" data-add>${icon('plus')} Spiel hinzufügen</button></div>
          <div class="drop-hint">Tipp: Ziehe eine Verknüpfung (vom Desktop) einfach hier auf das Fenster.</div>`;
        body.querySelectorAll('[data-g]').forEach((b) => (b.onclick = async () => {
          const g = settings.games.find((x) => x.id === b.dataset.g);
          try {
            await invoke('launch', { target: g.target, args: g.args || '' });
            toast(`${g.name} wird gestartet …`);
            // Homescreen ausblenden, damit er dem Spiel nicht im Weg ist
            if (isApp) setTimeout(() => invoke('hide_window'), 800);
          } catch (e) {
            toast(`${g.name} konnte nicht gestartet werden. Pfad in den Einstellungen prüfen.`, true);
          }
        }));
        body.querySelector('[data-add]').onclick = () => openSettings('games');
      };
      draw();
      const off = on('games', draw);
      window.addEventListener('games-changed', draw);
      return () => { off(); window.removeEventListener('games-changed', draw); };
    },
  },

  // ---------------------------------------------------------------- Notizen
  notes: {
    mount(body, head, opts) {
      head.querySelector('.title').textContent = 'Notizen';
      head.querySelector('.actions').innerHTML = `
        <button class="icon-btn" data-new title="Neue Notiz">${icon('plus')}</button>
        <button class="icon-btn" data-del title="Notiz löschen">${icon('trash')}</button>`;
      let cur = notes[0]?.id;
      const draw = () => {
        if (!notes.length) notes.push({ id: uid(), title: 'Notiz', text: '', updated: Date.now() });
        if (!notes.find((n) => n.id === cur)) cur = notes[0].id;
        const n = notes.find((x) => x.id === cur);
        body.innerHTML = `<div class="notes">
          <div class="note-tabs">${notes.map((x) => `<button data-n="${x.id}" class="${x.id === cur ? 'on' : ''}">${esc(x.title || 'Notiz')}</button>`).join('')}</div>
          <textarea spellcheck="false" placeholder="Schreib etwas … (erste Zeile = Titel)">${esc(n.text)}</textarea>
          <div class="meta"><span>Wird automatisch gespeichert</span><span class="ts">${new Date(n.updated).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</span></div></div>`;
        body.querySelectorAll('[data-n]').forEach((b) => (b.onclick = () => { cur = b.dataset.n; draw(); }));
        const ta = body.querySelector('textarea');
        let t;
        ta.oninput = () => {
          n.text = ta.value;
          n.title = (ta.value.split('\n')[0] || 'Notiz').replace(/^[#•\-\s]+/, '').slice(0, 30) || 'Notiz';
          n.updated = Date.now();
          clearTimeout(t);
          t = setTimeout(() => {
            saveNotes();
            const tab = body.querySelector(`[data-n="${n.id}"]`); if (tab) tab.textContent = n.title;
            body.querySelector('.ts').textContent = new Date(n.updated).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
            window.dispatchEvent(new CustomEvent('notes-changed', { detail: body }));
          }, 400);
        };
      };
      head.querySelector('[data-new]').onclick = () => {
        const n = { id: uid(), title: 'Neue Notiz', text: '', updated: Date.now() };
        notes.unshift(n); cur = n.id; saveNotes(); draw(); body.querySelector('textarea').focus();
      };
      head.querySelector('[data-del]').onclick = () => {
        const i = notes.findIndex((x) => x.id === cur);
        const n = notes[i];
        if (n && (!n.text.trim() || confirmInline(head.querySelector('[data-del]')))) {
          notes.splice(i, 1); saveNotes(); draw();
        }
      };
      draw();
      const sync = (e) => { if (e.detail !== body && !body.contains(document.activeElement)) draw(); };
      window.addEventListener('notes-changed', sync);
      return () => window.removeEventListener('notes-changed', sync);
    },
  },

  // ---------------------------------------------------------------- Discord
  discord: {
    mount(body, head) {
      head.querySelector('.title').textContent = 'Discord';
      head.querySelector('.actions').innerHTML = `<button class="btn small" data-open>Öffnen ${icon('external')}</button>`;
      head.querySelector('[data-open]').onclick = () => invoke('launch', { target: 'discord://', args: '' }).catch(() => toast('Discord ist nicht installiert', true));
      const draw = () => {
        const d = state.discord;
        const srv = d.server;
        let members = '';
        if (srv && !d.error) {
          const list = (srv.members || []).slice(0, 40);
          members = `<div class="members">${list.map((m, i) => `
            <div class="member"><span class="n">${i + 1}</span>
              <div class="avatar">${m.avatar_url ? `<img src="${esc(m.avatar_url)}" alt="">` : esc((m.username || '?')[0].toUpperCase())}<span class="dot ${m.status === 'online' ? 'on' : m.status === 'idle' ? 'idle' : 'dnd'}"></span></div>
              <span>${esc(m.username)}</span>${m.game?.name ? `<span class="game-name">${icon('gamepad')} ${esc(m.game.name)}</span>` : ''}</div>`).join('') || '<div class="empty">Gerade niemand online</div>'}</div>`;
        }
        body.innerHTML = `
          <div class="dc-top"><span class="dot ${d.running ? 'on' : ''}"></span><b>${d.running ? 'Discord läuft' : 'Discord ist geschlossen'}</b>
            ${srv && !d.error ? `<span style="margin-left:auto;color:var(--muted);font-size:12.5px">${esc(srv.name)} · <b style="color:var(--good)">${srv.presence_count}</b> online</span>` : ''}</div>
          ${members}
          ${!settings.discordServer ? `<div class="empty" style="margin-top:12px">Tipp: Trage in den Einstellungen deine Server-ID ein, dann siehst du hier, wer online ist.<button class="btn small" data-set>Einrichten</button></div>` : ''}
          ${d.error ? `<div class="empty" style="margin-top:12px;color:var(--warn)">${esc(d.error)}<button class="btn small" data-set>Hilfe</button></div>` : ''}`;
        body.querySelectorAll('[data-set]').forEach((b) => (b.onclick = () => openSettings('discord')));
      };
      draw();
      return on('discord', draw);
    },
  },
};

function confirmInline(btn) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = '1';
  btn.style.color = 'var(--bad)';
  toast('Nochmal klicken zum Löschen');
  setTimeout(() => { delete btn.dataset.armed; btn.style.color = ''; }, 2500);
  return false;
}
