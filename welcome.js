'use strict';
(() => {
  const root = document.documentElement;
  let lang = 'ar';
  try { lang = localStorage.getItem('lang') === 'en' ? 'en' : 'ar'; } catch (_) {}
  const apply = () => { root.lang = lang; root.dir = lang === 'en' ? 'ltr' : 'rtl'; };
  apply();
  const lb = document.getElementById('lang');
  if (lb) lb.addEventListener('click', () => {
    lang = lang === 'en' ? 'ar' : 'en'; try { localStorage.setItem('lang', lang); } catch (_) {} apply();
  });
  let deferred = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; });
  window.addEventListener('appinstalled', () => {
    ['installed', 'installed-en'].forEach(i => { const n = document.getElementById(i); if (n) n.hidden = false; });
  });
  const ib = document.getElementById('install');
  if (ib) ib.addEventListener('click', async () => {
    if (deferred) { deferred.prompt(); try { await deferred.userChoice; } catch (_) {} deferred = null; }
    else document.getElementById('install-steps').scrollIntoView({ behavior: 'smooth' });
  });
  try { if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js'); } catch (_) {}
})();
