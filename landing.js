'use strict';
(() => {
  const root = document.documentElement;
  let lang = 'ar';
  try { lang = localStorage.getItem('lang') === 'en' ? 'en' : 'ar'; } catch (_) {}
  // إذا فُتح من الأيقونة المثبتة، اذهب مباشرة إلى التطبيق
  if ((window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone) { location.replace('app.html'); return; }
  const apply = () => { root.lang = lang; root.dir = lang === 'en' ? 'ltr' : 'rtl'; };
  apply();
  document.getElementById('lang').addEventListener('click', () => {
    lang = lang === 'en' ? 'ar' : 'en'; try { localStorage.setItem('lang', lang); } catch (_) {} apply();
  });
  let deferred = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; });
  window.addEventListener('appinstalled', () => {
    document.getElementById('installed').hidden = false; document.getElementById('installed-en').hidden = false;
  });
  document.getElementById('install').addEventListener('click', async () => {
    if (deferred) { deferred.prompt(); try { await deferred.userChoice; } catch (_) {} deferred = null; }
    else document.getElementById('install-steps').scrollIntoView({ behavior: 'smooth' });
  });
  try { if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js'); } catch (_) {}
})();
