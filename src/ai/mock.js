// Sahte sağlayıcı (demo ve testler): ağ yok, çıktı girdiden türetilir. Gerçek sağlayıcılarla aynı
// istem kurma ve çıktı doğrulama yolundan geçer; yalnız "model"in yerinde bu işlev durur.
const tr = (s) => /[çğışöüÇĞİŞÖÜ]/.test(s || '');
const firstSentence = (s) => (String(s || '').replace(/^>.*$/gm, '').replace(/\s+/g, ' ').trim().match(/^.{1,160}?[.!?](?=\s|$)/)?.[0] || String(s || '').replace(/\s+/g, ' ').trim().slice(0, 160));
const CAT_WORDS = [['invoice', /fatura|invoice|makbuz|receipt/i], ['newsletter', /bülten|bulten|newsletter/i], ['notification', /bildirim|notification/i], ['important', /önemli|onemli|important/i], ['other', /diğer|diger|other/i]];

export function mockComplete({ task, input }) {
  if (task === 'summary') {
    const msgs = input.messages;
    const last = msgs.slice(-3);
    const points = last.map((m) => `${m.from_name || m.from_email}: ${firstSentence(m.text)}`);
    const sources = last.map((m, i) => ({ point: i + 1, quote: firstSentence(m.text) }));
    const q = [...msgs].reverse().find((m) => !m.from_me && /\?/.test(m.text));
    const asked = q ? (q.text.replace(/\s+/g, ' ').match(/[^.!?\n]{3,200}\?/)?.[0] || '').trim() : '';
    return JSON.stringify({ points, asked_of_you: asked, sources });
  }
  if (task === 'draft') {
    const last = input.messages[input.messages.length - 1];
    const name = (last.from_name || '').split(' ')[0];
    const turkish = tr(input.instruction) || (!input.instruction && tr(input.messages.map((m) => m.text).join(' ')));
    const body = {
      accept: turkish ? 'Teşekkürler, bana uyar. Bu şekilde ilerleyelim.' : 'Thank you, that works for me. Let us go ahead.',
      decline: turkish ? 'Teşekkür ederim ama ne yazık ki bu sefer katılamayacağım.' : 'Thank you, but unfortunately I will have to pass this time.',
      later: turkish ? 'Mesajını aldım, en kısa sürede ayrıntılı dönüş yapacağım.' : 'Got your message, I will get back to you with details shortly.',
    }[input.intent] || (turkish ? `${input.instruction || 'Mesajın için teşekkürler.'}` : `${input.instruction || 'Thanks for your message.'}`);
    return turkish ? `Merhaba ${name},\n\n${body}\n\nİyi çalışmalar` : `Hi ${name},\n\n${body}\n\nBest regards`;
  }
  if (task === 'classify') return JSON.stringify({ items: input.items.map((it) => ({ n: it.n, category: it.rule_category, needs_reply: !!it.rule_needs_reply })) });
  if (task === 'ask') {
    const c = input.candidates;
    const turkish = tr(input.question) || tr(c[0]?.subject);
    return JSON.stringify({
      answer: turkish ? `Bu soruyla ilgili ${c.length} posta buldum. En ilgilisi: "${c[0].subject}" (${c[0].from_name || c[0].from_email}). ${firstSentence(c[0].text)}`
        : `I found ${c.length} related messages. The most relevant: "${c[0].subject}" (${c[0].from_name || c[0].from_email}). ${firstSentence(c[0].text)}`,
      sources: c.slice(0, 3).map((x) => x.n),
    });
  }
  if (task === 'rule') {
    const category = CAT_WORDS.find(([, re]) => re.test(input.text))?.[0] || 'other';
    const sender = input.senders.find((s) => input.text.toLocaleLowerCase('tr').includes((s.name || '').toLocaleLowerCase('tr')) && s.name) || input.senders[0];
    const match = sender ? { from_domain: sender.email.split('@')[1] } : { subject_contains: (input.text.match(/"([^"]+)"/)?.[1] || input.text.split(/\s+/)[0]) };
    return JSON.stringify({ match, category });
  }
  if (task === 'today') {
    // Gerçek model gibi: alıntı değil, konudan kurulan kısa öz + bir iki cümlelik günün özeti (demo görüntüleri gerçekçi dursun).
    const cs = input.candidates.slice(0, 8);
    const turkish = input.language ? input.language === 'tr' : tr(cs.map((c) => `${c.subject} ${c.text}`).join(' '));
    const items = cs.map((c) => {
      const kind = c.waiting ? 'waiting' : /\b\d{1,2}[./]\d{1,2}\b|yarın|tomorrow|cuma|friday|son tarih|deadline/i.test(c.text) ? 'date' : 'important';
      const group = c.waiting ? 'reply' : kind === 'date' || /hesab|hesap|güvenlik|şifre|account|security|password|acil|urgent/i.test(`${c.subject} ${c.text}`) ? 'important' : 'info';
      const topic = String(c.subject || '').replace(/^((re|fwd?|ynt|ilt)\s*:\s*)+/i, '').replace(/[?!.\s]+$/, '') || (turkish ? 'konusuz posta' : 'no subject');
      const ask = /onay|approv|sign|imza/i.test(c.text) ? 'ok' : /gönder|send|ayırt|book/i.test(c.text) ? 'req' : /\?/.test(c.text) ? 'q' : '';
      const by = turkish ? (/yarın/i.test(c.text) ? ' yarına kadar' : /cuma/i.test(c.text) ? ' cumaya kadar' : '') : /tomorrow/i.test(c.text) ? ' by tomorrow' : /friday/i.test(c.text) ? ' by Friday' : '';
      const text = turkish
        ? (kind !== 'waiting' ? (kind === 'date' ? `“${topic}”: yaklaşan bir tarih var.` : group === 'info' ? `“${topic}” hakkında bilgi verdi.` : `“${topic}”: göz atman gerekiyor.`)
          : ask === 'ok' ? `“${topic}” için${by} onayını bekliyor.` : ask === 'req' ? `“${topic}” için senden bir istek var.` : ask === 'q' ? `“${topic}” hakkında bir sorusu var.` : `“${topic}” için${by} yanıtını bekliyor.`)
        : (kind !== 'waiting' ? (kind === 'date' ? `“${topic}”: a date is coming up.` : group === 'info' ? `An update on “${topic}”.` : `“${topic}” needs a look.`)
          : ask === 'ok' ? `Needs your approval on “${topic}”${by}.` : ask === 'req' ? `Has a request about “${topic}”.` : ask === 'q' ? `Has a question about “${topic}”.` : `Waiting for your reply on “${topic}”${by}.`);
      return { n: c.n, kind, group, text };
    });
    const names = [...new Set(cs.filter((c) => c.waiting).map((c) => (c.from_name || c.from_email).split(/\s+/)[0]))];
    const look = items.filter((x) => x.group === 'important').length, info = items.filter((x) => x.group === 'info').length;
    const who = names.length <= 2 ? names.join(turkish ? ' ve ' : ' and ') : turkish ? `${names.slice(0, 2).join(', ')} ve ${names.length - 2} kişi daha` : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
    const parts = turkish
      ? [names.length ? `${who} yanıtını bekliyor` : '', look ? `${look} postaya göz atman gerek` : '', info ? `${info} posta yalnız bilgi için` : '']
      : [names.length ? `${who} ${names.length === 1 ? 'is' : 'are'} waiting for your reply` : '', look ? `${look} ${look === 1 ? 'message needs' : 'messages need'} a look` : '', info ? `${info} ${info === 1 ? 'is' : 'are'} just for your information` : ''];
    return JSON.stringify({ summary: `${parts.filter(Boolean).join('; ')}.`, items });
  }
  if (task === 'rewrite') {
    const t = input.text;
    if (input.mode === 'shorten') return firstSentence(t) || t.slice(0, 120);
    if (input.mode === 'formal') return tr(t) ? `Sayın ilgili,\n\n${t}\n\nSaygılarımla` : `Dear Sir or Madam,\n\n${t}\n\nYours sincerely`;
    if (input.mode === 'friendly') return tr(t) ? `Selam!\n\n${t}\n\nSevgiler` : `Hi there!\n\n${t}\n\nCheers`;
    if (input.mode === 'fix') return t.replace(/[ \t]{2,}/g, ' ').replace(/\s+([.,!?])/g, '$1').replace(/(^|[.!?]\s+)(\p{Ll})/gu, (_, a, b) => a + b.toLocaleUpperCase('tr'));
    return `[${input.language}] ${t}`; // translate
  }
  if (task === 'translate') return `[${input.language}] ${input.subject}\n\n${input.text}`;
  throw new Error(`bilinmeyen görev: ${task}`);
}
