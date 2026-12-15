// .ics (iCalendar) ekinden ilk etkinliğin özeti ve davete yanıt (METHOD:REPLY) metni. Tekrar kuralları açılmaz.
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

const cn = (params) => unesc(/CN=("?)([^";:]*)\1/i.exec(params)?.[2] || '');
const mailto = (val) => val.replace(/^mailto:/i, '').trim().toLowerCase().slice(0, 200);
export const MAX_ATTENDEES = 50;

// Yinelenen etkinliğin tek örneği: yanıt yalnız o örneğe gider (RFC 5546). Değer ve TZID/VALUE parametreleri aynen korunur.
function recurrence(val, params) {
  const value = val.trim();
  if (!/^\d{8}(T\d{6}Z?)?$/.test(value)) return null;
  const tzid = /TZID=([^;:\r\n]+)/i.exec(params)?.[1]?.slice(0, 100) || null;
  const type = /VALUE=(DATE|DATE-TIME)(?=;|$)/i.exec(params)?.[1]?.toUpperCase() || null;
  return { value, tzid, value_type: type };
}

/** -> {summary, location, start, end, organizer, attendees, attendee_list, uid, sequence, recurrence_id, method, cancelled} ya da null */
export function parseIcs(text) {
  const lines = String(text || '').slice(0, 200000).replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  // Bileşen yığını: özellikler yalnız doğrudan VEVENT içindeyken okunur (iç içe VALARM'ın SUMMARY/ATTENDEE'si ya da
  // VTIMEZONE'un DTSTART'ı etkinliğe karışmasın).
  const stack = [];
  let method = null;
  const ev = { attendees: 0, list: [] };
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
    else if (key === 'ORGANIZER') ev.organizer = { name: cn(params), email: mailto(val) };
    else if (key === 'RECURRENCE-ID') ev.rid = recurrence(val, params);
    else if (key === 'UID') ev.uid = val.trim().slice(0, 500);
    else if (key === 'SEQUENCE') ev.sequence = Math.max(0, Math.min(1e6, Math.trunc(Number(val.trim())) || 0));
    else if (key === 'ATTENDEE') {
      ev.attendees++;
      if (ev.list.length < MAX_ATTENDEES) ev.list.push({ name: cn(params), email: mailto(val), status: (/PARTSTAT=([A-Za-z-]+)/i.exec(params)?.[1] || 'NEEDS-ACTION').toLowerCase() });
    }
  }
  if (!ev.done || !ev.start) return null;
  return { summary: ev.summary || '', location: ev.location || null, start: ev.start, end: ev.end || null, organizer: ev.organizer || null, attendees: ev.attendees,
    attendee_list: ev.list, uid: ev.uid || null, sequence: ev.sequence || 0, recurrence_id: ev.rid || null, method, cancelled: method === 'CANCEL' || ev.status === 'CANCELLED' };
}

const icsText = (s) => String(s).replace(/\\/g, '\\\\').replace(/[;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
// RFC 5545 satır katlama (75 bayt). shortcut: ASCII olmayan satır (ör. Türkçe ad) katlanmaz; okuyucular uzun satırı çoğunlukla kabul eder.
const fold = (l) => (l.length <= 75 || /[^\x00-\x7f]/.test(l) ? l : l.match(/.{1,74}/g).join('\r\n '));
export const PARTSTATS = { accepted: 'ACCEPTED', tentative: 'TENTATIVE', declined: 'DECLINED' };

/** Davete yanıt (iTIP METHOD:REPLY, RFC 5546): yalnız UID, SEQUENCE, ORGANIZER ve yanıtlayan ATTENDEE. stamp: epoch ms. */
export function replyIcs(cal, { name, email, response, stamp }) {
  const t = new Date(stamp).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const clean = (x) => String(x).replace(/[\r\n"]/g, '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kumru//Kumru//TR', 'METHOD:REPLY', 'BEGIN:VEVENT', `UID:${clean(cal.uid)}`, `SEQUENCE:${cal.sequence}`,
    ...(cal.recurrence_id ? [`RECURRENCE-ID${cal.recurrence_id.tzid ? `;TZID=${clean(cal.recurrence_id.tzid)}` : ''}${cal.recurrence_id.value_type ? `;VALUE=${cal.recurrence_id.value_type}` : ''}:${cal.recurrence_id.value}`] : []),
    `DTSTAMP:${t}`,
    `ORGANIZER:mailto:${clean(cal.organizer.email)}`, `ATTENDEE;PARTSTAT=${PARTSTATS[response]}${name ? `;CN="${clean(name)}"` : ''}:mailto:${clean(email)}`,
    ...(cal.summary ? [`SUMMARY:${icsText(cal.summary)}`] : []), 'END:VEVENT', 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
