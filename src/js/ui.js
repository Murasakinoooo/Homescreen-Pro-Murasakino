// Kleine Hilfen fuer Meldungen und das Oeffnen der Einstellungen.
let toastTimer;
export function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.toggle('err', isError);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), isError ? 4500 : 2200);
}

let opener = () => {};
export function setSettingsOpener(fn) { opener = fn; }
export function openSettings(tab) { opener(tab); }
