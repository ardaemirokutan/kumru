// Sahte sağlayıcı (demo ve testler): ağ yok, çıktı girdiden türetilir. Gerçek sağlayıcılarla aynı
// istem kurma ve çıktı doğrulama yolundan geçer; yalnız "model"in yerinde bu işlev durur.
const tr = (s) => /[çğışöüÇĞİŞÖÜ]/.test(s || '');
const firstSentence = (s) => (String(s || '').replace(/^>.*$/gm, '').replace(/\s+/g, ' ').trim().match(/^.{1,160}?[.!?](?=\s|$)/)?.[0] || String(s || '').replace(/\s+/g, ' ').trim().slice(0, 160));
const CAT_WORDS = [['invoice', /fatura|invoice|makbuz|receipt/i], ['newsletter', /bülten|bulten|newsletter/i], ['notification', /bildirim|notification/i], ['important', /önemli|onemli|important/i], ['other', /diğer|diger|other/i]];

export function mockComplete({ task, input }) {
  if (task === 'summary') {
    const msgs = input.messages;
    const points = msgs.slice(-3).map((m) => `${m.from_name || m.from_email}: ${firstSentence(m.text)}`);
    const q = [...msgs].reverse().find((m) => !m.from_me && /\?/.test(m.text));
    const asked = q ? (q.text.replace(/\s+/g, ' ').match(/[^.!?\n]{3,200}\?/)?.[0] || '').trim() : '';
    return JSON.stringify({ points, asked_of_you: asked });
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
    return JSON.stringify({ items: input.candidates.slice(0, 8).map((c) => ({ n: c.n, kind: c.waiting ? 'waiting' : /\b\d{1,2}[./]\d{1,2}\b|yarın|tomorrow|cuma|friday|son tarih|deadline/i.test(c.text) ? 'date' : 'important',
      text: `${c.from_name || c.from_email}: ${firstSentence(c.text) || c.subject}` })) });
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
