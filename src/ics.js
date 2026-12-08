// .ics (iCalendar) ekinden ilk etkinliğin özeti. Yalnız gösterim için: yanıt gönderilmez, tekrar kuralları açılmaz.
const unesc = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();

function when(value, params) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, sec, z] = m;
  if (h === undefined) return { date: `${y}-${mo}-${d}`, all_day: true };
  // UTC ise kesin an; değilse "yerel saat" (TZID verilmişse adıyla): saat dilimi veritabanı olmadan çevrilmez.
  return { date: `${y}-${mo}-${d}`, time: `${h}:${mi}`, all_day: false, utc: !!z, tzid: /TZID=([^;:]+)/i.exec(params)?.[1] || null,
    ...(z ? { epoch: Date.UTC(+y, +mo - 1, +d, +h, +mi, +(sec || 0)) } : {}) };
}

/** -> {summary, location, start, end, organizer, attendees, method, cancelled} ya da null */
export function parseIcs(text) {
  const lines = String(text || '').slice(0, 200000).replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  // Bileşen yığını: özellikler yalnız doğrudan VEVENT içindeyken okunur (iç içe VALARM'ın SUMMARY/ATTENDEE'si ya da
  // VTIMEZONE'un DTSTART'ı etkinliğe karışmasın).
  const stack = [];
  let method = null;
  const ev = { attendees: 0 };
  for (const line of lines) {
    const m = /^([A-Za-z-]+)((?:;[^:]*)?):(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toUpperCase(), params = m[2], val = m[3];
    if (key === 'BEGIN') { if (ev.done) break; stack.push(val.trim().toUpperCase()); continue; }
    if (key === 'END') { if (stack.pop() === 'VEVENT' && !stack.includes('VEVENT')) ev.done = true; continue; }
    const top = stack[stack.length - 1];
    if (key === 'METHOD' && top === 'VCALENDAR') method = val.trim().toUpperCase();
    if (top !== 'VEVENT') continue;
    if (key === 'SUMMARY') ev.summary = unesc(val).slice(0, 300);
    else if (key === 'LOCATION') ev.location = unesc(val).slice(0, 300);
    else if (key === 'DTSTART') ev.start = when(val, params);
    else if (key === 'DTEND') ev.end = when(val, params);
    else if (key === 'STATUS') ev.status = val.trim().toUpperCase();
    else if (key === 'ORGANIZER') ev.organizer = { name: unesc(/CN=("?)([^";:]*)\1/i.exec(params)?.[2] || ''), email: val.replace(/^mailto:/i, '').trim().toLowerCase().slice(0, 200) };
    else if (key === 'ATTENDEE') ev.attendees++;
  }
  if (!ev.done || !ev.start) return null;
  return { summary: ev.summary || '', location: ev.location || null, start: ev.start, end: ev.end || null, organizer: ev.organizer || null, attendees: ev.attendees,
    method, cancelled: method === 'CANCEL' || ev.status === 'CANCELLED' };
}
