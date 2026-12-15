// Sayfa çizilmeden önce temayı ve stili uygular (beyaz parlama, stil değişimi görünmesin). CSP gereği ayrı dosya.
(function () {
  var th = 'auto', st = 'sade';
  try { th = localStorage.getItem('kumru.theme') || 'auto'; st = localStorage.getItem('kumru.style') || 'sade'; } catch (e) { /* özel kip */ }
  if (th === 'auto') th = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = th;
  document.documentElement.classList.add('enter'); setTimeout(function () { document.documentElement.classList.remove('enter'); }, 1200);   // kademeli giriş animasyonu yalnız açılışta (liste her yenilendiğinde titremesin)
  if (st === 'canli' || st === 'keskin') document.documentElement.dataset.style = st;
})();
