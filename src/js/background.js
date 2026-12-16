// Eigenes Hintergrundbild oder -video. Die Datei wird in der Datenbank des Programms gespeichert.
import { settings } from './store.js';

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('homescreen', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function saveBgFile(file) {
  const d = await db();
  await new Promise((res, rej) => { const tx = d.transaction('files', 'readwrite'); tx.objectStore('files').put(file, 'bg'); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
}
async function loadBgFile() {
  const d = await db();
  return new Promise((res) => { const r = d.transaction('files').objectStore('files').get('bg'); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); });
}

let currentUrl = null;
export async function applyBackground() {
  let host = document.getElementById('bgMedia');
  if (!host) {
    host = document.createElement('div');
    host.id = 'bgMedia';
    document.body.prepend(host);
  }
  const bg = settings.bg || { mode: 'none' };
  if (currentUrl) { URL.revokeObjectURL(currentUrl); currentUrl = null; }
  host.innerHTML = '';
  document.body.classList.toggle('has-bg', bg.mode !== 'none');
  if (bg.mode === 'none') return;
  let src = bg.url;
  let isVideo = /\.(mp4|webm|mov)(\?|$)/i.test(src || '');
  if (bg.mode === 'file') {
    const f = await loadBgFile().catch(() => null);
    if (!f) return;
    currentUrl = URL.createObjectURL(f);
    src = currentUrl;
    isVideo = (f.type || '').startsWith('video');
  }
  if (!src) return;
  const el = document.createElement(isVideo ? 'video' : 'img');
  el.src = src;
  if (isVideo) { el.autoplay = true; el.loop = true; el.muted = true; el.playsInline = true; }
  host.appendChild(el);
  const dim = document.createElement('div');
  dim.className = 'dim';
  dim.style.opacity = (bg.dim ?? 55) / 100;
  host.appendChild(dim);
}
