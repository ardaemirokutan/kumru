// Sayfa çizilmeden önce temayı ve stili uygular (beyaz parlama, stil değişimi görünmesin). CSP gereği ayrı dosya.
(function () {
  var th = 'auto', st = 'sade';
  try { th = localStorage.getItem('kumru.theme') || 'auto'; st = localStorage.getItem('kumru.style') || 'sade'; } catch (e) { /* özel kip */ }
  if (th === 'auto') th = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = th;
  if (st === 'canli' || st === 'keskin') document.documentElement.dataset.style = st;
})();
