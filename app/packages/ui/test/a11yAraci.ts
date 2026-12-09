// Erişilebilirlik denetimi: react-native-web DOM'unda etkileşimli her öğenin (button/tab/switch/checkbox/link, input, textarea)
// ekran okuyucuya bir adı olmalı: aria-label, aria-labelledby, içerik metni ya da (input için) placeholder değil gerçek ad.
export function adsiz(root: ParentNode): string[] {
  const out: string[] = [];
  const sel = '[role=button],[role=tab],[role=switch],[role=checkbox],[role=link],[role=radio],[role=menuitem],input,textarea';
  root.querySelectorAll<HTMLElement>(sel).forEach((el) => {
    if (el.getAttribute('aria-hidden') === 'true' || el.closest('[aria-hidden=true]')) return;
    const labelledby = el.getAttribute('aria-labelledby');
    const ad = (el.getAttribute('aria-label') || '').trim()
      || (labelledby ? (document.getElementById(labelledby)?.textContent || '').trim() : '')
      || (el.matches('input,textarea') ? '' : (el.textContent || '').trim());
    if (!ad) out.push(`<${el.tagName.toLowerCase()} role=${el.getAttribute('role')} placeholder=${el.getAttribute('placeholder') ?? ''}> ${el.outerHTML.slice(0, 120)}`);
  });
  return out;
}
