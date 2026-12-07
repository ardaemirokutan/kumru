// Sade çizgi simgeler (24x24, stroke). İçerik yalnız bu dosyadaki sabitlerden gelir.
const P = {
  inbox: '<path d="M3 13l2.6-7.2A2 2 0 0 1 7.5 4.5h9a2 2 0 0 1 1.9 1.3L21 13v4.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 13h5l1.2 2.5h5.6L16 13h5"/>',
  star: '<path d="M12 3.6l2.5 5.3 5.7.7-4.2 4 1.1 5.7L12 16.5l-5.1 2.8 1.1-5.7-4.2-4 5.7-.7z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  archive: '<rect x="3" y="4.5" width="18" height="4.5" rx="1.2"/><path d="M5 9v8.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>',
  trash: '<path d="M4 6.5h16M9.5 6.5V4.8a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.7M6.5 6.5l.8 11.7a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8l.8-11.7M10 10.5v5.5M14 10.5v5.5"/>',
  spam: '<path d="M8.3 3.5h7.4l4.8 4.8v7.4l-4.8 4.8H8.3l-4.8-4.8V8.3z"/><path d="M12 8v5M12 16v.2"/>',
  send: '<path d="M20.5 3.5L10 14M20.5 3.5l-6.3 17-4.2-6.5L3.5 9.8z"/>',
  draft: '<path d="M6 3.5h8l4.5 4.5v10.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z"/><path d="M14 3.5V8h4.5M8 13h8M8 16.5h5"/>',
  reply: '<path d="M9.5 6L4 11.5 9.5 17"/><path d="M4 11.5h9a7 7 0 0 1 7 7"/>',
  replyAll: '<path d="M12.5 6L7 11.5l5.5 5.5"/><path d="M7.5 6L2 11.5 7.5 17M7 11.5h7a6.5 6.5 0 0 1 6.5 6.5"/>',
  forward: '<path d="M14.5 6l5.5 5.5-5.5 5.5"/><path d="M20 11.5h-9a7 7 0 0 0-7 7"/>',
  compose: '<path d="M4 20l.8-4.2L15.6 5a2.1 2.1 0 0 1 3 0l.4.4a2.1 2.1 0 0 1 0 3L8.2 19.2z"/><path d="M14 6.6l3.4 3.4M13 20h7"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  back: '<path d="M14.5 5L8 12l6.5 7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  attach: '<path d="M19 11.5l-7.4 7.4a4.5 4.5 0 0 1-6.4-6.4l8-8a3 3 0 0 1 4.3 4.3l-7.9 7.9a1.5 1.5 0 0 1-2.2-2.1l7.1-7.1"/>',
  more: '<circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/>',
  moon: '<path d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7z"/>',
  download: '<path d="M12 4v11M7.5 11L12 15.5 16.5 11M5 19.5h14"/>',
  image: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l4.5-4 3.5 3 3-2.5 5 4"/>',
  shield: '<path d="M12 3.5l7 2.6v5.4c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6.1z"/><path d="M9 12l2.2 2.2L15.2 10"/>',
  screener: '<circle cx="9.5" cy="8.5" r="3.5"/><path d="M3 19.5c.6-3.4 3.2-5.5 6.5-5.5 1.6 0 3 .5 4.1 1.3M15 17.5l2 2 4-4.2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 7l8.5 6.5L20.5 7"/>',
  mailOpen: '<path d="M3 10l9-6 9 6v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3.5 10.5L12 16l8.5-5.5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4.2l2 2.3H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  undo: '<path d="M8.5 5L4 9.5 8.5 14"/><path d="M4 9.5h10a6 6 0 0 1 0 12h-3"/>',
  down: '<path d="M6 9.5l6 6 6-6"/>',
  right: '<path d="M9.5 6l6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  summary: '<path d="M8 7h11M8 12h11M8 17h7"/><circle cx="4.3" cy="7" r=".9"/><circle cx="4.3" cy="12" r=".9"/><circle cx="4.3" cy="17" r=".9"/>',
  ask: '<path d="M4 6.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-6l-4.5 3.5V17.5H6a2 2 0 0 1-2-2z"/><path d="M10 9.3a2.1 2.1 0 1 1 3 1.9c-.6.3-1 .8-1 1.4M12 14.6v.2"/>',
  rule: '<path d="M4 5h16l-6.2 7.3v5.2L10.2 20v-7.7z"/>',
  tag: '<path d="M3.5 12.2V5a1.5 1.5 0 0 1 1.5-1.5h7.2l8.3 8.3a1.5 1.5 0 0 1 0 2.1l-6.6 6.6a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8" cy="8" r="1.3"/>',
  outbox: '<path d="M3 13l2.6-7.2A2 2 0 0 1 7.5 4.5h9a2 2 0 0 1 1.9 1.3L21 13v4.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 15V8M9 10.5l3-3 3 3"/>',
  all: '<path d="M12 3.5l9 4.5-9 4.5L3 8z"/><path d="M3.5 12.3l8.5 4.2 8.5-4.2M3.5 16.3l8.5 4.2 8.5-4.2"/>',
  logout: '<path d="M10 4.5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9.5"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.2M9.9 10h.2M13.9 10h.2M17.8 10h.2M6 14h.2M17.8 14h.2M9.5 14h5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.2"/>',
  alert: '<path d="M12 4l9 15.5H3z"/><path d="M12 10v4.5M12 17v.2"/>',
  expand: '<path d="M8 4H4v4M16 4h4v4M8 20H4v-4M16 20h4v-4"/>',
  eyeOff: '<path d="M4 4l16 16M10 6.3A8.8 8.8 0 0 1 12 6c5 0 8.5 6 8.5 6a14 14 0 0 1-2.6 3.2M14.5 17.5A8 8 0 0 1 12 18c-5 0-8.5-6-8.5-6a14 14 0 0 1 3.4-3.9M10 10.2a2.6 2.6 0 0 0 3.7 3.7"/>',
  user: '<circle cx="12" cy="8.5" r="3.7"/><path d="M4.5 20c.8-3.7 3.8-6 7.5-6s6.700 2.300 7.500 6"/>',
  globe: '<circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c2.500 2.600 3.600 5.400 3.600 8.500s-1.100 5.900-3.600 8.500c-2.500-2.600-3.600-5.400-3.600-8.500S9.500 6.100 12 3.500z"/>',
  move: '<path d="M3 7a2 2 0 0 1 2-2h4.200l2 2.300H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9.500 13h5.500M13 10.800l2.200 2.200-2.200 2.200"/>',
  // Kumru: gövde, kanat ve gerdan benekleri (logo; dolgu ile çizilir)
  kumru: '<path fill="currentColor" stroke="none" d="M15.200 3.300a3.300 3.300 0 0 1 3 2l2.600.900-2.500 1c.300 4.800-1.800 8.600-6.300 9.900l-8 3.400 3.100-4.300c-.700-4 1-7.700 4.300-9.400.500-2 2-3.500 3.800-3.500z"/><path d="M8.800 13.200c1.700-2.500 4.500-3.100 6.800-1.600" stroke="var(--logo-wing, currentColor)" opacity=".45"/>',
};
const NS = 'http://www.w3.org/2000/svg';
export function icon(name, size = 20) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size);
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.6');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true'); s.classList.add('ic');
  s.innerHTML = P[name] || '';
  return s;
}
