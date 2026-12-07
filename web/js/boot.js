// Sayfa çizilmeden önce temayı uygular (beyaz parlama olmasın). CSP gereği ayrı dosya.
(function () {
  var th = 'auto';
  try { th = localStorage.getItem('kumru.theme') || 'auto'; } catch (e) { /* özel kip */ }
  if (th === 'auto') th = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = th;
})();
