// Holt regelmaessig Daten (System, Musik, Wetter, Discord, Online-Kalender)
// und verteilt sie an die Widgets.
import { invoke, fetchJson, fetchText } from './api.js';
import { settings, events as localEvents, playtime, savePlaytime } from './store.js';

const subs = {};
export const state = {
  stats: null, statsHistory: [], media: null, weather: null, weatherError: null,
  discord: { running: false, server: null, error: null }, icsEvents: [], icsError: null, running: {},
  net: null, netHistory: [], ping: null, pingHistory: [], temps: null, audio: null,
  league: null, leagueError: null, leagueLoading: false, streams: [],
};

export function on(topic, fn) {
  (subs[topic] ||= new Set()).add(fn);
  return () => subs[topic].delete(fn);
}
export function emit(topic) { subs[topic]?.forEach((fn) => { try { fn(state); } catch (e) { console.error(e); } }); }

const HISTORY = 90;

async function pollStats() {
  try {
    const s = await invoke('system_stats');
    if (s) {
      state.stats = s;
      state.statsHistory.push({ t: Date.now(), cpu: s.cpu, ram: (s.ram_used / s.ram_total) * 100, gpu: s.gpu });
      if (state.statsHistory.length > HISTORY) state.statsHistory.shift();
      emit('stats');
    }
  } catch (e) { console.warn('stats', e); }
}

async function pollMedia() {
  try {
    state.media = await invoke('media_info');
    state.mediaAt = Date.now();
    emit('media');
  } catch (e) { console.warn('media', e); }
}

export async function mediaControl(action) {
  await invoke('media_control', { action });
  setTimeout(pollMedia, 250);
  setTimeout(pollMedia, 900);
}

export async function loadWeather() {
  const { lat, lon } = settings.weather;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}`
    + '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,is_day'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max'
    + '&timezone=auto&forecast_days=6';
  try {
    state.weather = await fetchJson(url);
    state.weatherError = null;
  } catch (e) {
    state.weatherError = 'Wetter nicht erreichbar (Internet?)';
  }
  emit('weather');
}

export async function searchCity(name) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=6&language=de&format=json`;
  const r = await fetchJson(url);
  return r.results || [];
}

const procNames = (g) => (g.process || '').split(',').map((x) => x.trim()).filter(Boolean);
let lastTrack = Date.now();

async function pollDiscord() {
  const games = settings.games.filter((g) => procNames(g).length);
  const names = ['Discord.exe'];
  const ranges = games.map((g) => { const st = names.length; names.push(...procNames(g)); return [st, names.length]; });
  try {
    const res = await invoke('process_running', { names });
    state.discord.running = !!res?.[0];
    games.forEach((g, i) => { state.running[g.id] = res.slice(ranges[i][0], ranges[i][1]).some(Boolean); });
    // Spielzeit mitzaehlen (nur Luecken bis 2 Minuten, sonst war der PC aus/im Ruhezustand)
    const now = Date.now();
    const gap = (now - lastTrack) / 1000;
    lastTrack = now;
    if (gap > 0 && gap < 120) {
      const k = dayKey(new Date());
      let changed = false;
      for (const g of games) {
        if (state.running[g.id]) { (playtime[k] ||= {})[g.id] = (playtime[k][g.id] || 0) + gap; changed = true; }
      }
      if (changed) { savePlaytime(); emit('playtime'); }
    }
  } catch { /* ignorieren */ }
  if (settings.discordServer) {
    try {
      state.discord.server = await fetchJson(`https://discord.com/api/guilds/${settings.discordServer.trim()}/widget.json`);
      state.discord.error = state.discord.server.code ? 'Server-Widget ist nicht aktiviert' : null;
    } catch (e) {
      state.discord.server = null;
      state.discord.error = 'Server-Widget ist nicht aktiviert oder ID falsch';
    }
  } else {
    state.discord.server = null;
    state.discord.error = null;
  }
  emit('discord');
  emit('games');
}

// ---------- Online-Kalender (ICS, z. B. Google Kalender "Geheime Adresse") ----------
function parseIcsDate(v, params = '') {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  const allDay = !h || /VALUE=DATE(?!-)/.test(params);
  if (allDay) return { date: new Date(+y, +mo - 1, +d), allDay: true };
  if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)), allDay: false };
  return { date: new Date(+y, +mo - 1, +d, +h, +mi, +s), allDay: false };
}

export function parseIcs(text, source) {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT') {
      if (ev?.start) out.push(ev);
      ev = null;
    } else if (ev) {
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      const [name, ...params] = line.slice(0, idx).split(';');
      const value = line.slice(idx + 1);
      if (name === 'SUMMARY') ev.title = value.replace(/\\,/g, ',').replace(/\\n/g, ' ').replace(/\\;/g, ';');
      else if (name === 'DTSTART') ev.start = parseIcsDate(value, params.join(';'));
      else if (name === 'RRULE') ev.rrule = Object.fromEntries(value.split(';').map((p) => p.split('=')));
    }
  }
  // Wiederholungen im Zeitraum -60 bis +400 Tage aufloesen
  const from = new Date(); from.setDate(from.getDate() - 60);
  const to = new Date(); to.setDate(to.getDate() + 400);
  const res = [];
  for (const e of out) {
    const base = e.start.date;
    const push = (d) => res.push({ date: d, allDay: e.start.allDay, title: e.title || '(ohne Titel)', source });
    if (!e.rrule) { if (base >= from && base <= to) push(base); continue; }
    const freq = e.rrule.FREQ; const interval = +(e.rrule.INTERVAL || 1);
    const until = e.rrule.UNTIL ? parseIcsDate(e.rrule.UNTIL)?.date : null;
    let count = e.rrule.COUNT ? +e.rrule.COUNT : Infinity;
    const d = new Date(base);
    for (let i = 0; i < 1000 && count > 0; i++) {
      if (until && d > until) break;
      if (d > to) break;
      if (d >= from) push(new Date(d));
      count--;
      if (freq === 'DAILY') d.setDate(d.getDate() + interval);
      else if (freq === 'WEEKLY') d.setDate(d.getDate() + 7 * interval);
      else if (freq === 'MONTHLY') d.setMonth(d.getMonth() + interval);
      else if (freq === 'YEARLY') d.setFullYear(d.getFullYear() + interval);
      else break;
    }
  }
  return res;
}

export async function loadIcs() {
  const all = [];
  state.icsError = null;
  for (const url of settings.icsUrls.filter(Boolean)) {
    try {
      const fixed = url.trim().replace(/^webcal:\/\//i, 'https://');
      all.push(...parseIcs(await fetchText(fixed), 'Online'));
    } catch (e) {
      state.icsError = 'Ein Online-Kalender konnte nicht geladen werden';
    }
  }
  state.icsEvents = all;
  emit('events');
}

/** Alle Termine (eigene + online) fuer einen Tag, sortiert. */
export function eventsOn(day) {
  const key = dayKey(day);
  const own = localEvents.filter((e) => e.date === key || (e.yearly && e.date.slice(5) === key.slice(5)))
    .map((e) => ({ ...e, own: true }));
  const ics = state.icsEvents.filter((e) => dayKey(e.date) === key).map((e) => ({
    title: e.title, time: e.allDay ? '' : `${pad(e.date.getHours())}:${pad(e.date.getMinutes())}`, source: e.source,
  }));
  return [...own, ...ics].sort((a, b) => (a.time || '').localeCompare(b.time || ''));
}

export const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// ---------- Netzwerk, Ping, Temperaturen, Audio ----------
async function pollNet() {
  try {
    state.net = await invoke('net_stats');
    if (state.net) { state.netHistory.push(state.net); if (state.netHistory.length > 60) state.netHistory.shift(); }
    emit('net');
  } catch { /* ignorieren */ }
}
async function pollPing() {
  try {
    state.ping = await invoke('ping', { host: settings.pingHost || '1.1.1.1' });
    state.pingHistory.push(state.ping); if (state.pingHistory.length > 60) state.pingHistory.shift();
    emit('net');
  } catch { /* ignorieren */ }
}
async function pollTemps() {
  try { state.temps = await invoke('temps'); emit('stats'); } catch { /* ignorieren */ }
}
export async function pollAudio() {
  try { state.audio = await invoke('audio_state'); emit('audio'); } catch { /* ignorieren */ }
}

// ---------- League of Legends (offizielle Riot-API) ----------
const RIOT_ROUTING = { euw1: 'europe', eun1: 'europe', tr1: 'europe', ru: 'europe', na1: 'americas', br1: 'americas', la1: 'americas', la2: 'americas', kr: 'asia', jp1: 'asia', oc1: 'sea' };
export const RIOT_REGIONS = { euw1: 'EU West', eun1: 'EU Nordic & East', na1: 'Nordamerika', tr1: 'Türkei', kr: 'Korea', br1: 'Brasilien', oc1: 'Ozeanien' };
async function riot(url) {
  return JSON.parse(await invoke('fetch_text', { url, headers: { 'X-Riot-Token': settings.riot.apiKey.trim() } }));
}
// Region-Kuerzel wie bei League of Graphs / op.gg
export const LOG_REGIONS = { euw1: 'euw', eun1: 'eune', na1: 'na', tr1: 'tr', kr: 'kr', br1: 'br', oc1: 'oce' };

/** Liest Riot-ID und Region aus einem League-of-Graphs-Link. */
export function parseProfileUrl(url) {
  const m = String(url).match(/leagueofgraphs\.com\/(?:[a-z]{2}\/)?summoner\/([a-z]+)\/([^/?#]+)/i);
  if (!m) return null;
  const region = Object.entries(LOG_REGIONS).find(([, v]) => v === m[1].toLowerCase())?.[0] || 'euw1';
  const raw = decodeURIComponent(m[2].replace(/\+/g, ' '));
  const i = raw.lastIndexOf('-');
  if (i < 1) return null;
  return { riotId: `${raw.slice(0, i)}#${raw.slice(i + 1)}`, region };
}
export function profileUrl() {
  const r = settings.riot;
  if (!r.riotId.includes('#')) return '';
  const [n, t] = r.riotId.split('#');
  return `https://www.leagueofgraphs.com/summoner/${LOG_REGIONS[r.region] || 'euw'}/${encodeURIComponent(n.trim()).replace(/%20/g, '+')}-${encodeURIComponent(t.trim())}`;
}

// ---------- Daten aus dem League-Client (ohne Schluessel) ----------
const LCACHE = 'homescreen.league.cache.v1';
async function lcu(path) {
  return JSON.parse(await invoke('lcu_get', { path, installDir: settings.riot.installDir || null }));
}
let champMap = null;
async function champions(ver) {
  if (champMap) return champMap;
  try {
    const d = JSON.parse(await invoke('fetch_text', { url: `https://ddragon.leagueoflegends.com/cdn/${ver}/data/de_DE/champion.json` }));
    champMap = {};
    for (const c of Object.values(d.data)) champMap[c.key] = c.id;
  } catch { champMap = {}; }
  return champMap;
}
async function loadFromClient() {
  try {
    const summ = await lcu('/lol-summoner/v1/current-summoner');
    const [ranked, hist, versions] = await Promise.all([
      lcu('/lol-ranked/v1/current-ranked-stats').catch(() => ({ queues: [] })),
      lcu('/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=9').catch(() => ({ games: { games: [] } })),
      invoke('fetch_text', { url: 'https://ddragon.leagueoflegends.com/api/versions.json' }).then(JSON.parse).catch(() => ['15.1.1']),
    ]);
    const cm = await champions(versions[0]);
    const entries = (ranked.queues || []).filter((q) => q.tier && q.tier !== 'NONE')
      .map((q) => ({ queueType: q.queueType, tier: q.tier, rank: q.division, leaguePoints: q.leaguePoints, wins: q.wins, losses: q.losses }));
    const matches = (hist.games?.games || []).map((g) => {
      const p = g.participants?.[0] || {}; const st = p.stats || {};
      return { champ: cm[String(p.championId)] || 'Unknown', k: st.kills, d: st.deaths, a: st.assists, win: !!st.win, queue: g.queueId, end: g.gameCreation + (g.gameDuration || 0) * 1000, dur: g.gameDuration };
    }).sort((a, b) => b.end - a.end).slice(0, 8);
    const data = {
      name: summ.gameName || summ.displayName, tag: summ.tagLine || '', level: summ.summonerLevel, icon: summ.profileIconId,
      ver: versions[0], entries, matches, source: 'client', at: Date.now(),
    };
    localStorage.setItem(LCACHE, JSON.stringify(data));
    if (data.tag && !settings.riot.riotId) { settings.riot.riotId = `${data.name}#${data.tag}`; }
    state.league = data; state.leagueError = null; state.leagueNote = null;
  } catch (e) {
    const cached = JSON.parse(localStorage.getItem(LCACHE) || 'null');
    if (cached) {
      state.league = cached;
      state.leagueNote = `Stand: ${new Date(cached.at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })} · öffne den League-Client zum Aktualisieren`;
      state.leagueError = null;
    } else {
      state.league = null;
      state.leagueError = String(e).includes('CLIENT_CLOSED') ? 'CLIENT_CLOSED' : 'Daten aus dem League-Client konnten nicht gelesen werden.';
    }
  }
}

export async function loadLeague() {
  const r = settings.riot;
  if (!r.apiKey) { await loadFromClient(); emit('league'); return; }
  state.leagueNote = null;
  if (!r.riotId) { state.leagueError = 'Riot-ID fehlt (Einstellungen → League of Legends).'; emit('league'); return; }
  const [name, tag] = r.riotId.split('#').map((x) => x.trim());
  if (!tag) { state.leagueError = 'Riot-ID bitte mit # angeben, z. B. Halgoo#EUW'; emit('league'); return; }
  const route = RIOT_ROUTING[r.region] || 'europe';
  state.leagueLoading = true; emit('league');
  try {
    const acc = await riot(`https://${route}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`);
    const [summ, entries, ids, versions] = await Promise.all([
      riot(`https://${r.region}.api.riotgames.com/lol/summoner/v4/summoners/by-puuid/${acc.puuid}`),
      riot(`https://${r.region}.api.riotgames.com/lol/league/v4/entries/by-puuid/${acc.puuid}`),
      riot(`https://${route}.api.riotgames.com/lol/match/v5/matches/by-puuid/${acc.puuid}/ids?start=0&count=8`),
      invoke('fetch_text', { url: 'https://ddragon.leagueoflegends.com/api/versions.json' }).then(JSON.parse).catch(() => ['15.1.1']),
    ]);
    const matches = [];
    for (const id of ids) {
      try {
        const m = await riot(`https://${route}.api.riotgames.com/lol/match/v5/matches/${id}`);
        const p = m.info.participants.find((x) => x.puuid === acc.puuid);
        if (p) matches.push({ champ: p.championName, k: p.kills, d: p.deaths, a: p.assists, win: p.win, queue: m.info.queueId, end: m.info.gameEndTimestamp || m.info.gameCreation, dur: m.info.gameDuration });
      } catch { /* einzelnes Spiel ueberspringen */ }
    }
    state.league = { name: acc.gameName, tag: acc.tagLine, level: summ.summonerLevel, icon: summ.profileIconId, ver: versions[0], entries, matches, source: 'api' };
    state.leagueError = null;
  } catch (e) {
    const msg = String(e);
    state.leagueError = /HTTP 40[13]/.test(msg) ? 'API-Schlüssel ungültig oder abgelaufen. Neuen Schlüssel in den Einstellungen eintragen.'
      : /HTTP 404/.test(msg) ? 'Riot-ID nicht gefunden. Schreibweise und Region prüfen.'
      : /HTTP 429/.test(msg) ? 'Zu viele Anfragen, gleich nochmal versuchen.' : 'Riot-Server nicht erreichbar.';
  }
  state.leagueLoading = false;
  emit('league');
}

// ---------- Twitch / YouTube live ----------
export async function loadStreams() {
  const out = [];
  for (const raw of settings.streamers) {
    const s = raw.trim(); if (!s) continue;
    const yt = /youtube|^@/i.test(s);
    const name = s.replace(/^https?:\/\/(www\.)?(twitch\.tv|youtube\.com)\//i, '').replace(/\/.*$/, '');
    const item = { name, platform: yt ? 'YouTube' : 'Twitch', live: false, title: '', game: '', url: '' };
    try {
      if (yt) {
        const handle = name.startsWith('@') ? name : '@' + name;
        item.url = `https://www.youtube.com/${handle}/live`;
        const html = await invoke('fetch_text', { url: item.url, headers: { Cookie: 'SOCS=CAI; CONSENT=YES+1', 'Accept-Language': 'de-DE' } });
        item.live = /"isLiveNow":true/.test(html) || /"isLive":true/.test(html);
        item.title = (html.match(/<meta name="title" content="([^"]*)"/) || [])[1] || '';
      } else {
        item.url = `https://www.twitch.tv/${name}`;
        const up = await invoke('fetch_text', { url: `https://decapi.me/twitch/uptime/${encodeURIComponent(name)}` });
        item.live = !/offline|not found|error/i.test(up);
        item.uptime = item.live ? up.replace(/, \d+ seconds?/, '') : '';
        if (item.live) {
          item.title = await invoke('fetch_text', { url: `https://decapi.me/twitch/title/${encodeURIComponent(name)}` }).catch(() => '');
          item.game = await invoke('fetch_text', { url: `https://decapi.me/twitch/game/${encodeURIComponent(name)}` }).catch(() => '');
        }
      }
    } catch { item.error = true; }
    out.push(item);
  }
  state.streams = out;
  emit('streams');
}

// ---------- Start ----------
const timers = [];
export function startPolling() {
  pollStats(); pollMedia(); loadWeather(); pollDiscord(); loadIcs();
  pollNet(); pollPing(); pollTemps(); pollAudio(); loadLeague(); loadStreams();
  timers.push(setInterval(pollNet, 2000));
  timers.push(setInterval(pollPing, 5000));
  timers.push(setInterval(pollTemps, 10000));
  timers.push(setInterval(pollAudio, 5000));
  timers.push(setInterval(loadLeague, 2 * 60 * 1000));
  timers.push(setInterval(loadStreams, 3 * 60 * 1000));
  timers.push(setInterval(pollStats, 2000));
  timers.push(setInterval(pollMedia, 2000));
  timers.push(setInterval(pollDiscord, 15000));
  timers.push(setInterval(loadWeather, 15 * 60 * 1000));
  timers.push(setInterval(loadIcs, 30 * 60 * 1000));
}
export const refreshDiscord = pollDiscord;
